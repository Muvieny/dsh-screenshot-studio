import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-screenshot-studio'

const ROUTE = '/api/dsh-screenshot-studio/capture'
const HELPER = fileURLToPath(new URL('../bin/dsh-shot-helper.exe', import.meta.url))
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

// Match DSH's default inline-image admission limits (50 MiB / 64,000,000 pixels).
// The native helper enforces these before writing to stdout, so an oversized
// capture is rejected while the helper can still restore hidden or minimized windows.
const MAX_PNG_BYTES = 50 * 1024 * 1024
const MAX_PIXELS = 64_000_000

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function failure(status, code, message, detail) {
  const error = { code, message }
  if (detail) error.detail = detail
  return json(status, { ok: false, error })
}

function pngDimensions(png) {
  if (png.length < 24 || !png.subarray(0, 8).equals(PNG_MAGIC)) return null
  if (png.toString('ascii', 12, 16) !== 'IHDR') return null
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  if (width <= 0 || height <= 0) return null
  return { width, height }
}

function runHelper(executable, clientKind, signals) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(HELPER, ['region', '--exe', executable, '--client', clientKind], {
        // The helper is a native Win32 executable, not a console or Node process.
        // stdin stays open as a cancellation channel: closing it makes the helper
        // dismiss its overlay and restore hidden or minimized windows, rather than leaving an
        // orphan behind if the page reloads or the plugin unloads.
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(error)
      return
    }

    const stdout = []
    const stderr = []
    let stdoutBytes = 0
    let tooLarge = false

    const requestStop = () => {
      try {
        if (child.stdin && !child.stdin.destroyed) child.stdin.end()
      } catch {
        // The helper may already have exited.
      }
    }
    const attachedSignals = []
    for (const signal of signals) {
      if (!signal) continue
      if (signal.aborted) requestStop()
      else {
        signal.addEventListener('abort', requestStop, { once: true })
        attachedSignals.push(signal)
      }
    }
    const cleanup = () => {
      for (const signal of attachedSignals) signal.removeEventListener('abort', requestStop)
    }

    child.stdin.on('error', () => {
      // EPIPE / ERR_STREAM_DESTROYED after the helper exits is harmless.
    })
    child.stdout.on('data', chunk => {
      stdoutBytes += chunk.length
      if (stdoutBytes > MAX_PNG_BYTES) {
        tooLarge = true
        stdout.length = 0
        return
      }
      if (!tooLarge) stdout.push(chunk)
    })
    child.stderr.on('data', chunk => {
      if (stderr.length < 64) stderr.push(chunk)
    })
    child.on('error', error => {
      cleanup()
      reject(error)
    })
    child.on('close', (code, signal) => {
      cleanup()
      resolve({
        code,
        signal,
        tooLarge,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr).toString('utf8').trim(),
      })
    })
  })
}

function helperDetail(stderr) {
  const line = stderr.split(/\r?\n/).map(s => s.trim()).filter(Boolean).pop() || ''
  return line.replace(/^ERROR:\s*/i, '').slice(0, 500)
}

export function apply(ctx) {
  let busy = false

  ctx.inject(['connection'], scope => {
    const lifetime = new AbortController()
    const unregister = scope.connection.fetch.register({
      path: ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async request => {
        if (process.platform !== 'win32') {
          return failure(501, 'unsupported-platform', '当前仅支持 Windows 截图。')
        }

        let payload
        try {
          payload = await request.json()
        } catch {
          return failure(400, 'invalid-json', '请求格式无效。')
        }
        const mode = payload && typeof payload === 'object' ? payload.mode : undefined
        if (mode !== 'region') {
          return failure(400, 'invalid-mode', '仅支持框选截图。')
        }
        if (busy) {
          return failure(409, 'busy', '已经有一次截图正在进行，请先完成或取消它。')
        }

        // The desktop shell's own process can be found by executable name. An
        // external browser is a different process, so there the helper hides the
        // browser window that is in the foreground when the user invokes capture.
        const clientKind = request.headers.get('x-dsh-screenshot-client') === 'browser' ? 'browser' : 'desktop'

        busy = true
        try {
          let result
          try {
            result = await runHelper(process.execPath, clientKind, [request.signal, lifetime.signal])
          } catch (error) {
            ctx.logger?.warn?.('[dsh-screenshot-studio] failed to launch capture helper:', error)
            return failure(500, 'capture-failed', '无法启动截图工具。')
          }

          const tooLargeMessage = '截图超过 DSH 默认的单图限制（50 MiB / 6400 万像素），请框选更小的区域后重试。'
          if (result.tooLarge) return failure(413, 'too-large', tooLargeMessage)

          if (result.code === 0) {
            const png = result.stdout
            const dimensions = pngDimensions(png)
            if (!dimensions) {
              return failure(500, 'capture-failed', '截图工具没有返回有效的 PNG 图片。')
            }
            if (png.length > MAX_PNG_BYTES || dimensions.width * dimensions.height > MAX_PIXELS) {
              return failure(413, 'too-large', tooLargeMessage)
            }
            // The bytes travel only over this authenticated route to the
            // composer's in-memory draft attachment; no image file is ever written.
            return new Response(png, {
              status: 200,
              headers: {
                'content-type': 'image/png',
                'content-length': String(png.length),
                'cache-control': 'no-store',
                'x-dsh-screenshot-mode': mode,
              },
            })
          }

          const detail = helperDetail(result.stderr)
          const lowered = detail.toLowerCase()
          if (lowered.includes('cancel')) {
            return json(409, { ok: false, error: { code: 'cancelled', message: '截图已取消。' } })
          }
          if (lowered.includes('too large') || lowered.includes('exceeds')) {
            return failure(413, 'too-large', tooLargeMessage)
          }
          if (lowered.includes('could not identify the browser window')) {
            return failure(409, 'client-not-focused', '浏览器窗口不在前台，无法在截图时隐藏或最小化它。请回到 DSH 页面并重试。')
          }
          if (lowered.includes('could not hide or minimize')) {
            return failure(409, 'window-control-failed', '无法隐藏或最小化 DSH 窗口。请手动最小化 DSH 后重试。')
          }
          if (detail) ctx.logger?.warn?.('[dsh-screenshot-studio] capture helper exited with', result.code, detail)
          return failure(500, 'capture-failed', '截图失败，请重试。', detail || undefined)
        } finally {
          busy = false
        }
      },
    })
    scope.effect(() => () => {
      lifetime.abort()
      unregister()
    }, 'dsh-screenshot-studio: capture route')
  })
}
