/**
 * dsh-persona-presets — Client half.
 *
 * Two surfaces:
 *   1. `conversation.input.left` — a compact persona button in the composer tool row.
 *      Clicking it opens a small menu listing saved personas plus 默认; clicking one
 *      selects it for the CURRENT session via the Host route.
 *   2. `settings.section` — a management page (设置 → 人格预设) to add/edit/delete personas.
 *
 * Everything visible uses the Host theme tokens so light and dark themes follow the app.
 */
window.__ModuleLoader__.load({
  id: 'dsh-persona-presets',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    class Boundary extends React.Component {
      constructor(props) { super(props); this.state = { err: '' } }
      static getDerivedStateFromError(error) { return { err: String((error && error.message) || error) } }
      render() { return this.state.err !== '' ? null : this.props.children }
    }

    const ENDPOINT = (() => {
      try { return new URL('persona-presets/api', document.baseURI).pathname }
      catch { return '/persona-presets/api' }
    })()

    async function request(path, init) {
      try {
        const response = await fetch(ENDPOINT + path, init)
        const payload = await response.json().catch(() => null)
        if (!response.ok || !payload || payload.ok !== true) {
          return { ok: false, error: (payload && payload.error && payload.error.message) || ('HTTP ' + response.status) }
        }
        return { ok: true, value: payload.value }
      } catch (error) {
        return { ok: false, error: String((error && error.message) || error) }
      }
    }
    const getState = () => request('/state')
    const postJson = (path, body) => request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

    // A tiny shared store so the composer button and the settings page see the same list.
    const shared = { state: null, dataFile: '', listeners: new Set() }
    function publish(state, dataFile) {
      shared.state = state
      if (typeof dataFile === 'string') shared.dataFile = dataFile
      for (const listener of shared.listeners) listener()
    }
    function useShared() {
      const [snapshot, setSnapshot] = React.useState({ state: shared.state, dataFile: shared.dataFile })
      React.useEffect(() => {
        const listener = () => setSnapshot({ state: shared.state, dataFile: shared.dataFile })
        shared.listeners.add(listener)
        listener()
        return () => { shared.listeners.delete(listener) }
      }, [])
      return snapshot
    }

    const CSS = `
      .dshpp-wrap { position: relative; display: inline-flex; }
      .dshpp-btn {
        display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 9px;
        border-radius: 11px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,132,140,.38));
        background: transparent; color: inherit; font: inherit; font-size: 11px; line-height: 1;
        white-space: nowrap; cursor: pointer; opacity: .82;
      }
      .dshpp-btn:hover { opacity: 1; }
      .dshpp-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4C7DFF); outline-offset: 2px; }
      .dshpp-btn[data-active="true"] { border-color: var(--dsw-alias-brand-primary, #4C7DFF); opacity: 1; }
      .dshpp-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-brand-primary, #4C7DFF); flex: 0 0 auto; }
      .dshpp-name { max-width: 120px; overflow: hidden; text-overflow: ellipsis; }
      .dshpp-caret { font-size: 8px; opacity: .6; }
      .dshpp-panel {
        position: absolute; bottom: calc(100% + 8px); left: 0; z-index: 50; box-sizing: border-box;
        width: 240px; max-width: min(240px, calc(100vw - 28px)); max-height: 320px; overflow: auto;
        border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2, rgba(128,132,140,.34));
        background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary, CanvasText);
        box-shadow: 0 12px 28px -10px rgba(0,0,0,.30), 0 2px 6px rgba(0,0,0,.10);
        font-size: 12px; text-align: left; padding: 6px;
      }
      .dshpp-head { padding: 4px 8px 6px; font-size: 10.5px; opacity: .55; }
      .dshpp-row {
        display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box;
        padding: 7px 8px; border: none; border-radius: 8px; background: transparent; color: inherit;
        font: inherit; font-size: 12px; text-align: left; cursor: pointer;
      }
      .dshpp-row:hover { background: rgba(128,132,140,.14); }
      .dshpp-row:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4C7DFF); outline-offset: -2px; }
      .dshpp-row[data-current="true"] { background: rgba(128,132,140,.16); }
      .dshpp-rowname { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dshpp-check { flex: 0 0 auto; color: var(--dsw-alias-brand-primary, #4C7DFF); font-weight: 700; }
      .dshpp-hint { padding: 6px 8px 2px; font-size: 10.5px; opacity: .55; line-height: 1.5; }
      .dshpp-empty { padding: 8px; font-size: 11px; opacity: .6; }
      .dshpp-link { border: none; background: transparent; color: var(--dsw-alias-brand-primary, #4C7DFF);
        font: inherit; font-size: 11px; padding: 0; cursor: pointer; }
      .dshpp-link:hover { text-decoration: underline; }
      .dshpp-set { display: flex; flex-direction: column; gap: 16px; padding: 6px 0 14px; max-width: 640px; }
      .dshpp-set-legend { font-size: 11px; opacity: .55; }
      .dshpp-set-row { display: flex; align-items: center; gap: 10px; min-height: 26px; }
      .dshpp-set-label { flex: 1 1 auto; font-size: 12px; min-width: 0; }
      .dshpp-set-sub { font-size: 10.5px; opacity: .5; }
      .dshpp-set input[type="text"], .dshpp-set textarea {
        box-sizing: border-box; width: 100%; font: inherit; font-size: 12px; padding: 6px 8px; border-radius: 7px;
        border: 1px solid var(--dsw-alias-border-l2, rgba(128,132,140,.38));
        background: var(--dsw-alias-bg-layer-1, Canvas); color: inherit;
      }
      .dshpp-set textarea { min-height: 120px; resize: vertical; line-height: 1.5; }
      .dshpp-set-card { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 10px;
        border: 1px solid var(--dsw-alias-border-l2, rgba(128,132,140,.28)); }
      .dshpp-set-card-head { display: flex; align-items: center; gap: 8px; }
      .dshpp-set-card-name { flex: 1 1 auto; font-size: 12.5px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
      .dshpp-set-card-prompt { font-size: 11.5px; opacity: .7; white-space: pre-wrap; line-height: 1.5; max-height: 76px; overflow: hidden; }
      .dshpp-btn-primary, .dshpp-btn-ghost {
        font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 7px; cursor: pointer;
        border: 1px solid var(--dsw-alias-border-l2, rgba(128,132,140,.38)); background: transparent; color: inherit;
      }
      .dshpp-btn-primary { border-color: var(--dsw-alias-brand-primary, #4C7DFF); color: var(--dsw-alias-brand-primary, #4C7DFF); }
      .dshpp-btn-primary:hover { background: rgba(76,125,255,.10); }
      .dshpp-btn-ghost:hover { background: rgba(128,132,140,.12); }
      .dshpp-btn:disabled, .dshpp-btn-primary:disabled, .dshpp-btn-ghost:disabled { opacity: .45; cursor: default; }
      .dshpp-error { font-size: 11px; color: #D92D33; }
      .dshpp-ok { font-size: 11px; color: #1F8A4C; }
      .dshpp-form { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 10px;
        border: 1px solid var(--dsw-alias-border-l2, rgba(128,132,140,.28)); background: rgba(128,132,140,.05); }
      .dshpp-form-actions { display: flex; gap: 8px; align-items: center; }
      .dshpp-field { display: flex; flex-direction: column; gap: 4px; }
      .dshpp-field-label { font-size: 11px; opacity: .6; }
      .dshpp-saved-hint { font-size: 10.5px; opacity: .5; word-break: break-all; }
    `

    function injectStyles() {
      if (typeof document === 'undefined') return () => {}
      const previous = document.querySelector('style[data-dsh-persona-presets]')
      if (previous) previous.remove()
      const tag = document.createElement('style')
      tag.setAttribute('data-dsh-persona-presets', 'true')
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => tag.remove()
    }

    // ---------------------------------------------------------------
    // Composer persona button
    // ---------------------------------------------------------------
    function ComposerButton(props) {
      const { state } = useShared()
      const [open, setOpen] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const wrapRef = React.useRef(null)
      const sessionId = props.sessionId || null

      React.useEffect(() => {
        let alive = true
        getState().then(result => {
          if (!alive || !result.ok) return
          publish(result.value.state, result.value.dataFile)
        })
        return () => { alive = false }
      }, [])

      React.useEffect(() => {
        if (!open || typeof document === 'undefined') return undefined
        const onPointerDown = event => {
          const root = wrapRef.current
          if (root && root.contains && !root.contains(event.target)) setOpen(false)
        }
        const onKeyDown = event => { if (event.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])

      const personas = state ? state.personas : []
      const rec = state && sessionId ? state.sessions[sessionId] : null
      const current = rec ? personas.find(item => item.id === rec.personaId) || null : null
      const [check, setCheck] = React.useState(null)
      React.useEffect(() => {
        setCheck(null)
        if (!open || !current || !sessionId) return
        let alive = true
        request('/check?sessionId=' + encodeURIComponent(sessionId)).then(result => {
          if (alive) setCheck(result.ok && result.value.personaId === current.id ? result.value : { error: true })
        })
        return () => { alive = false }
      }, [open, sessionId, current?.id, current?.prompt])
      const currentName = current ? current.name : '默认'

      const choose = async (personaId) => {
        if (busy) return
        if (!sessionId) { setError('请先创建会话，再选择人格。'); return }
        setBusy(true)
        setError('')
        const result = await postJson('/select', { sessionId, personaId })
        setBusy(false)
        if (!result.ok) { setError(result.error); return }
        publish(result.value.state)
        setOpen(false)
      }

      const openSettings = () => {
        const runtime = ctxRef.current
        const nav = runtime && runtime.get ? runtime.get('settingsNavigation') : null
        if (nav && typeof nav.open === 'function') {
          try { nav.open({ section: 'persona-presets' }); setOpen(false); return } catch { /* fall through */ }
        }
        setOpen(false)
      }

      const row = (personaId, label, isCurrent) => h('button', {
        key: personaId || 'default',
        type: 'button',
        className: 'dshpp-row',
        role: 'menuitemradio',
        'aria-checked': isCurrent ? 'true' : 'false',
        'data-current': isCurrent ? 'true' : 'false',
        disabled: busy,
        onClick: () => { void choose(personaId) },
      },
      h('span', { className: 'dshpp-rowname' }, label),
      isCurrent ? h('span', { className: 'dshpp-check', 'aria-hidden': 'true' }, '✓') : null)

      const panel = h('div', { className: 'dshpp-panel', role: 'menu', 'aria-label': '选择人格' },
        h('div', { className: 'dshpp-head' }, '当前会话的人格'),
        current && h('div', { className: 'dshpp-hint', role: 'status' },
          !check ? '正在核验…' : check.error ? '无法获取核验结果，请刷新页面' :
          check.found == null ? '尚未核验，发送消息后重新打开菜单' :
          new Date(check.at).toLocaleString() + (check.found ? ' · 请求系统消息中已找到完整人格' : ' · 未核实完整人格，请用新会话重试')),
        row(null, '默认', current === null),
        personas.length === 0
          ? h('div', { className: 'dshpp-empty' }, '还没有保存人格。')
          : personas.map(persona => row(persona.id, persona.name, current !== null && current.id === persona.id)),
        error !== '' ? h('div', { className: 'dshpp-hint dshpp-error' }, error) : null,
        h('div', { className: 'dshpp-hint' },
          '选中的人格自动前置，仅对当前会话生效。',
          ' ', h('button', { type: 'button', className: 'dshpp-link', onClick: openSettings }, '管理人格')))

      return h('span', { className: 'dshpp-wrap', ref: wrapRef },
        h('button', {
          type: 'button',
          className: 'dshpp-btn',
          'data-active': current ? 'true' : 'false',
          'aria-haspopup': 'menu',
          'aria-expanded': open ? 'true' : 'false',
          title: '切换当前会话的人格',
          onClick: () => setOpen(previous => !previous),
        },
        h('span', { className: 'dshpp-dot', 'aria-hidden': 'true' }),
        h('span', { className: 'dshpp-name' }, currentName),
        h('span', { className: 'dshpp-caret', 'aria-hidden': 'true' }, '▾')),
        open ? panel : null)
    }

    // ---------------------------------------------------------------
    // Settings page
    // ---------------------------------------------------------------
    function SettingsPage() {
      const { state, dataFile } = useShared()
      const [loaded, setLoaded] = React.useState(false)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [editingId, setEditingId] = React.useState(null)
      const [name, setName] = React.useState('')
      const [prompt, setPrompt] = React.useState('')
      const [confirmDelete, setConfirmDelete] = React.useState(null)

      React.useEffect(() => {
        let alive = true
        getState().then(result => {
          if (!alive) return
          if (result.ok) publish(result.value.state, result.value.dataFile)
          else setError(result.error)
          setLoaded(true)
        })
        return () => { alive = false }
      }, [])

      const personas = state ? state.personas : []

      const resetForm = () => { setEditingId(null); setName(''); setPrompt('') }

      const startEdit = (persona) => {
        setEditingId(persona.id)
        setName(persona.name)
        setPrompt(persona.prompt)
        setNotice('')
        setError('')
      }

      const save = async () => {
        if (busy) return
        setBusy(true)
        setError('')
        setNotice('')
        const result = await postJson('/personas', editingId ? { id: editingId, name, prompt } : { name, prompt })
        setBusy(false)
        if (!result.ok) { setError(result.error); return }
        publish(result.value.state)
        setNotice(editingId ? '已保存修改。' : '已添加人格。')
        resetForm()
      }

      const remove = async (id) => {
        if (busy) return
        setBusy(true)
        setError('')
        setNotice('')
        const result = await postJson('/personas/delete', { id })
        setBusy(false)
        if (!result.ok) { setError(result.error); return }
        publish(result.value.state)
        if (editingId === id) resetForm()
        setConfirmDelete(null)
        setNotice('已删除。')
      }

      if (!loaded) return h('div', { className: 'dshpp-set' }, h('div', { className: 'dshpp-set-legend' }, '读取中…'))

      return h('div', { className: 'dshpp-set' },
        error !== '' ? h('div', { className: 'dshpp-error' }, error) : null,
        notice !== '' ? h('div', { className: 'dshpp-ok' }, notice) : null,
        h('div', { className: 'dshpp-set-legend' }, '保存人格提示词。切换人格只改变当前会话的系统提示词中的人格段落，不改变模型和工具；不选择时保持默认人格。'),
        h('div', { className: 'dshpp-form' },
          h('div', { className: 'dshpp-set-legend' }, editingId ? '编辑人格' : '添加人格'),
          h('label', { className: 'dshpp-field' },
            h('span', { className: 'dshpp-field-label' }, '名称'),
            h('input', { type: 'text', value: name, maxLength: 40, placeholder: '例如：严谨工程师', onChange: event => setName(event.target.value) })),
          h('label', { className: 'dshpp-field' },
            h('span', { className: 'dshpp-field-label' }, '人格提示词'),
            h('textarea', { value: prompt, maxLength: 20000, placeholder: '描述这个人的说话方式、关注点和行为准则…', onChange: event => setPrompt(event.target.value) })),
          h('div', { className: 'dshpp-form-actions' },
            h('button', { type: 'button', className: 'dshpp-btn-primary', disabled: busy || name.trim() === '' || prompt.trim() === '', onClick: save }, editingId ? '保存修改' : '添加'),
            editingId ? h('button', { type: 'button', className: 'dshpp-btn-ghost', disabled: busy, onClick: resetForm }, '取消编辑') : null)),
        h('div', { className: 'dshpp-set-legend' }, `已保存的人格（${personas.length}）`),
        personas.length === 0
          ? h('div', { className: 'dshpp-set-sub' }, '还没有人格。在上面填写名称和提示词后点「添加」。')
          : personas.map(persona => h('div', { key: persona.id, className: 'dshpp-set-card' },
            h('div', { className: 'dshpp-set-card-head' },
              h('span', { className: 'dshpp-set-card-name' }, persona.name),
              h('button', { type: 'button', className: 'dshpp-btn-ghost', disabled: busy, onClick: () => startEdit(persona) }, '编辑'),
              confirmDelete === persona.id
                ? h('button', { type: 'button', className: 'dshpp-btn-ghost', disabled: busy, onClick: () => { void remove(persona.id) } }, '确认删除')
                : h('button', { type: 'button', className: 'dshpp-btn-ghost', disabled: busy, onClick: () => setConfirmDelete(persona.id) }, '删除')),
            h('div', { className: 'dshpp-set-card-prompt' }, persona.prompt))),
        dataFile !== '' ? h('div', { className: 'dshpp-saved-hint' }, '保存位置：' + dataFile) : null)
    }

    // Shared runtime context for settings navigation from the composer menu.
    const ctxRef = { current: null }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctxRef.current = ctx
        ctx.effect(() => injectStyles(), 'dsh-persona-presets: styles')
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'dsh-persona-presets',
          order: 35,
        }, props => h(Boundary, null, h(ComposerButton, props))))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'persona-presets',
          order: 60,
          label: () => '人格预设',
        }, () => h(Boundary, null, h(SettingsPage))))
      },
    }
  },
})
