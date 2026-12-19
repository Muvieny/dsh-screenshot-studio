window.__ModuleLoader__.load({
  id: 'dsh-screenshot-studio',
  factory: require => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const h = React.createElement

    function ScreenshotIcon(props) {
      const size = props && props.size ? props.size : 20
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          fill: 'none',
          'aria-hidden': 'true',
          className: props && props.className,
        },
        h('path', {
          d: 'M12.2 6.8H8.2A1.4 1.4 0 0 0 6.8 8.2v4M23.8 6.8h4a1.4 1.4 0 0 1 1.4 1.4v4M29.2 23.8v4a1.4 1.4 0 0 1-1.4 1.4h-4M12.2 29.2h-4a1.4 1.4 0 0 1-1.4-1.4v-4',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 18, cy: 18, r: 5, stroke: 'currentColor', strokeWidth: 1.8 }),
        h('circle', { cx: 18, cy: 18, r: 1.7, fill: 'currentColor' }),
      )
    }

    function pngFilename() {
      const d = new Date()
      const p = n => String(n).padStart(2, '0')
      return `screenshot-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`
    }

    // Only errors use notify(): DSH turns error notices into a short-lived
    // toast, while an info notice is rendered inline above the composer until
    // it is explicitly cleared (so it would otherwise stay there forever).
    function notifyErrorFor(ctx, sessionId, text) {
      try {
        const scope = ctx.sessions.scope(sessionId)
        const conversation = ctx.get('conversation')
        const input = conversation && conversation.input && conversation.input.for(scope)
        if (input && typeof input.notify === 'function') input.notify('error', text)
      } catch (error) {
        console.warn('[dsh-screenshot-studio] notice unavailable:', error)
      }
    }

    // 0.1.0 used info notices for success/cancel. Those were sticky inline
    // notices in DSH, so clear them once when this client version loads (for
    // example after a hot update) without touching any other info notice.
    const LEGACY_INFO_NOTICES = new Set([
      '截图已放进输入框（没有保存到本地）。发送前可继续编辑。',
      '已取消截图。',
    ])

    function clearLegacyInfoNotices(ctx) {
      try {
        const sessions = ctx.sessions
        const list = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function'
          ? sessions.list.getSnapshot()
          : undefined
        const conversation = ctx.get('conversation')
        if (!list || !conversation || !conversation.input || typeof conversation.input.for !== 'function') return
        const ids = new Set([
          ...(Array.isArray(list.ids) ? list.ids : []),
          ...(list.byId ? Object.keys(list.byId) : []),
        ])
        for (const id of ids) {
          const scope = sessions.scope(id)
          if (!scope) continue
          const input = conversation.input.for(scope)
          const notices = input && input.notices
          if (!notices || typeof notices.getSnapshot !== 'function' || typeof notices.set !== 'function') continue
          const current = notices.getSnapshot()
          if (current && current.level === 'info' && LEGACY_INFO_NOTICES.has(current.text)) notices.set(null)
        }
      } catch (error) {
        console.warn('[dsh-screenshot-studio] legacy notice cleanup skipped:', error)
      }
    }

    function errorMessageOf(payload) {
      if (!payload) return ''
      const e = payload.error
      if (e && typeof e === 'object' && typeof e.message === 'string') return e.message
      return ''
    }

    async function captureInto(sessionId, mode, ctx) {
      const sessions = ctx.sessions
      const scope = sessions.scope(sessionId)
      const conversation = ctx.get('conversation')
      const input = conversation && conversation.input && conversation.input.for(scope)
      if (!conversation || typeof conversation.createDrafts !== 'function' || !input) {
        throw new Error('输入框服务尚未就绪，请先打开一个会话再试。')
      }

      let response
      try {
        // Absolute path: resolves on both http://127.0.0.1:<port>/ and the
        // desktop shell's custom scheme (dsh-app://app/) regardless of the
        // current document pathname.
        const inDesktopShell = typeof location !== 'undefined' && location.protocol === 'dsh-app:'
        response = await fetch('/api/dsh-screenshot-studio/capture', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-dsh-screenshot-client': inDesktopShell ? 'desktop' : 'browser',
          },
          body: JSON.stringify({ mode }),
          cache: 'no-store',
          credentials: 'same-origin',
        })
      } catch (error) {
        throw new Error('无法连接到本机截图服务，请确认 DSH 正在运行后重试。')
      }

      const contentType = response.headers.get('content-type') || ''
      if (!response.ok) {
        let payload
        try { payload = await response.json() } catch (error) { payload = undefined }
        const code = payload && payload.error && payload.error.code
        if (code === 'cancelled') {
          return false
        }
        const message = errorMessageOf(payload)
        if (code === 'busy') throw new Error(message || '已有一张截图正在进行，请先完成或取消它。')
        if (code === 'unsupported-platform') throw new Error(message || '当前仅支持 Windows 截图。')
        if (code === 'too-large') throw new Error(message || '截图过大，请框选更小的区域后重试。')
        if (code === 'client-not-focused') throw new Error(message || '浏览器窗口不在前台，无法在截图时隐藏或最小化它。请回到 DSH 页面并重试。')
        if (code === 'window-control-failed') throw new Error(message || '无法隐藏或最小化 DSH 窗口。请手动最小化 DSH 后重试。')
        if (message) throw new Error(message)
        throw new Error(`截图失败（HTTP ${response.status}），请重试。`)
      }
      if (!contentType.toLowerCase().startsWith('image/png')) {
        throw new Error('截图服务返回了意外的响应格式。')
      }

      const blob = await response.blob()
      if (!blob || blob.size === 0) throw new Error('截图结果为空，请重试。')
      // The PNG lives as an in-memory Blob / object URL. uploadImages=false is
      // deliberate: keep the bytes inline in the draft and never stage or save
      // an image file on disk. Nothing is sent automatically either.
      const file = new File([blob], pngFilename(), { type: 'image/png' })
      const drafts = conversation.createDrafts(sessionId, [file], false)
      if (!drafts || drafts.length === 0) throw new Error('无法创建图片附件，请重试。')
      const ids = drafts.map(draft => draft.id)

      let accepted = false
      try {
        accepted = input.addAttachments(ids)
      } catch (error) {
        accepted = false
      }
      if (!accepted) {
        if (typeof conversation.releaseDraftAttachments === 'function') conversation.releaseDraftAttachments(drafts)
        throw new Error('输入框现在无法添加附件（可能正在发送消息），请稍后再试。')
      }
      return true
    }

    function apply(ctx) {
      const commandUi = ctx.get('commandUi')
      if (!commandUi) return
      clearLegacyInfoNotices(ctx)
      ctx.effect(
        () =>
          commandUi.register({
            name: 'screenshot',
            label: () => '截图',
            description: () => '框选桌面区域并放进输入框，截图时自动隐藏 DSH，不保存本地文件',
            icon: ScreenshotIcon,
            available: () => true,
            ui: {
              kind: 'action',
              run: async session => {
                try {
                  await captureInto(session.sessionId, 'region', ctx)
                } catch (error) {
                  notifyErrorFor(ctx, session.sessionId, error instanceof Error ? error.message : String(error))
                }
              },
            },
          }),
        'dsh-screenshot-studio: composer screenshot command',
      )
    }

    exports.name = 'dsh-screenshot-studio'
    exports.inject = ['sessions', 'commandUi']
    exports.apply = apply
    return module.exports
  },
})
