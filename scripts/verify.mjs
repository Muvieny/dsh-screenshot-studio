import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { apply as applyHost } from '../lib/index.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const helper = fileURLToPath(new URL('../bin/dsh-shot-helper.exe', import.meta.url))
const dshExecutable = 'DeepSeek Harness.exe'
const FAKE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function probeWindows() {
  const result = spawnSync(helper, ['probe-windows', '--exe', dshExecutable], {
    encoding: 'utf8',
    timeout: 10_000,
  })
  assert.equal(result.status, 0, `window probe exited ${result.status}: ${result.stderr}`)
  const match = /VISIBLE_DSH_WINDOWS: (\d+)/.exec(result.stderr)
  assert.ok(match, `missing window probe result: ${result.stderr}`)
  return Number(match[1])
}

const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'))
assert.equal(pkg.name, 'dsh-screenshot-studio')
assert.equal(pkg.type, 'module')
assert.ok(pkg.dsh.bundle.patch)
assert.deepEqual(pkg.dsh.client.inject, [
  '@deepseek-ai/dsh-client-ui-commands',
  '@deepseek-ai/dsh-client-ui-conversation',
])
assert.match(pkg.description, /框选/)
console.log('✓ manifest: host bundle + web client contribution declared')

// The helper only exposes region capture now. Other old modes must be rejected.
for (const mode of ['fullscreen', 'window', 'toolbar', 'desktop', '']) {
  const rejected = spawnSync(helper, [mode], { encoding: 'utf8', timeout: 5000 })
  assert.equal(rejected.status, 2, `mode ${mode || '(empty)'} must be rejected`)
  assert.match(rejected.stderr, /expected mode: region/)
}
console.log('✓ helper: only region capture is accepted')

const before = probeWindows()
assert.ok(before >= 0)
console.log(`✓ helper: window probe succeeded (VISIBLE_DSH_WINDOWS: ${before})`)

// Start a real selection overlay, then close stdin as the Host does on abort or
// plugin unload. The owner watcher must hide or minimize DSH, then restore it.
const pendingOverlay = spawn(helper, ['region', '--exe', dshExecutable, '--client', 'desktop'], {
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
})
let overlayOut = ''
let overlayErr = ''
pendingOverlay.stdout.on('data', chunk => { overlayOut += chunk.toString('utf8') })
pendingOverlay.stderr.on('data', chunk => { overlayErr += chunk.toString('utf8') })
const overlayClosed = new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    try { pendingOverlay.stdin.end() } catch {}
    reject(new Error('owner-cancel overlay did not exit'))
  }, 10_000)
  pendingOverlay.on('error', error => { clearTimeout(timer); reject(error) })
  pendingOverlay.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal }) })
})
await delay(1000)
assert.equal(pendingOverlay.exitCode, null, 'overlay should still be waiting for the user before stdin closes')
pendingOverlay.stdin.end()
const overlayResult = await overlayClosed
assert.equal(overlayResult.code, 3, `owner-cancel should close as cancelled, got ${overlayResult.code}: ${overlayErr}`)
assert.match(overlayErr, /cancelled/i)
assert.equal(overlayOut.length, 0, 'a cancelled overlay must not emit PNG bytes')
if (before > 0) {
  assert.match(overlayErr, /WINDOW: targets=1 /, 'the visible DSH window must be selected')
  assert.match(overlayErr, /WINDOW: targets=1 hidden=1 minimized=0 failed=0/, 'hide-first path should hide DSH')
}
await delay(250)
const restored = probeWindows()
assert.equal(restored, before, 'the DSH window state must be restored after owner cancellation')
console.log(`✓ helper: live region overlay dismissed via stdin close, DSH visible ${before} → restored ${restored}, no output`)

// Run the host plugin with a minimal fake Cordis context capturing its route.
let route
let disposed = false
let cleanupRoute
const fakeCtx = {
  inject(services, callback) {
    assert.deepEqual(services, ['connection'])
    callback({
      connection: {
        fetch: {
          register(spec) {
            route = spec
            return () => { disposed = true }
          },
        },
      },
      effect(disposer) {
        cleanupRoute = disposer()
        assert.equal(typeof cleanupRoute, 'function')
      },
    })
  },
  logger: { warn() {} },
}
applyHost(fakeCtx)
assert.ok(route, 'host route registered')
assert.equal(route.path, '/api/dsh-screenshot-studio/capture')
assert.deepEqual(route.methods, ['POST'])
assert.equal(route.requestBody, 'buffered')

const callRoute = (body, extraHeaders = {}, signal) => route.fetch(new Request(`http://127.0.0.1${route.path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...extraHeaders },
  body: typeof body === 'string' ? body : JSON.stringify(body),
  signal,
}))

const invalidJson = await callRoute('{')
assert.equal(invalidJson.status, 400)
assert.equal((await invalidJson.json()).error.code, 'invalid-json')
for (const mode of ['desktop', 'fullscreen', 'window', 'toolbar']) {
  const invalidMode = await callRoute({ mode })
  assert.equal(invalidMode.status, 400)
  const invalidPayload = await invalidMode.json()
  assert.equal(invalidPayload.error.code, 'invalid-mode')
  assert.match(invalidPayload.error.message, /仅支持框选/)
}
console.log('✓ host route: invalid JSON and every retired capture mode are rejected')

// Start region capture, verify a second call is rejected as busy, then abort the
// first Request: cancellation must reach the live helper and restore the window.
const abortController = new AbortController()
const pendingAbortResponse = callRoute({ mode: 'region' }, { 'x-dsh-screenshot-client': 'desktop' }, abortController.signal)
await delay(750)
const busy = await callRoute({ mode: 'region' })
assert.equal(busy.status, 409)
assert.equal((await busy.json()).error.code, 'busy')
abortController.abort()
const abortedResponse = await pendingAbortResponse
assert.equal(abortedResponse.status, 409)
assert.equal((await abortedResponse.json()).error.code, 'cancelled')
await delay(250)
assert.equal(probeWindows(), before, 'Request abort must restore the DSH window')
console.log('✓ host route: busy guarded, Request abort closes the real overlay and restores DSH')

// Unloading the plugin while capture is in flight must abort the scope lifetime
// and dismiss a second real overlay as well.
const pendingUnloadResponse = callRoute({ mode: 'region' }, { 'x-dsh-screenshot-client': 'desktop' })
await delay(750)
cleanupRoute()
assert.equal(disposed, true, 'plugin cleanup should unregister the capture route')
const unloadedResponse = await pendingUnloadResponse
assert.equal(unloadedResponse.status, 409)
assert.equal((await unloadedResponse.json()).error.code, 'cancelled')
await delay(250)
assert.equal(probeWindows(), before, 'plugin unload must restore the DSH window')
console.log('✓ host route: scope cleanup cancels the live helper, restores DSH and unregisters the route')

// Load the hand-authored browser bundle with the real module-loader protocol.
const clientCode = readFileSync(`${root}/lib/client.js`, 'utf8')
let definition
const sandbox = {
  window: { __ModuleLoader__: { load(value) { definition = value } } },
  console,
  File,
  Blob,
  URL,
  Date,
  Promise,
  Error,
  String,
  location: { protocol: 'dsh-app:' },
  fetch: null,
}
vm.runInNewContext(clientCode, sandbox, { filename: 'lib/client.js' })
assert.equal(definition.id, 'dsh-screenshot-studio')
const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props, children }
  },
}
const client = definition.factory(name => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected module: ${name}`)
})
assert.equal(client.name, 'dsh-screenshot-studio')
assert.deepEqual(Array.from(client.inject), ['sessions', 'commandUi'])

let contribution
const effects = []
const notices = []
const created = []
const released = []
let accept = true
let fetched
let legacyNotice = {
  level: 'info',
  text: '截图已放进输入框（没有保存到本地）。发送前可继续编辑。',
  seq: 1,
}
const noticeStore = {
  getSnapshot() { return legacyNotice },
  set(value) { legacyNotice = value },
}
const fakeConversation = {
  input: {
    for(scope) {
      assert.equal(scope.sessionId, 'session-test')
      return {
        notices: noticeStore,
        addAttachments(ids) {
          notices.push({ kind: 'attached', ids: [...ids] })
          return accept
        },
        notify(level, text) {
          notices.push({ level, text })
        },
      }
    },
  },
  createDrafts(sessionId, files, uploadImages) {
    assert.equal(sessionId, 'session-test')
    assert.equal(uploadImages, false, 'must keep image inline, never upload-stage')
    assert.equal(files.length, 1)
    assert.equal(files[0].type, 'image/png')
    assert.ok(files[0].size > 50)
    assert.equal(files[0].name.startsWith('screenshot-'), true)
    const draft = { id: `attachment-${created.length + 1}`, kind: 'image', file: files[0] }
    created.push({ draft, uploadImages })
    return [draft]
  },
  releaseDraftAttachments(attachments) {
    released.push(...attachments)
  },
}
const ctx = {
  sessions: {
    list: {
      getSnapshot() {
        return { ids: ['session-test'], byId: { 'session-test': { sessionId: 'session-test' } } }
      },
    },
    scope(id) { return { sessionId: id } },
  },
  get(service) {
    if (service === 'commandUi') {
      return { register(value) { contribution = value; return () => {} } }
    }
    if (service === 'conversation') return fakeConversation
    return undefined
  },
  effect(fn) {
    effects.push(fn())
  },
}
client.apply(ctx)
assert.equal(legacyNotice, null, 'loading 0.1.1 clears a 0.1.0 sticky info notice')
assert.ok(contribution)
assert.equal(contribution.name, 'screenshot')
assert.equal(contribution.label(), '截图')
assert.match(contribution.description(), /框选/)
assert.equal(contribution.available(), true)
assert.equal(typeof contribution.icon, 'function')
const renderedIcon = contribution.icon({ size: 18 })
assert.equal(renderedIcon.type, 'svg')
assert.equal(renderedIcon.props.width, 18)
assert.equal(effects.length, 1)
assert.equal(contribution.ui.kind, 'action')
assert.equal(typeof contribution.ui.run, 'function')

// Wire the client's same-origin fetch to a stubbed PNG response: one click runs
// region capture directly, creates an inline File draft and adds it to composer.
const session = { sessionId: 'session-test' }
sandbox.fetch = async (url, init) => {
  fetched = { url, init, body: JSON.parse(init.body) }
  return new Response(FAKE_PNG, {
    status: 200,
    headers: { 'content-type': 'image/png' },
  })
}
await contribution.ui.run(session)
assert.equal(fetched.url, '/api/dsh-screenshot-studio/capture')
assert.equal(fetched.init.method, 'POST')
assert.equal(fetched.init.credentials, 'same-origin')
assert.equal(fetched.init.headers['x-dsh-screenshot-client'], 'desktop')
assert.deepEqual(fetched.body, { mode: 'region' })
assert.equal(created.length, 1)
assert.equal(created[0].uploadImages, false)
assert.equal(created[0].draft.kind, 'image')
assert.equal(notices.some(item => item.level === 'info'), false, 'success is silent; no sticky info notice')
assert.ok(notices.some(item => item.kind === 'attached' && item.ids[0] === 'attachment-1'))
assert.equal(released.length, 0)
console.log('✓ client: + menu action requests region, sends desktop source, creates inline draft')

// If the composer refuses attachments, the just-created draft is released.
accept = false
sandbox.location = { protocol: 'http:' }
await contribution.ui.run(session)
assert.equal(fetched.init.headers['x-dsh-screenshot-client'], 'browser')
assert.equal(created.length, 2)
assert.equal(released.length, 1)
assert.equal(released[0].id, 'attachment-2')
assert.ok(notices.some(item => item.level === 'error' && item.text.includes('无法添加附件')))
console.log('✓ client: rejected admission releases the draft and surfaces an error notice')

// Cancellation and hidden/minimize failure stay user-facing, not uncaught rejections.
accept = true
sandbox.fetch = async () => new Response('{"ok":false,"error":{"code":"cancelled","message":"截图已取消。"}}', {
  status: 409,
  headers: { 'content-type': 'application/json' },
})
await contribution.ui.run(session)
assert.equal(notices.some(item => item.level === 'info'), false, 'cancel is silent; no sticky info notice')
sandbox.fetch = async () => new Response('{"ok":false,"error":{"code":"window-control-failed","message":"无法隐藏或最小化 DSH 窗口。请手动最小化 DSH 后重试。"}}', {
  status: 409,
  headers: { 'content-type': 'application/json' },
})
await contribution.ui.run(session)
assert.ok(notices.some(item => item.level === 'error' && item.text.includes('无法隐藏或最小化')))
console.log('✓ client: success/cancel stay silent; window-control failure surfaces a transient error toast')

console.log('\nAll screenshot-studio checks passed.')
