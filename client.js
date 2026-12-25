/**
 * dsh-model-probe — browser half.
 *
 * 一个紧凑控件，挂在 `conversation.input.left` —— 工具行左侧那一格，也就是模型
 * 选择器所在行的另一端。它只做两件事：点一下，然后把 Host 报回来的数字显示出来。
 *
 * 手工撰写的 DSH 客户端模块：执行这个文件只注册一个惰性工厂，模块体的副作用
 * 都待在工厂闭包里。不经过打包器，所以这个包不需要构建步骤。
 *
 * @module dsh-model-probe/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-model-probe',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PROBE_URL = '/dsh-model-probe/probe'
    const SLOT = 'conversation.input.left'
    const ROW_ID = 'dsh-model-probe'
    const NS = 'modelProbe'

    /** 运行期文案。Plugin Manager 读的是 locale/*.json 里的 meta，这里管运行时。 */
    const EN = {
      probe: 'Check',
      probing: 'Checking…',
      offline: 'Offline',
      titleIdle: 'Send one minimal request to the selected model and measure the reply',
      titleProbing: 'Waiting for the first chunk…',
      titleOnline: (ms, provider, model) => `${provider} / ${model} — first chunk in ${ms} ms`,
      titleOffline: (reason) => `No reply: ${reason}`,
    }
    const ZH = {
      probe: '探活',
      probing: '检测中…',
      offline: '离线',
      titleIdle: '向当前选中的模型发一次最小请求，测量回包速度',
      titleProbing: '等待第一个响应块…',
      titleOnline: (ms, provider, model) => `${provider} / ${model} — 首块 ${ms} ms`,
      titleOffline: (reason) => `没有回包：${reason}`,
    }

    /**
     * 一次点击的状态：idle → probing → online / offline。
     *
     * 探测本身在 Host 侧完成（浏览器既不知道当前 provider 路由，也不能直接发模型
     * 请求）；这里只负责把结果画出来。延迟用「首块时间」，因为用户感觉到的卡顿在
     * 第一个字到达时就已经决定了。
     *
     * @param props - `sessionId` 由 slot 提供，`t` 与 `strings` 由注册时的 inject 提供。
     * @returns 控件。
     */
    function ModelProbe(props) {
      const { sessionId } = props
      // 文案由 apply 闭合进来（见下方 entry），不经过 slot 的 inject 通道：
      // 那条通道在有值之前会让组件先渲染一次 undefined，组件一旦抛错整个条目
      // 会被清空成一个空槽——比缺文案难查得多。
      const s = props.strings ?? EN
      const [phase, setPhase] = React.useState('idle')
      const [result, setResult] = React.useState(null)

      const run = () => {
        if (phase === 'probing') return
        setPhase('probing')
        setResult(null)
        fetch(PROBE_URL, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        })
          .then((response) => response.json().catch(() => null))
          .then((payload) => {
            setResult(payload)
            setPhase(payload !== null && payload.online === true ? 'online' : 'offline')
          })
          .catch((cause) => {
            // 网络层失败也要落到「离线」，否则按钮会停在检测中不再回来。
            setResult({ online: false, error: { message: String((cause && cause.message) || cause) } })
            setPhase('offline')
          })
      }

      let label = s.probe
      let tip = s.titleIdle
      let dotColor = 'var(--dsw-alias-label-tertiary, #6b869c)'

      if (phase === 'probing') {
        label = s.probing
        tip = s.titleProbing
        dotColor = 'var(--dsw-alias-state-warn-primary, #f5b942)'
      } else if (phase === 'online') {
        const ms = result?.firstChunkMs
        label = typeof ms === 'number' ? `${ms} ms` : s.probe
        tip = s.titleOnline(typeof ms === 'number' ? ms : '?', result?.provider ?? '?', result?.model ?? '?')
        dotColor = 'var(--dsw-alias-state-success-primary, #34d399)'
      } else if (phase === 'offline') {
        label = s.offline
        const reason = result?.error?.message ?? result?.error ?? 'unknown'
        tip = s.titleOffline(String(reason))
        dotColor = 'var(--dsw-alias-state-error-primary, #ff5d5d)'
      }

      return h(React.Fragment, null,
        h('style', { key: 'style' }, CSS),
        h('button', {
          key: 'button',
          type: 'button',
          className: 'dsh-mp-btn',
          onClick: run,
          disabled: phase === 'probing',
          title: tip,
          'aria-label': tip,
        },
          h('span', {
            key: 'dot',
            className: 'dsh-mp-dot',
            style: { background: dotColor },
          }),
          h('span', { key: 'label' }, label),
        ),
      )
    }

    /** 控件样式：只用主题 token，圆角/高度对齐工具行里其它紧凑控件。 */
    const CSS = [
      '.dsh-mp-btn{display:inline-flex;align-items:center;gap:5px;',
      'height:24px;padding:0 8px;margin:0 2px 0 0;',
      'font-size:12px;font-family:inherit;line-height:1;',
      'color:var(--dsw-alias-label-secondary,#93aabd);',
      'background:transparent;border:1px solid var(--dsw-alias-border-l1,rgba(120,120,120,.25));',
      'border-radius:6px;cursor:pointer;white-space:nowrap;',
      'transition:background .12s ease,color .12s ease,border-color .12s ease}',
      '.dsh-mp-btn:hover:not(:disabled){',
      'background:var(--dsw-alias-interactive-bg-hover,rgba(120,120,120,.12));',
      'color:var(--dsw-alias-label-primary,#e8f2f8);',
      'border-color:var(--dsw-alias-border-l2,rgba(120,120,120,.4))}',
      '.dsh-mp-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2fc6f0);outline-offset:1px}',
      '.dsh-mp-btn:disabled{cursor:default}',
      '.dsh-mp-dot{width:6px;height:6px;border-radius:50%;flex:0 0 auto}',
    ].join('')

    return {
      inject: ['slots'],
      apply(ctx) {
        // 运行时文案走 Client locale 服务；服务缺席时按页面语言就地判断，
        // 而不是让整个 slot 条目因为一个未定义的服务崩掉。
        let strings = null
        try {
          const locale = typeof ctx.get === 'function' ? ctx.get('locale') : undefined
          if (locale !== undefined && typeof locale.register === 'function' && typeof locale.bind === 'function') {
            locale.register(NS, { en: EN, zh: ZH })
            const t = locale.bind(NS)
            strings = {
              probe: t('probe'),
              probing: t('probing'),
              offline: t('offline'),
              titleIdle: t('titleIdle'),
              titleProbing: t('titleProbing'),
              titleOnline: (ms, provider, model) => t('titleOnline')
                .replace('{ms}', ms).replace('{provider}', provider).replace('{model}', model),
              titleOffline: (reason) => t('titleOffline').replace('{reason}', reason),
            }
          }
        } catch { /* locale 缺席就走下面的回退 */ }

        if (strings === null) {
          const lang = String((typeof navigator !== 'undefined' && navigator.language) || 'en').toLowerCase()
          strings = lang.startsWith('zh') ? ZH : EN
        }

        const resolved = strings
        const Entry = (props) => ModelProbe({ ...props, strings: resolved })
        ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: ROW_ID,
          order: 50,
        }, Entry))
      },
    }
  },
})
