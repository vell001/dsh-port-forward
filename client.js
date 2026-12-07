// dsh-port-forward — Client half.
//
// Right sidebar tab「端口转发」: manage ssh -L tunnels. Every forward chooses
// whether its LOCAL port is reachable from the network (远程访问, 0.0.0.0 — the
// default) or only from this machine (仅本机, 127.0.0.1).
window.__ModuleLoader__.load({
  id: 'dsh-port-forward',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-port-forward'
    const TAB_ID = 'dsh-port-forward'
    const TAB_KIND = 'dsh-port-forward'
    const ROUTE = '/dsh-port-forward/forwards'
    const REMOTE_ACCESS = '0.0.0.0'
    const LOCALHOST = '127.0.0.1'

    const DICT = {
      zh: {
        'meta.title': '端口转发',
        'meta.description': '把远程机器的端口转发到本机，可选择本机端口对局域网开放或仅本机访问。',
        tab: '端口转发',
        'guide.desc': '管理 ssh -L 端口转发',
        add: '添加转发',
        refresh: '刷新',
        probe: '探测远程端口',
        probing: '探测中…',
        empty: '还没有转发。点「添加转发」把远程机器的端口带到本机。',
        'col.local': '本机端口',
        'col.target': '远程目标',
        'col.machine': '机器',
        'col.access': '本机访问范围',
        'col.state': '状态',
        'col.actions': '操作',
        accessRemote: '远程访问',
        accessLocal: '仅本机',
        accessRemoteHint: '0.0.0.0 — 局域网内其他设备可访问',
        accessLocalHint: '127.0.0.1 — 只有这台机器可访问',
        stateActive: '运行中',
        stateStarting: '启动中',
        stateStopped: '已停止',
        stateError: '失败',
        start: '启动',
        stop: '停止',
        edit: '编辑',
        remove: '删除',
        save: '保存',
        cancel: '取消',
        confirmRemove: '删除这条转发？',
        autoStart: 'DSH 启动时自动开始',
        'field.machine': '机器（dsh-remote 机器列表）',
        'field.target': '或 SSH 目标（别名 / 主机）',
        'field.username': '用户名（可选）',
        'field.sshPort': 'SSH 端口（可选）',
        'field.listenPort': '本机端口',
        'field.listenPortHint': '留空或点「自动」：从远程端口开始找第一个没被占用的本机端口',
        'port.auto': '自动',
        'port.autoOn': '自动选择中：本机端口跟随远程端口，被占用时自动 +1',
        'port.shifted': '本机端口 {from} 已被占用，已自动改用 {to}',
        'port.checking': '正在检查本机端口…',
        'field.targetHost': '远程地址',
        'field.targetPort': '远程端口',
        'field.label': '备注（可选）',
        'field.access': '本机端口访问范围',
        'field.targetHint': '远程机器上服务监听的地址，一般是 127.0.0.1',
        'error.title': '操作失败',
        'probe.empty': '远程没有发现监听端口',
        'probe.add': '转发',
        'warn.password': '该机器使用密码登录且本机没有 sshpass，请改用密钥或 SSH agent。',
        'warn.remoteAccess': '已开启远程访问：本机端口对局域网可见。',
      },
      en: {
        'meta.title': 'Port Forwarding',
        'meta.description': 'Forward remote ports to this machine, choosing whether the local port is network-reachable or localhost-only.',
        tab: 'Ports',
        'guide.desc': 'Manage ssh -L port forwards',
        add: 'Add forward',
        refresh: 'Refresh',
        probe: 'Probe remote ports',
        probing: 'Probing…',
        empty: 'No forwards yet. Use “Add forward” to bring a remote port to this machine.',
        'col.local': 'Local port',
        'col.target': 'Remote target',
        'col.machine': 'Machine',
        'col.access': 'Local access',
        'col.state': 'State',
        'col.actions': 'Actions',
        accessRemote: 'Remote access',
        accessLocal: 'Localhost only',
        accessRemoteHint: '0.0.0.0 — reachable from other devices on the network',
        accessLocalHint: '127.0.0.1 — reachable only from this machine',
        stateActive: 'Running',
        stateStarting: 'Starting',
        stateStopped: 'Stopped',
        stateError: 'Failed',
        start: 'Start',
        stop: 'Stop',
        edit: 'Edit',
        remove: 'Delete',
        save: 'Save',
        cancel: 'Cancel',
        confirmRemove: 'Delete this forward?',
        autoStart: 'Start automatically when DSH starts',
        'field.machine': 'Machine (dsh-remote registry)',
        'field.target': 'or SSH target (alias / host)',
        'field.username': 'Username (optional)',
        'field.sshPort': 'SSH port (optional)',
        'field.listenPort': 'Local port',
        'field.listenPortHint': 'Leave empty or press “Auto”: picks the first free local port starting at the remote port',
        'port.auto': 'Auto',
        'port.autoOn': 'Auto: the local port follows the remote port and moves up while taken',
        'port.shifted': 'Local port {from} is taken, using {to} instead',
        'port.checking': 'Checking local ports…',
        'field.targetHost': 'Remote address',
        'field.targetPort': 'Remote port',
        'field.label': 'Note (optional)',
        'field.access': 'Local port access',
        'field.targetHint': 'Address the remote service listens on, usually 127.0.0.1',
        'error.title': 'Action failed',
        'probe.empty': 'No listening ports found on the remote',
        'probe.add': 'Forward',
        'warn.password': 'This machine uses password auth and sshpass is missing; use a key or an SSH agent.',
        'warn.remoteAccess': 'Remote access is on: the local port is visible to the network.',
      },
    }

    // ── theme tokens ────────────────────────────────────────────────────────
    const v = (name, fb) => `var(${name}, ${fb})`
    const T = {
      bg: v('--dsw-alias-bg-layer-2', 'rgba(128,128,128,0.07)'),
      bg2: v('--dsw-alias-interactive-bg-hover', 'rgba(128,128,128,0.10)'),
      border: v('--dsw-alias-border-l2', 'rgba(128,128,128,0.30)'),
      borderStrong: v('--dsw-alias-border-l3', 'rgba(128,128,128,0.50)'),
      text: v('--dsw-alias-label-primary', '#e4e4e7'),
      muted: v('--dsw-alias-label-secondary', '#929298'),
      faint: v('--dsw-alias-label-tertiary', '#929298'),
      accent: v('--dsw-alias-button-primary-fill', '#2563eb'),
      accentHover: v('--dsw-alias-button-primary-hover', '#1d4ed8'),
      onAccent: v('--dsw-alias-label-primary-foreground', '#ffffff'),
      ok: v('--dsw-alias-state-success-primary', '#4caf7d'),
      danger: v('--dsw-alias-state-error-primary', '#e06c75'),
      warn: v('--dsw-alias-state-warn-label', '#e5c07b'),
    }

    const inputS = {
      width: '100%', boxSizing: 'border-box', padding: '5px 8px', fontSize: 12,
      color: T.text, background: v('--dsw-alias-bg-module-platform', 'rgba(128,128,128,0.12)'),
      border: '1px solid ' + T.border, borderRadius: 6, outline: 'none',
    }
    const labelS = { fontSize: 11, color: T.muted, marginBottom: 3, display: 'block' }
    const btnS = {
      fontSize: 12, lineHeight: 1.4, padding: '4px 10px', borderRadius: 6, cursor: 'pointer',
      color: T.text, background: v('--dsw-alias-bg-module-platform', 'rgba(128,128,128,0.12)'),
      border: '1px solid ' + T.border, whiteSpace: 'nowrap', flex: 'none',
    }
    const primaryBtnS = {
      ...btnS,
      background: T.accent, borderColor: T.accent, color: T.onAccent, fontWeight: 500,
    }
    const dangerBtnS = { ...btnS, color: T.danger, borderColor: T.danger }
    const thS = { textAlign: 'left', fontSize: 11, fontWeight: 500, color: T.muted, padding: '4px 6px', whiteSpace: 'nowrap' }
    const tdS = { fontSize: 12, color: T.text, padding: '5px 6px', verticalAlign: 'middle' }

    function apiPath(path) {
      if (typeof window !== 'undefined' && window.location && window.location.protocol === 'dsh-app:') return '/api' + path
      const base = typeof document !== 'undefined' ? document.baseURI : ''
      if (!base) return path
      try {
        const baseUrl = new URL(base)
        if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') return path
        return new URL('.', baseUrl).pathname + path.replace(/^\/+/, '')
      } catch { return path }
    }

    function makeApi(t) {
      return async function call(method, body) {
        const opts = { method, headers: {}, credentials: 'same-origin' }
        if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body) }
        const res = await fetch(apiPath(ROUTE), opts)
        const data = await res.json().catch(() => ({}))
        if (Array.isArray(data && data.forwards)) data.forwards = data.forwards
        if (!res.ok || (data && data.ok === false)) {
          const err = new Error((data && (data.error || data.message)) || ('HTTP ' + res.status))
          err.data = data
          throw err
        }
        return data
      }
    }

    const emptyForm = (machines) => ({
      id: '',
      label: '',
      machineId: (machines && machines[0] && machines[0].id) || '',
      target: '',
      username: '',
      sshPort: '',
      listenPort: '',
      listenHost: REMOTE_ACCESS, // default: remote access
      targetHost: '127.0.0.1',
      targetPort: '',
      autoStart: false,
      autoPort: true, // default: the local port is chosen automatically
      portNote: '',
    })

    function Field(props) {
      return h('div', { style: { marginBottom: 8 } },
        h('label', { style: labelS }, props.label),
        props.children,
        props.hint ? h('div', { style: { fontSize: 10, color: T.muted, marginTop: 2 } }, props.hint) : null)
    }

    function AccessPicker(props) {
      const { value, onChange, t } = props
      const option = (host, label, hint) => h('button', {
        type: 'button',
        onClick: () => onChange(host),
        title: hint,
        style: {
          ...btnS,
          flex: 1,
          background: value === host ? T.accent : btnS.background,
          borderColor: value === host ? T.accent : T.border,
          color: value === host ? T.onAccent : T.text,
          fontWeight: value === host ? 500 : 400,
        },
      }, label)
      return h('div', { style: { display: 'flex', gap: 6 } },
        option(REMOTE_ACCESS, t('accessRemote'), t('accessRemoteHint')),
        option(LOCALHOST, t('accessLocal'), t('accessLocalHint')))
    }

    function ForwardForm(props) {
      const { form, setForm, machines, t, busy, onSubmit, onCancel, submitLabel, api } = props
      const [checking, setChecking] = useState(false)
      const set = (key) => (event) => {
        const value = event && event.target ? event.target.value : event
        setForm((prev) => ({ ...prev, [key]: value }))
      }
      const autoPort = !!form.autoPort

      // While auto mode is on, keep the local port pointed at the first free
      // port at or above the remote port. The host half does the real bind
      // test; the client only asks for the verdict.
      useEffect(() => {
        if (!autoPort || !api) return undefined
        const remote = String(form.targetPort || '').trim()
        const desired = /^[0-9]{1,5}$/.test(remote) ? Number(remote) : 0
        if (!desired) { setForm((prev) => (prev.listenPort === '' ? prev : { ...prev, listenPort: '' })); return undefined }
        let cancelled = false
        setChecking(true)
        const timer = window.setTimeout(() => {
          api('POST', { action: 'freePort', desired, listenHost: form.listenHost, id: form.id || '' })
            .then((data) => {
              if (cancelled) return
              const chosen = String(data.port)
              setForm((prev) => ({
                ...prev,
                listenPort: chosen,
                portNote: data.shifted ? t('port.shifted', { from: String(data.desired), to: chosen }) : '',
              }))
            })
            .catch(() => { if (!cancelled) setForm((prev) => ({ ...prev, portNote: '' })) })
            .finally(() => { if (!cancelled) setChecking(false) })
        }, 250)
        return () => { cancelled = true; window.clearTimeout(timer) }
      }, [autoPort, api, form.targetPort, form.listenHost, form.id, setForm, t])

      return h('div', {
        style: { border: '1px solid ' + T.border, borderRadius: 8, padding: 10, background: T.bg, marginBottom: 10 },
      },
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 10px' } },
        h(Field, { label: t('field.machine') },
          h('select', { style: inputS, value: form.machineId, onChange: set('machineId') },
            h('option', { value: '' }, '—'),
            machines.map((m) => h('option', { key: m.id, value: m.id }, m.name + ' (' + m.host + ')')))),
        h(Field, { label: t('field.target'), hint: form.machineId ? '' : t('field.targetHint') },
          h('input', { style: inputS, value: form.target, placeholder: 'my-server', onChange: set('target'), disabled: !!form.machineId })),
        h(Field, { label: t('field.listenPort'), hint: autoPort ? t('port.autoOn') : t('field.listenPortHint') },
          h('div', { style: { display: 'flex', gap: 6 } },
            h('input', {
              style: { ...inputS, flex: '1 1 auto', minWidth: 0 },
              value: form.listenPort,
              placeholder: autoPort ? (form.targetPort || '8080') : '8080',
              inputMode: 'numeric',
              readOnly: autoPort,
              title: autoPort ? t('port.autoOn') : '',
              onChange: (event) => {
                const value = event && event.target ? event.target.value : event
                setForm((prev) => ({ ...prev, listenPort: value, autoPort: false, portNote: '' }))
              },
            }),
            h('button', {
              type: 'button',
              title: t('field.listenPortHint'),
              'aria-pressed': autoPort,
              style: {
                ...btnS,
                background: autoPort ? T.accent : btnS.background,
                borderColor: autoPort ? T.accent : T.border,
                color: autoPort ? T.onAccent : T.text,
              },
              onClick: () => setForm((prev) => ({ ...prev, autoPort: !prev.autoPort, portNote: '' })),
            }, checking ? t('port.checking') : t('port.auto'))),
          form.portNote ? h('div', { style: { fontSize: 10, color: T.warn, marginTop: 2 } }, form.portNote) : null),
        h(Field, { label: t('field.targetPort') },
          h('input', { style: inputS, value: form.targetPort, placeholder: '8080', inputMode: 'numeric', onChange: set('targetPort') })),
        h(Field, { label: t('field.targetHost'), hint: t('field.targetHint') },
          h('input', { style: inputS, value: form.targetHost, onChange: set('targetHost') })),
        h(Field, { label: t('field.label') },
          h('input', { style: inputS, value: form.label, onChange: set('label') })),
        form.machineId ? null : h(Field, { label: t('field.username') },
          h('input', { style: inputS, value: form.username, onChange: set('username') })),
        form.machineId ? null : h(Field, { label: t('field.sshPort') },
          h('input', { style: inputS, value: form.sshPort, placeholder: '22', inputMode: 'numeric', onChange: set('sshPort') }))),
      h(Field, { label: t('field.access') },
        h(AccessPicker, { value: form.listenHost, onChange: set('listenHost'), t }),
        h('div', { style: { fontSize: 10, color: form.listenHost === REMOTE_ACCESS ? T.warn : T.muted, marginTop: 4 } },
          form.listenHost === REMOTE_ACCESS ? t('warn.remoteAccess') : t('accessLocalHint'))),
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: T.text, marginBottom: 8 } },
        h('input', { type: 'checkbox', checked: !!form.autoStart, onChange: (e) => setForm((prev) => ({ ...prev, autoStart: e.target.checked })) }),
        t('autoStart')),
      h('div', { style: { display: 'flex', gap: 6, justifyContent: 'flex-end' } },
        h('button', { type: 'button', style: btnS, onClick: onCancel, disabled: busy }, t('cancel')),
        h('button', { type: 'button', style: primaryBtnS, onClick: onSubmit, disabled: busy }, submitLabel || t('save'))))
    }

    let rootCtx = null

    function Panel() {
      const ctx = rootCtx
      const t = useMemo(() => ctx.locale.bind(NS), [ctx])
      const api = useMemo(() => makeApi(t), [t])
      const [forwards, setForwards] = useState([])
      const [machines, setMachines] = useState([])
      const [sshpass, setSshpass] = useState(true)
      const [form, setForm] = useState(null)
      const [busyId, setBusyId] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [probing, setProbing] = useState(false)
      const [probed, setProbed] = useState(null)
      const [probeOpen, setProbeOpen] = useState(true)
      const timer = useRef(0)
      const formAnchor = useRef(null)

      const load = useCallback(async () => {
        try {
          const data = await api('GET')
          setForwards(data.forwards || [])
          setMachines(data.machines || [])
          setSshpass(data.sshpass !== false)
        } catch (err) { setError((err && err.message) || String(err)) }
      }, [api])

      useEffect(() => {
        void load()
        timer.current = window.setInterval(() => { void load() }, 4000)
        return () => window.clearInterval(timer.current)
      }, [load])

      const run = useCallback(async (id, fn) => {
        setError('')
        setBusyId(id)
        setBusy(true)
        try {
          const data = await fn()
          if (data && Array.isArray(data.forwards)) setForwards(data.forwards)
        } catch (err) {
          setError((err && err.message) || String(err))
          if (err && err.data && Array.isArray(err.data.forwards)) setForwards(err.data.forwards)
        } finally { setBusyId(''); setBusy(false) }
      }, [])

      const submit = useCallback(() => {
        if (!form) return
        const payload = {
          label: form.label,
          machineId: form.machineId,
          target: form.machineId ? '' : form.target,
          username: form.machineId ? '' : form.username,
          sshPort: form.machineId ? '' : form.sshPort,
          listenPort: form.listenPort,
          listenHost: form.listenHost,
          targetHost: form.targetHost,
          targetPort: form.targetPort,
          autoStart: form.autoStart,
        }
        void run('form', () => (form.id
          ? api('POST', { action: 'update', id: form.id, ...payload })
          : api('POST', { action: 'define', ...payload })).then((data) => { setForm(null); return data }))
      }, [form, api, run])

      const probe = useCallback(async () => {
        setError('')
        setProbing(true)
        setProbed(null)
        try {
          const target = form || emptyForm(machines)
          const data = await api('POST', {
            action: 'probe',
            machineId: target.machineId,
            target: target.target,
            username: target.username,
            sshPort: target.sshPort,
          })
          setProbed(data.ports || [])
          setProbeOpen(true)
        } catch (err) { setError((err && err.message) || String(err)) }
        finally { setProbing(false) }
      }, [api, form, machines])

      const stateLabel = (row) => t(row.state === 'active' ? 'stateActive'
        : row.state === 'starting' ? 'stateStarting'
          : row.state === 'error' ? 'stateError' : 'stateStopped')
      const stateColor = (row) => (row.state === 'active' ? T.ok
        : row.state === 'error' ? T.danger
          : row.state === 'starting' ? T.warn : T.muted)

      const needPass = !sshpass && forwards.some((row) => row.machineId && (machines.find((m) => m.id === row.machineId) || {}).hasPassword)

      return h('div', {
        style: {
          padding: 10, height: '100%', boxSizing: 'border-box', overflow: 'auto',
          color: T.text, fontSize: 12, maxWidth: '100%',
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, flexWrap: 'wrap' } },
          h('div', { style: { fontSize: 13, fontWeight: 600, flex: '1 1 auto', minWidth: 0 } }, t('tab')),
          h('button', { type: 'button', style: btnS, onClick: () => { void load() }, disabled: busy }, t('refresh')),
          h('button', { type: 'button', style: btnS, onClick: probe, disabled: probing }, probing ? t('probing') : t('probe')),
          h('button', {
            type: 'button', style: primaryBtnS, disabled: busy,
            onClick: () => setForm(emptyForm(machines)),
          }, t('add'))),

        error ? h('div', {
          style: { border: '1px solid ' + T.danger, color: T.danger, borderRadius: 6, padding: '6px 8px', marginBottom: 8, fontSize: 12, wordBreak: 'break-word' },
        }, error) : null,
        needPass ? h('div', { style: { color: T.warn, fontSize: 11, marginBottom: 8 } }, t('warn.password')) : null,

        h('div', { ref: formAnchor, style: { scrollMarginTop: 8 } },
          form ? h(ForwardForm, {
            form, setForm, machines, t, busy, api,
            onSubmit: submit,
            onCancel: () => setForm(null),
            submitLabel: form.id ? t('save') : t('add'),
          }) : null),

        probed ? h('div', { style: { border: '1px solid ' + T.border, borderRadius: 8, marginBottom: 10 } },
          h('button', {
            type: 'button',
            'aria-expanded': probeOpen,
            style: {
              display: 'flex', alignItems: 'center', gap: 6, width: '100%',
              padding: '6px 8px', background: 'transparent', border: 0, borderRadius: 8,
              color: T.muted, fontSize: 11, font: 'inherit', cursor: 'pointer', textAlign: 'left',
            },
            onClick: () => setProbeOpen((open) => !open),
          },
          h('span', { 'aria-hidden': 'true', style: { flex: 'none', width: 10, display: 'inline-block' } }, probeOpen ? '▾' : '▸'),
          h('span', { style: { flex: '1 1 auto', minWidth: 0 } }, t('probe') + '：' + (probed.length ? probed.length : t('probe.empty')))),
          probeOpen ? h('div', { style: { padding: '0 8px 8px' } },
            probed.map((row) => h('div', {
              key: row.port,
              style: { display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0' },
            },
            h('span', { style: { fontFamily: 'monospace' } }, String(row.port)),
            h('span', { style: { color: T.muted, fontSize: 11, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              (row.addresses || []).join(', ') + (row.process ? ' · ' + row.process : '')),
            h('button', {
              type: 'button', style: btnS,
              onClick: () => {
                setForm((prev) => ({
                  ...(prev || emptyForm(machines)),
                  listenPort: String(row.port),
                  targetPort: String(row.port),
                  targetHost: '127.0.0.1',
                  listenHost: (prev && prev.listenHost) || REMOTE_ACCESS,
                  autoPort: true,
                  portNote: '',
                }))
                // A long port list would otherwise hide the form the user just
                // filled in, making the click look like it did nothing.
                setProbeOpen(false)
                try { formAnchor.current && formAnchor.current.scrollIntoView({ block: 'nearest' }) } catch { /* older browsers */ }
              },
            }, t('probe.add'))))) : null) : null,

        forwards.length === 0 && !form
          ? h('div', { style: { color: T.muted, fontSize: 12, padding: '18px 4px', lineHeight: 1.6 } }, t('empty'))
          : h('table', { style: { width: '100%', borderCollapse: 'collapse', tableLayout: 'auto' } },
            h('thead', null, h('tr', { style: { borderBottom: '1px solid ' + T.border } },
              h('th', { style: thS }, t('col.local')),
              h('th', { style: thS }, t('col.target')),
              h('th', { style: thS }, t('col.machine')),
              h('th', { style: thS }, t('col.access')),
              h('th', { style: thS }, t('col.state')),
              h('th', { style: thS }, t('col.actions')))),
            h('tbody', null, forwards.map((row) => h('tr', {
              key: row.id, style: { borderBottom: '1px solid ' + T.border },
            },
            h('td', { style: { ...tdS, fontFamily: 'monospace' } }, String(row.listenPort)),
            h('td', { style: { ...tdS, fontFamily: 'monospace' } }, row.targetHost + ':' + row.targetPort),
            h('td', { style: tdS }, row.machineName || row.sshTarget || '—'),
            h('td', { style: tdS },
              h('span', {
                title: row.remoteAccess ? t('accessRemoteHint') : t('accessLocalHint'),
                style: {
                  fontSize: 11, padding: '1px 6px', borderRadius: 999,
                  border: '1px solid ' + (row.remoteAccess ? T.warn : T.border),
                  color: row.remoteAccess ? T.warn : T.muted,
                },
              }, row.remoteAccess ? t('accessRemote') : t('accessLocal'))),
            h('td', { style: tdS },
              h('span', { style: { color: stateColor(row) } }, stateLabel(row)),
              row.error ? h('div', { style: { color: T.danger, fontSize: 10, maxWidth: 180, wordBreak: 'break-word' } }, row.error) : null),
            h('td', { style: { ...tdS, whiteSpace: 'nowrap' } },
              h('button', {
                type: 'button', style: btnS, disabled: busy,
                onClick: () => run(row.id, () => api('POST', { action: row.active ? 'stop' : 'start', id: row.id })),
              }, row.active ? t('stop') : t('start')),
              h('button', {
                type: 'button', style: { ...btnS, marginLeft: 4 }, disabled: busy,
                onClick: () => setForm({
                  id: row.id, label: row.label || '', machineId: row.machineId || '',
                  target: row.target || '', username: row.username || '', sshPort: row.sshPort ? String(row.sshPort) : '',
                  listenPort: String(row.listenPort), listenHost: row.listenHost,
                  targetHost: row.targetHost, targetPort: String(row.targetPort), autoStart: !!row.autoStart,
                  autoPort: false, portNote: '',
                }),
              }, t('edit')),
              h('button', {
                type: 'button', style: { ...dangerBtnS, marginLeft: 4 }, disabled: busy,
                onClick: () => {
                  if (typeof window !== 'undefined' && !window.confirm(t('confirmRemove'))) return
                  void run(row.id, () => api('POST', { action: 'remove', id: row.id }))
                },
              }, t('remove'))))))))
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), NS + ': dictionaries')
        const t = ctx.locale.bind(NS)

        const disposeType = ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          keepMounted: true,
          priority: 'extension',
          title: () => t('tab'),
          guide: [{ id: TAB_ID, order: 60, title: () => t('tab'), description: () => t('guide.desc') }],
        })
        ctx.effect(() => () => { try { disposeType() } catch { /* already released */ } }, NS + ': tab type')

        rootCtx = ctx
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
        }, Panel)), NS + ': tab body')
      },
    }
  },
})
