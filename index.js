// dsh-port-forward — Host half.
//
// A self-contained port-forward manager. Unlike dsh-remote's built-in forward
// table (which always binds 127.0.0.1), every forward here carries an explicit
// `listenHost`: `0.0.0.0` exposes the local port to the LAN (远程访问, the
// default) and `127.0.0.1` keeps it localhost-only.
//
// Tunnels are real `ssh -L` child processes, so ssh_config aliases, keys,
// agents and ProxyJump all keep working exactly as they do in a terminal.
// Machines come from dsh-remote's registry when it exists
// ($DSH_HOME/remote-workspaces/machines.json); a forward may also name a raw
// ssh target.
//
// HTTP surface (Web + Desktop carriers):
//   GET  /dsh-port-forward/forwards            → { forwards, machines, sshpass, defaults }
//   POST /dsh-port-forward/forwards            → { action: define|update|start|stop|remove|probe|freePort, … }

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { homedir } from 'node:os'
import path from 'node:path'

const NS = 'dsh-port-forward'
const ROUTE = '/dsh-port-forward/forwards'
const DEFAULT_TARGET_HOST = '127.0.0.1'
const REMOTE_ACCESS = '0.0.0.0'
const LOCALHOST = '127.0.0.1'

function dshBase() {
  const env = process.env.DSH_HOME
  return env && String(env).trim() ? path.resolve(String(env).trim()) : path.join(homedir(), '.dsh')
}

const stateFile = () => path.join(dshBase(), 'port-forwards.json')
const machinesFile = () => path.join(dshBase(), 'remote-workspaces', 'machines.json')
const knownHostsFile = () => path.join(dshBase(), 'remote-workspaces', 'known_hosts')

// ── validation ───────────────────────────────────────────────────────────────

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function port(value, field) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new ApiError(400, `${field} 必须是 1–65535 的整数`)
  return n
}

function host(value, fallback) {
  const raw = String(value === undefined || value === null ? '' : value).trim()
  if (!raw) return fallback
  if (raw.length > 255 || /[\s'"\\]/.test(raw)) throw new ApiError(400, '主机名不合法')
  return raw
}

function listenHost(value) {
  // Anything that is not an explicit loopback request opens the port to the
  // network — the documented default is remote access.
  const raw = String(value === undefined || value === null ? '' : value).trim()
  if (raw === LOCALHOST || raw.toLowerCase() === 'localhost') return LOCALHOST
  if (raw === REMOTE_ACCESS || raw === '*' || raw === '') return REMOTE_ACCESS
  throw new ApiError(400, 'listenHost 只能是 0.0.0.0（远程访问）或 127.0.0.1（仅本机）')
}

function normalize(def) {
  return {
    id: String(def.id),
    label: String(def.label || '').slice(0, 120),
    machineId: def.machineId ? String(def.machineId) : '',
    // A raw ssh target (alias or host) used when no registry machine is named.
    target: def.target ? String(def.target).slice(0, 255) : '',
    sshPort: def.sshPort ? port(def.sshPort, 'sshPort') : 0,
    username: def.username ? String(def.username).slice(0, 64) : '',
    listenPort: port(def.listenPort, 'listenPort'),
    listenHost: listenHost(def.listenHost),
    targetHost: host(def.targetHost, DEFAULT_TARGET_HOST),
    targetPort: port(def.targetPort === undefined || def.targetPort === '' ? def.listenPort : def.targetPort, 'targetPort'),
    autoStart: !!def.autoStart,
  }
}

// ── persistence ──────────────────────────────────────────────────────────────

function loadState() {
  try {
    const parsed = JSON.parse(readFileSync(stateFile(), 'utf8'))
    if (parsed && Array.isArray(parsed.list)) {
      return parsed.list.map((row) => {
        try { return normalize(row) } catch { return null }
      }).filter(Boolean)
    }
  } catch { /* fresh install or unreadable → start clean */ }
  return []
}

function saveState(list) {
  const file = stateFile()
  try { mkdirSync(path.dirname(file), { recursive: true }) } catch { /* exists */ }
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, JSON.stringify({ version: 1, list }, null, 2), { mode: 0o600 })
  renameSync(tmp, file)
  try { chmodSync(file, 0o600) } catch { /* windows */ }
}

function loadMachines() {
  try {
    const parsed = JSON.parse(readFileSync(machinesFile(), 'utf8'))
    if (!parsed || !Array.isArray(parsed.list)) return []
    return parsed.list.filter((m) => m && m.id && m.host).map((m) => ({
      id: String(m.id),
      name: String(m.name || m.host),
      host: String(m.host),
      port: Number(m.port) || 22,
      username: String(m.username || ''),
      useSshConfig: !!m.useSshConfig,
      hasPassword: !!m.password,
      privateKeyPath: m.privateKeyPath ? String(m.privateKeyPath) : '',
    }))
  } catch { return [] }
}

function machineSecret(machineId) {
  try {
    const parsed = JSON.parse(readFileSync(machinesFile(), 'utf8'))
    const row = (parsed.list || []).find((m) => m && m.id === machineId)
    return row ? String(row.password || '') : ''
  } catch { return '' }
}

// ── tunnel processes ─────────────────────────────────────────────────────────

/** One live `ssh -L` child plus what the UI needs to describe it. */
class Tunnel {
  constructor(def) {
    this.def = def
    this.proc = null
    this.state = 'stopped' // stopped | starting | active | error
    this.error = ''
    this.startedAt = 0
    this.log = ''
  }

  get active() { return this.state === 'active' || this.state === 'starting' }

  appendLog(chunk) {
    this.log = (this.log + chunk).slice(-4000)
  }

  stop() {
    const proc = this.proc
    this.proc = null
    this.state = 'stopped'
    this.error = ''
    if (!proc) return
    try { proc.kill('SIGTERM') } catch { /* already gone */ }
    try { setTimeout(() => { try { proc.kill('SIGKILL') } catch { /* gone */ } }, 2000).unref?.() } catch { /* ignore */ }
  }
}

function probeLocal(portNumber, hostName, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = createConnection({ port: portNumber, host: hostName })
    const done = (ok) => {
      socket.removeAllListeners()
      try { socket.destroy() } catch { /* closed */ }
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

/** Can this process actually bind `hostName:portNumber` right now? */
function isPortBindable(portNumber, hostName) {
  return new Promise((resolve) => {
    let settled = false
    const done = (ok) => {
      if (settled) return
      settled = true
      try { server.removeAllListeners() } catch { /* ignore */ }
      try { server.close() } catch { /* ignore */ }
      resolve(ok)
    }
    const server = createServer()
    server.unref()
    server.once('error', () => done(false))
    server.once('listening', () => done(true))
    try { server.listen({ port: portNumber, host: hostName, exclusive: true }) } catch { done(false) }
  })
}

function buildSshArgs(def, machine, { exec = false } = {}) {
  // `-N` (no remote command) is only for tunnels; the probe needs a command.
  const args = exec ? [] : ['-N']
  args.push(
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'ConnectTimeout=15',
    '-o', 'NumberOfPasswordPrompts=1',
    '-o', 'StrictHostKeyChecking=accept-new',
  )
  const known = knownHostsFile()
  if (existsSync(known)) args.push('-o', `UserKnownHostsFile=${known}`)

  let password = ''
  if (machine) {
    if (machine.privateKeyPath) args.push('-i', machine.privateKeyPath, '-o', 'IdentitiesOnly=yes')
    password = machineSecret(machine.id)
    if (machine.useSshConfig) {
      // The alias already carries HostName/User/Port/IdentityFile from ~/.ssh/config.
      args.push(machine.host)
    } else {
      if (machine.port && machine.port !== 22) args.push('-p', String(machine.port))
      if (machine.username) args.push('-l', machine.username)
      args.push(machine.host)
    }
  } else {
    if (def.sshPort && def.sshPort !== 22) args.push('-p', String(def.sshPort))
    if (def.username) args.push('-l', def.username)
    args.push(def.target)
  }
  if (!password) args.push('-o', 'BatchMode=yes')
  return { args, password }
}

const SSHPASS_PATHS = ['/usr/bin/sshpass', '/usr/local/bin/sshpass', '/opt/homebrew/bin/sshpass']

function sshpassAvailable() {
  return SSHPASS_PATHS.some((p) => existsSync(p))
}

/**
 * `sshpass -e ssh …` reads the password from $SSHPASS. The password never
 * appears on a command line, so it cannot leak through `ps`.
 */
function sshLauncher(password) {
  const env = { ...process.env }
  delete env.SSH_ASKPASS
  delete env.DISPLAY
  if (!password) return { binary: 'ssh', env }
  if (!sshpassAvailable()) return { binary: null, env }
  env.SSHPASS = password
  return { binary: 'sshpass', env }
}

function forwardArg(def) {
  return `${def.listenHost}:${def.listenPort}:${def.targetHost}:${def.targetPort}`
}

class Manager {
  constructor() {
    this.defs = loadState()
    this.tunnels = new Map(this.defs.map((def) => [def.id, new Tunnel(def)]))
  }

  persist() {
    saveState(this.defs.map((def) => this.tunnels.get(def.id)?.def || def))
  }

  machineFor(def) {
    if (!def.machineId) return null
    const machine = loadMachines().find((m) => m.id === def.machineId)
    if (!machine) throw new ApiError(404, '机器不存在（dsh-remote 机器列表已变更）')
    return machine
  }

  describe(def) {
    const tunnel = this.tunnels.get(def.id)
    const machine = loadMachines().find((m) => m.id === def.machineId) || null
    return {
      ...def,
      machineName: machine ? machine.name : (def.target || ''),
      sshTarget: machine
        ? (machine.useSshConfig ? machine.host : `${machine.username ? machine.username + '@' : ''}${machine.host}`)
        : def.target,
      state: tunnel ? tunnel.state : 'stopped',
      active: tunnel ? tunnel.active : false,
      error: tunnel ? tunnel.error : '',
      pid: tunnel && tunnel.proc ? tunnel.proc.pid : 0,
      startedAt: tunnel ? tunnel.startedAt : 0,
      log: tunnel ? tunnel.log : '',
      remoteAccess: def.listenHost === REMOTE_ACCESS,
    }
  }

  list() {
    return this.defs.map((def) => this.describe(def))
  }

  find(id) {
    const def = this.defs.find((row) => row.id === id)
    if (!def) throw new ApiError(404, '转发不存在')
    return def
  }

  /** Two forwards may not claim the same local port. */
  assertPortFree(portNumber, exceptId) {
    const clash = this.defs.find((row) => row.listenPort === portNumber && row.id !== exceptId)
    if (clash) throw new ApiError(409, `本机端口 ${portNumber} 已被另一条转发占用`)
  }

  /**
   * First local port at or above `desired` that no other forward claims and
   * that this process can actually bind. Scans upward one port at a time.
   */
  async suggestPort(desired, listenHostValue, exceptId) {
    const hostName = listenHostValue === LOCALHOST ? LOCALHOST : REMOTE_ACCESS
    const start = Math.min(65535, Math.max(1, Number(desired) || 1))
    for (let candidate = start; candidate <= 65535; candidate += 1) {
      if (this.defs.some((row) => row.listenPort === candidate && row.id !== exceptId)) continue
      if (await isPortBindable(candidate, hostName)) return candidate
    }
    throw new ApiError(409, `从 ${start} 到 65535 没有找到可用的本机端口`)
  }

  define(input) {
    const def = normalize({ ...input, id: `pf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` })
    this.assertPortFree(def.listenPort)
    this.defs.push(def)
    this.tunnels.set(def.id, new Tunnel(def))
    this.persist()
    return def
  }

  update(id, patch) {
    const def = this.find(id)
    const tunnel = this.tunnels.get(id)
    const wasActive = tunnel && tunnel.active
    const next = normalize({ ...def, ...patch, id })
    this.assertPortFree(next.listenPort, id)
    const bindChanged = next.listenPort !== def.listenPort || next.listenHost !== def.listenHost
      || next.targetHost !== def.targetHost || next.targetPort !== def.targetPort
      || next.machineId !== def.machineId || next.target !== def.target
    if (wasActive && bindChanged) {
      // Refusing here keeps the user from silently losing a live tunnel.
      throw new ApiError(409, '转发正在运行，请先停止再修改监听端口或目标')
    }
    this.defs = this.defs.map((row) => (row.id === id ? next : row))
    if (tunnel) tunnel.def = next
    this.persist()
    return next
  }

  remove(id) {
    this.find(id)
    const tunnel = this.tunnels.get(id)
    if (tunnel) tunnel.stop()
    this.tunnels.delete(id)
    this.defs = this.defs.filter((row) => row.id !== id)
    this.persist()
  }

  async start(id) {
    const def = this.find(id)
    const tunnel = this.tunnels.get(id) || new Tunnel(def)
    this.tunnels.set(id, tunnel)
    if (tunnel.active) return tunnel
    const machine = this.machineFor(def)
    const { args, password } = buildSshArgs(def, machine)
    const sshArgs = [...args.slice(0, args.length - 1), '-L', forwardArg(def), args[args.length - 1]]

    const { binary, env } = sshLauncher(password)
    if (binary === null) {
      tunnel.state = 'error'
      tunnel.error = '该机器需要密码登录，但本机没有 sshpass；请改用密钥或 SSH agent'
      throw new ApiError(400, tunnel.error)
    }
    // sshpass takes its own options, then the command to run.
    const argv = binary === 'sshpass' ? ['-e', 'ssh', ...sshArgs] : sshArgs

    tunnel.state = 'starting'
    tunnel.error = ''
    tunnel.log = ''
    tunnel.startedAt = Date.now()
    let proc
    try {
      proc = spawn(binary, argv, { env, stdio: ['ignore', 'ignore', 'pipe'] })
    } catch (err) {
      tunnel.state = 'error'
      tunnel.error = `无法启动 ssh：${(err && err.message) || err}`
      throw new ApiError(500, tunnel.error)
    }
    tunnel.proc = proc
    proc.stderr.on('data', (chunk) => tunnel.appendLog(String(chunk)))
    proc.on('error', (err) => {
      tunnel.state = 'error'
      tunnel.error = `ssh 进程错误：${(err && err.message) || err}`
      tunnel.proc = null
    })
    proc.on('close', (code) => {
      if (tunnel.proc !== proc) return // stopped on purpose
      tunnel.proc = null
      tunnel.state = 'error'
      tunnel.error = tunnel.log.trim().split('\n').filter(Boolean).slice(-1)[0] || `ssh 退出（code ${code}）`
    })

    // The local listener is up as soon as a TCP connect to it succeeds.
    const deadline = Date.now() + 20000
    let up = false
    while (Date.now() < deadline) {
      if (!tunnel.proc) break
      if (await probeLocal(def.listenPort, def.listenHost === REMOTE_ACCESS ? '127.0.0.1' : def.listenHost)) { up = true; break }
      await new Promise((r) => setTimeout(r, 250))
    }
    if (up && tunnel.proc) {
      tunnel.state = 'active'
      return tunnel
    }
    const reason = tunnel.error
      || tunnel.log.trim().split('\n').filter(Boolean).slice(-1)[0]
      || '端口未开始监听（ssh 未在 20 秒内就绪）'
    tunnel.stop()
    tunnel.state = 'error'
    tunnel.error = reason
    throw new ApiError(502, reason)
  }

  stop(id) {
    this.find(id)
    const tunnel = this.tunnels.get(id)
    if (tunnel) tunnel.stop()
  }

  stopAll() {
    for (const tunnel of this.tunnels.values()) tunnel.stop()
  }

  /** Ask the remote what it is listening on, so a forward can be added in one click. */
  async probe(input) {
    const machineId = String(input.machineId || '')
    const machine = machineId ? loadMachines().find((m) => m.id === machineId) : null
    if (machineId && !machine) throw new ApiError(404, '机器不存在')
    const pseudo = normalize({
      id: 'probe',
      machineId,
      target: String(input.target || ''),
      sshPort: input.sshPort,
      username: input.username,
      listenPort: 1,
      targetPort: 1,
    })
    const { args, password } = buildSshArgs(pseudo, machine, { exec: true })
    const command = 'ss -ltnpH 2>/dev/null || netstat -ltnp 2>/dev/null'
    const sshArgs = [...args.slice(0, args.length - 1), args[args.length - 1], command]
    const { binary, env } = sshLauncher(password)
    if (binary === null) throw new ApiError(400, '该机器需要密码登录，但本机没有 sshpass')
    const argv = binary === 'sshpass' ? ['-e', 'ssh', ...sshArgs] : sshArgs
    const output = await new Promise((resolve, reject) => {
      const child = spawn(binary, argv, { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      let settled = false
      const finish = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value) } }
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* gone */ }
        finish(reject, new ApiError(504, '探测超时（25 秒）'))
      }, 25000)
      child.stdout.on('data', (c) => { out += String(c) })
      child.stderr.on('data', (c) => { err += String(c) })
      child.on('error', (e) => finish(reject, new ApiError(500, `无法启动 ssh：${(e && e.message) || e}`)))
      child.on('close', (code) => (code === 0
        ? finish(resolve, out)
        : finish(reject, new ApiError(502, err.trim().split('\n').slice(-1)[0] || `ssh 退出（code ${code}）`))))
    })
    const seen = new Map()
    for (const line of output.split('\n')) {
      // ss:       LISTEN 0 4096 0.0.0.0:8080 0.0.0.0:*  users:(("node",pid=1,fd=3))
      // netstat:  tcp 0 0 0.0.0.0:8080 0.0.0.0:* LISTEN 1/node
      const match = /(\S+):(\d{1,5})\s/.exec(line)
      if (!match) continue
      const portNumber = Number(match[2])
      if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) continue
      const address = match[1]
      const proc = /"([^"]+)"/.exec(line) || /\s\d+\/(\S+)/.exec(line)
      const row = seen.get(portNumber) || { port: portNumber, addresses: [], process: '' }
      if (!row.addresses.includes(address)) row.addresses.push(address)
      if (proc && !row.process) row.process = proc[1]
      seen.set(portNumber, row)
    }
    return [...seen.values()].sort((a, b) => a.port - b.port)
  }
}

// ── HTTP plumbing ────────────────────────────────────────────────────────────

async function core(manager, method, body) {
  if (method === 'GET') {
    return {
      status: 200,
      body: {
        forwards: manager.list(),
        machines: loadMachines(),
        sshpass: sshpassAvailable(),
        defaults: { listenHost: REMOTE_ACCESS, targetHost: DEFAULT_TARGET_HOST },
      },
    }
  }
  if (method !== 'POST') return { status: 405, body: { ok: false, error: 'method not allowed' } }
  const action = String(body.action || '')
  try {
    if (action === 'define' || action === 'update') {
      const input = { ...body }
      const raw = String(input.listenPort === undefined || input.listenPort === null ? '' : input.listenPort).trim()
      if (!raw) {
        // No local port given: start from the remote port and walk upward.
        const wanted = String(input.targetPort === undefined || input.targetPort === null ? '' : input.targetPort).trim()
        const desired = wanted ? port(wanted, 'targetPort') : 1
        input.listenPort = await manager.suggestPort(desired, input.listenHost, action === 'update' ? String(body.id || '') : '')
      }
      if (action === 'define') {
        const def = manager.define(input)
        if (def.autoStart) await manager.start(def.id)
      } else {
        manager.update(String(body.id || ''), input)
      }
      return { status: 200, body: { ok: true, forwards: manager.list() } }
    }
    if (action === 'start') {
      await manager.start(String(body.id || ''))
      return { status: 200, body: { ok: true, forwards: manager.list() } }
    }
    if (action === 'stop') {
      manager.stop(String(body.id || ''))
      return { status: 200, body: { ok: true, forwards: manager.list() } }
    }
    if (action === 'remove') {
      manager.remove(String(body.id || ''))
      return { status: 200, body: { ok: true, forwards: manager.list() } }
    }
    if (action === 'freePort') {
      const desired = port(body.desired, 'desired')
      const chosen = await manager.suggestPort(desired, body.listenHost, String(body.id || ''))
      return { status: 200, body: { ok: true, port: chosen, desired, shifted: chosen !== desired } }
    }
    if (action === 'probe') {
      const ports = await manager.probe(body)
      return { status: 200, body: { ok: true, ports } }
    }
    return { status: 400, body: { ok: false, error: `未知操作：${action}` } }
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500
    return { status, body: { ok: false, error: (err && err.message) || String(err), forwards: manager.list() } }
  }
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) { reject(new ApiError(413, 'request body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Fail closed for browser-shaped requests we did not originate. */
function rejected(req, connection) {
  if (connection && typeof connection.requestRejection === 'function') {
    const verdict = connection.requestRejection(req)
    if (verdict !== undefined) return verdict
  }
  const headers = req && req.headers
  if (!headers || typeof headers !== 'object') return undefined
  const header = (name) => {
    const value = headers[name]
    return typeof value === 'string' ? value : Array.isArray(value) ? value[0] : undefined
  }
  if (header('sec-fetch-site') === 'cross-site') return 403
  const origin = header('origin')
  const hostHeader = header('host')
  if (origin !== undefined && hostHeader !== undefined) {
    try { if (new URL(origin).host !== hostHeader) return 403 } catch { return 403 }
  }
  if (hostHeader !== undefined) {
    const hostname = hostHeader.replace(/:\d+$/, '').toLowerCase()
    const loopback = hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname)
    if (!loopback) return 403
  }
  return undefined
}

export function apply(ctx) {
  const manager = new Manager()

  ctx.effect(() => {
    // Restore the forwards the user marked as auto-start.
    for (const def of manager.defs) {
      if (!def.autoStart) continue
      manager.start(def.id).catch((err) => {
        try { console.warn(`[${NS}] 自动启动 ${def.listenPort} 失败：${(err && err.message) || err}`) } catch { /* ignore */ }
      })
    }
    return () => manager.stopAll()
  }, `${NS}.lifetime`)

  ctx.inject(['webServer'], (inner) => {
    const web = inner.get('webServer')
    const dispose = web.register({
      kind: 'exact',
      path: ROUTE,
      handler: async (req, res) => {
        const verdict = rejected(req, ctx.get('connection'))
        if (verdict !== undefined) {
          res.writeHead(verdict, { 'content-type': 'text/plain; charset=utf-8' })
          res.end(verdict === 401 ? 'unauthorized' : 'forbidden')
          return
        }
        let body = {}
        if (req.method === 'POST') {
          try { body = JSON.parse((await readBody(req)) || '{}') } catch { body = {} }
        }
        const result = await core(manager, req.method, body)
        res.statusCode = result.status
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify(result.body))
      },
    })
    inner.effect(() => () => dispose(), `${NS}.web-route`)
  })

  ctx.inject(['connection'], (inner) => {
    const connection = inner.get('connection')
    if (typeof connection.fetch?.register !== 'function') return
    const dispose = connection.fetch.register({
      path: '/api' + ROUTE,
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      async fetch(request) {
        let body = {}
        if (request.method === 'POST') {
          try { body = JSON.parse((await request.text()) || '{}') } catch { body = {} }
        }
        const result = await core(manager, request.method, body)
        return Response.json(result.body, { status: result.status })
      },
    })
    inner.effect(() => () => { void dispose() }, `${NS}.fetch-route`)
  })
}
