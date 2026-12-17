/* eslint-env node */
'use strict'

const { spawn } = require('node:child_process')
const { createWriteStream, existsSync } = require('node:fs')
const { access, appendFile, chmod, mkdir, readFile, rename, writeFile } = require('node:fs/promises')
const { randomBytes } = require('node:crypto')
const net = require('node:net')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const CONFIG_VERSION = 1
const DEFAULT_PORT = 5181
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function parseDependency(raw, protocols) {
  let url
  try { url = new URL(raw) } catch { throw new LocalServerError('invalid-dependency-url') }
  if (!protocols.includes(url.protocol) || !url.hostname) throw new LocalServerError('invalid-dependency-url')
  return { url, port: Number(url.port || (url.protocol.startsWith('redis') ? 6379 : 5432)) }
}

function parseLocalDependency(raw, protocols) {
  const dependency = parseDependency(raw, protocols)
  if (!LOOPBACK_HOSTS.has(dependency.url.hostname)) throw new LocalServerError('dependency-must-be-local')
  return dependency
}

class LocalServerError extends Error {
  constructor(code) {
    super(code)
    this.name = 'LocalServerError'
    this.code = code
  }
}

class LocalServerManager {
  constructor(options = {}) {
    this.userDataPath = path.resolve(options.userDataPath || process.cwd())
    this.appPath = options.appPath || process.cwd()
    this.execPath = options.execPath || process.execPath
    this.isPackaged = options.isPackaged === true
    this.env = options.env || process.env
    this.platform = options.platform || process.platform
    this.spawnProcess = options.spawnProcess || spawn
    this.checkHealth = options.checkHealth || ((origin) => this._checkHealth(origin))
    this.portInUse = options.portInUse || ((port) => this._portInUse(port))
    this.probeDependency = options.probeDependency || ((dependency) => this._probeDependency(dependency))
    this.ensureLocalServices = options.ensureLocalServices || ((config) => this._ensureLocalServices(config))
    this.waitForServices = options.waitForServices || ((config, dependencies) => this._waitForDependencies(config, dependencies))
    this.createDatabase = options.createDatabase || ((databaseUrl) => this._ensureDatabaseExists(databaseUrl))
    this.runMigrations = options.runMigrations || ((config) => this._runMigrations(config))
    this.launchServer = options.launchServer || ((config) => this._launchServer(config))
    this.serverRuntimeAvailable = options.serverRuntimeAvailable || (() => this._serverRuntimeAvailable())
    this.wait = options.wait || delay
    this.log = options.log || (() => {})
    this.child = null
    this.starting = null
    this.stopping = false
    this.state = { mode: 'stopped' }
  }

  get configPath() { return path.join(this.userDataPath, 'local-server.json') }
  get logPath() { return path.join(this.userDataPath, 'local-server.log') }

  get bundledRoot() {
    return this.appPath.endsWith('.asar')
      ? this.appPath.replace(/\.asar$/, '.asar.unpacked')
      : this.appPath
  }

  get serverEntry() {
    return path.join(this.bundledRoot, 'server-dist', 'server', 'src', 'index.js')
  }

  get migrationEntry() {
    return path.join(this.bundledRoot, 'server-dist', 'server', 'src', 'migrate-bin.js')
  }

  async defaults(username = this.env.USER || this.env.USERNAME || 'postgres') {
    const saved = await this.readConfig()
    return {
      databaseUrl: saved?.databaseUrl ?? `postgres://${encodeURIComponent(username)}@localhost:5432/cumora`,
      redisUrl: saved?.redisUrl ?? 'redis://localhost:6379',
      adminEmail: saved?.adminEmail ?? '',
      port: saved?.port ?? DEFAULT_PORT,
      autoStart: saved?.autoStart ?? true,
      installPostgres: saved?.installPostgres ?? saved?.installDependencies ?? (this.platform === 'darwin'),
      installRedis: saved?.installRedis ?? saved?.installDependencies ?? (this.platform === 'darwin'),
    }
  }

  async readConfig() {
    try {
      const config = JSON.parse(await readFile(this.configPath, 'utf8'))
      return config?.version === CONFIG_VERSION ? config : null
    } catch { return null }
  }

  async writeConfig(config) {
    await mkdir(this.userDataPath, { recursive: true, mode: 0o700 })
    const temporary = `${this.configPath}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
    await chmod(temporary, 0o600).catch(() => {})
    await rename(temporary, this.configPath)
    await chmod(this.configPath, 0o600).catch(() => {})
  }

  validate(input, saved = null) {
    const databaseUrl = String(input.databaseUrl ?? saved?.databaseUrl ?? '').trim()
    const redisUrl = String(input.redisUrl ?? saved?.redisUrl ?? '').trim()
    const adminEmail = String(input.adminEmail ?? saved?.adminEmail ?? '').trim().toLowerCase()
    const port = Number(input.port ?? saved?.port ?? DEFAULT_PORT)
    if (!databaseUrl || !redisUrl) throw new LocalServerError('database-settings-required')
    parseDependency(databaseUrl, ['postgres:', 'postgresql:'])
    parseDependency(redisUrl, ['redis:', 'rediss:'])
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new LocalServerError('admin-email-required')
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new LocalServerError('invalid-port')
    return {
      version: CONFIG_VERSION,
      databaseUrl,
      redisUrl,
      adminEmail,
      port,
      autoStart: input.autoStart ?? saved?.autoStart ?? true,
      installPostgres: input.installPostgres ?? saved?.installPostgres ?? input.installDependencies ?? saved?.installDependencies ?? (this.platform === 'darwin'),
      installRedis: input.installRedis ?? saved?.installRedis ?? input.installDependencies ?? saved?.installDependencies ?? (this.platform === 'darwin'),
      runtimeSecret: saved?.runtimeSecret || randomBytes(48).toString('base64url'),
      createdAt: saved?.createdAt || new Date().toISOString(),
    }
  }

  async status(originHint = '') {
    const config = await this.readConfig()
    let origin = config ? this.origin(config.port) : ''
    if (!origin && typeof originHint === 'string') {
      try {
        const parsed = new URL(originHint)
        if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && LOOPBACK_HOSTS.has(parsed.hostname)) origin = parsed.origin
      } catch { /* ignore an invalid renderer hint */ }
    }
    if (origin && this.state.mode === 'running') {
      const healthy = await this.checkHealth(origin)
      if (!healthy) this.state = { mode: 'failed', code: 'server-not-ready', origin }
    } else if (origin && !this.child && await this.checkHealth(origin)) {
      this.state = { mode: 'running', managed: false, origin }
    }
    return {
      ...this.state,
      origin: config ? this.origin(config.port) : (origin || this.state.origin),
      autoStart: config?.autoStart ?? false,
      configured: Boolean(config),
    }
  }

  async start(input = {}) {
    if (this.starting) return this.starting
    this.starting = this._start(input).finally(() => { this.starting = null })
    return this.starting
  }

  async _start(input) {
    let config
    let saved
    let port
    try {
      saved = await this.readConfig()
      port = Number(input.port ?? saved?.port ?? DEFAULT_PORT)
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new LocalServerError('invalid-port')
    } catch (error) {
      return this._failed(error)
    }

    const origin = this.origin(port)
    if (this.child) {
      if (this.state.mode === 'running' && await this.checkHealth(origin)) {
        return { ok: true, origin, managed: true, autoStart: saved?.autoStart ?? true }
      }
      await this._stopChild(this.child)
      this.state = { mode: 'stopped' }
    }
    if (await this.checkHealth(origin)) {
      this.state = { mode: 'running', managed: false, origin }
      return { ok: true, origin, managed: false, autoStart: false }
    }
    try {
      config = this.validate(input, saved)
      await mkdir(this.userDataPath, { recursive: true, mode: 0o700 })
      await mkdir(path.join(this.userDataPath, 'server', 'uploads'), { recursive: true, mode: 0o700 })
    } catch (error) {
      return this._failed(error)
    }
    if (!this.isPackaged && !input.allowDevelopmentSpawn) {
      this.state = { mode: 'stopped' }
      return { ok: false, code: 'local-server-process-unavailable', origin }
    }

    try {
      if (!await this.serverRuntimeAvailable()) throw new LocalServerError('server-runtime-not-packaged')
      if (await this.portInUse(config.port)) throw new LocalServerError('port-in-use')
      await this.ensureDependencies(config)
      await this.writeConfig(config)
      this.state = { mode: 'starting' }
      await this.runMigrations(config)
      const child = await this.launchServer(config)
      this.child = child
      this.stopping = false
      child.once('exit', (code, signal) => {
        if (!this.stopping) {
          this.state = { mode: 'failed', code: code === 0 ? 'server-exited' : 'server-process-failed', signal }
        }
        if (this.child === child) this.child = null
      })
      const ready = await this._waitForReady(origin, child)
      if (!ready) {
        await this._stopChild(child)
        throw new LocalServerError('server-start-timeout')
      }
      this.state = { mode: 'running', managed: true }
      return { ok: true, origin, managed: true, autoStart: config.autoStart }
    } catch (error) {
      if (this.child) await this._stopChild(this.child)
      this.state = { mode: 'failed', code: error.code || 'server-start-failed' }
      return { ok: false, code: this.state.code, origin }
    }
  }

  async startSaved(force = false) {
    const config = await this.readConfig()
    if (!config) return { ok: false, code: 'server-not-configured' }
    if (!force && config.autoStart !== true) return { ok: false, code: 'auto-start-disabled' }
    return this.start(config)
  }

  async stop() {
    const child = this.child
    if (!child) {
      this.state = { mode: 'stopped' }
      return { ok: true }
    }
    await this._stopChild(child)
    this.state = { mode: 'stopped' }
    return { ok: true }
  }

  async restart() {
    const config = await this.readConfig()
    if (!config) return { ok: false, code: 'server-not-configured' }
    await this.stop()
    return this.start(config)
  }

  async setAutoStart(enabled) {
    if (typeof enabled !== 'boolean') return { ok: false, code: 'invalid-server-config' }
    const config = await this.readConfig()
    if (!config) return { ok: false, code: 'server-not-configured' }
    config.autoStart = enabled
    await this.writeConfig(config)
    return { ok: true, autoStart: enabled }
  }

  origin(port) { return `http://127.0.0.1:${port}` }

  async _waitForReady(origin, child) {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) return false
      if (await this.checkHealth(origin)) return true
      await this.wait(250)
    }
    return false
  }

  async _stopChild(child) {
    this.stopping = true
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      this.wait(12_000),
    ])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), this.wait(2_000)])
    if (this.child === child) this.child = null
  }

  async _serverRuntimeAvailable() {
    return await access(this.migrationEntry).then(() => true, () => false)
      && await access(this.serverEntry).then(() => true, () => false)
  }

  async _checkHealth(origin) {
    try {
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(900) })
      return response.ok
    } catch { return false }
  }

  async _portInUse(port) {
    return new Promise((resolve) => {
      const socket = net.createConnection({ host: '127.0.0.1', port })
      const finish = (value) => { socket.destroy(); resolve(value) }
      socket.setTimeout(500, () => finish(false))
      socket.once('connect', () => finish(true))
      socket.once('error', () => finish(false))
    })
  }

  async probeDependencies(input = {}) {
    const saved = await this.readConfig()
    const databaseUrl = String(input.databaseUrl ?? saved?.databaseUrl ?? '').trim()
    const redisUrl = String(input.redisUrl ?? saved?.redisUrl ?? '').trim()
    const probe = async (url, protocols) => {
      try {
        await this.probeDependency(parseDependency(url, protocols))
        return { ok: true, status: 'ready' }
      } catch (error) {
        return this._dependencyState(error)
      }
    }
    return {
      postgres: await probe(databaseUrl, ['postgres:', 'postgresql:']),
      redis: await probe(redisUrl, ['redis:', 'rediss:']),
    }
  }

  _dependencyState(error) {
    const code = error?.code || 'dependency-unreachable'
    if (code === 'database-not-found') return { ok: false, status: 'database-missing', code }
    if (code === 'database-auth-failed' || code === 'dependency-auth-failed') return { ok: false, status: 'auth-failed', code }
    if (code === 'dependency-must-be-local') return { ok: false, status: 'not-local', code }
    if (code === 'invalid-dependency-url') return { ok: false, status: 'invalid', code }
    return { ok: false, status: code === 'dependency-unreachable' ? 'unreachable' : 'error', code }
  }

  /** Detect one local dependency and, when absent, initialize the missing database
   *  or install the missing local service only when explicitly enabled. */
  async ensureDependency(kind, input = {}) {
    if (kind !== 'postgres' && kind !== 'redis') throw new LocalServerError('invalid-server-config')
    const saved = await this.readConfig()
    const databaseUrl = String(input.databaseUrl ?? saved?.databaseUrl ?? '').trim()
    const redisUrl = String(input.redisUrl ?? saved?.redisUrl ?? '').trim()
    const install = kind === 'postgres'
      ? (input.installPostgres ?? input.installDependencies ?? saved?.installPostgres ?? saved?.installDependencies ?? false)
      : (input.installRedis ?? input.installDependencies ?? saved?.installRedis ?? saved?.installDependencies ?? false)
    try {
      if (kind === 'postgres') {
        const dependency = parseDependency(databaseUrl, ['postgres:', 'postgresql:'])
        try {
          await this.probeDependency(dependency)
          return { ok: true, status: 'ready' }
        } catch (error) {
          if (error.code === 'database-not-found') {
            await this.createDatabase(databaseUrl)
            await this.probeDependency(dependency)
            return { ok: true, status: 'created' }
          }
          if (error.code !== 'dependency-unreachable' || !install) return this._dependencyState(error)
          await this.ensureLocalServices({
            ...(saved || {}), databaseUrl, redisUrl,
            _installPostgres: true, _installRedis: false,
          })
          try {
            await this.probeDependency(dependency)
          } catch (afterInstallError) {
            if (afterInstallError.code !== 'database-not-found') return this._dependencyState(afterInstallError)
            await this.createDatabase(databaseUrl)
            await this.probeDependency(dependency)
          }
          return { ok: true, status: 'installed' }
        }
      }
      const dependency = parseDependency(redisUrl, ['redis:', 'rediss:'])
      try {
        await this.probeDependency(dependency)
        return { ok: true, status: 'ready' }
      } catch (error) {
        if (error.code !== 'dependency-unreachable' || !install) return this._dependencyState(error)
        await this.ensureLocalServices({
          ...(saved || {}), databaseUrl, redisUrl,
          _installPostgres: false, _installRedis: true,
        })
        await this.probeDependency(dependency)
        return { ok: true, status: 'installed' }
      }
    } catch (error) {
      return this._dependencyState(error)
    }
  }

  async ensureDependencies(config) {
    const postgres = parseDependency(config.databaseUrl, ['postgres:', 'postgresql:'])
    const redis = parseDependency(config.redisUrl, ['redis:', 'rediss:'])
    const installPostgres = config.installPostgres ?? config.installDependencies ?? false
    const installRedis = config.installRedis ?? config.installDependencies ?? false
    try {
      await this.probeDependency(postgres)
    } catch (error) {
      if (error.code === 'database-not-found') {
        await this.createDatabase(config.databaseUrl)
        await this.probeDependency(postgres)
      } else if (error.code === 'dependency-unreachable' && installPostgres) {
        await this.ensureLocalServices({ ...config, _installPostgres: true, _installRedis: false })
        try {
          await this.probeDependency(postgres)
        } catch (afterInstallError) {
          if (afterInstallError.code !== 'database-not-found') throw afterInstallError
          await this.createDatabase(config.databaseUrl)
          await this.probeDependency(postgres)
        }
      } else {
        throw error
      }
    }
    try {
      await this.probeDependency(redis)
    } catch (error) {
      if (error.code !== 'dependency-unreachable' || !installRedis) throw error
      await this.ensureLocalServices({ ...config, _installPostgres: false, _installRedis: true })
      await this.probeDependency(redis)
    }
  }

  async _probeDependency(dependency) {
    if (dependency.url.protocol === 'postgres:' || dependency.url.protocol === 'postgresql:') {
      const { Client } = require('pg')
      const client = new Client({ connectionString: dependency.url.toString(), connectionTimeoutMillis: 2_000 })
      try {
        await client.connect()
        await client.query('SELECT 1')
      } catch (error) {
        if (error.code === '3D000') throw new LocalServerError('database-not-found')
        if (error.code === '28P01' || error.code === '28000') throw new LocalServerError('database-auth-failed')
        throw new LocalServerError('dependency-unreachable')
      } finally {
        await client.end().catch(() => {})
      }
      return
    }
    const Redis = require('ioredis')
    const client = new Redis(dependency.url.toString(), {
      lazyConnect: true, connectTimeout: 2_000, maxRetriesPerRequest: 1,
      enableOfflineQueue: false, enableReadyCheck: true,
    })
    try {
      await client.connect()
      await client.ping()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/NOAUTH|WRONGPASS/i.test(message)) throw new LocalServerError('dependency-auth-failed')
      throw new LocalServerError('dependency-unreachable')
    } finally {
      client.disconnect()
    }
  }

  async _ensureLocalServices(config) {
    if (this.platform !== 'darwin') throw new LocalServerError('dependency-install-unsupported')
    const installPostgres = config._installPostgres ?? config.installPostgres ?? config.installDependencies ?? false
    const installRedis = config._installRedis ?? config.installRedis ?? config.installDependencies ?? false
    const services = [
      ...(installPostgres ? [{ formula: 'postgresql@16', dependency: parseLocalDependency(config.databaseUrl, ['postgres:', 'postgresql:']) }] : []),
      ...(installRedis ? [{ formula: 'redis', dependency: parseLocalDependency(config.redisUrl, ['redis:', 'rediss:']) }] : []),
    ]
    if (services.length === 0) throw new LocalServerError('invalid-server-config')
    const brew = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'].find((candidate) => existsSync(candidate)) || 'brew'
    const available = await this._runCommand(brew, ['--version'], 10_000).catch(() => null)
    if (!available || available.code !== 0) throw new LocalServerError('homebrew-not-found')
    for (const { formula } of services) {
      const installed = await this._runCommand(brew, ['list', '--versions', formula], 10_000).catch(() => null)
      if (!installed || installed.code !== 0) {
        const install = await this._runCommand(brew, ['install', formula], 600_000)
        if (install.code !== 0) throw new LocalServerError('dependency-install-failed')
      }
      const started = await this._runCommand(brew, ['services', 'start', formula], 60_000)
      if (started.code !== 0 && !/already started/i.test(`${started.stdout}\n${started.stderr}`)) {
        throw new LocalServerError('dependency-start-failed')
      }
    }
    await this.waitForServices(config, services.map((service) => service.dependency))
    if (installPostgres) await this.createDatabase(config.databaseUrl)
  }

  async _waitForDependencies(config, dependencies) {
    const toWait = dependencies || [
      parseLocalDependency(config.databaseUrl, ['postgres:', 'postgresql:']),
      parseLocalDependency(config.redisUrl, ['redis:', 'rediss:']),
    ]
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      const ready = await Promise.all(toWait.map((dependency) => this._probeTcp(dependency)))
      if (ready.every(Boolean)) return
      await this.wait(500)
    }
    throw new LocalServerError('dependency-start-timeout')
  }

  _probeTcp(dependency) {
    return new Promise((resolve) => {
      const socket = net.createConnection({ host: dependency.url.hostname.replace(/^\[|\]$/g, ''), port: dependency.port })
      const finish = (ready) => { socket.destroy(); resolve(ready) }
      socket.setTimeout(500, () => finish(false))
      socket.once('connect', () => finish(true))
      socket.once('error', () => finish(false))
    })
  }

  async _ensureDatabaseExists(databaseUrl) {
    const target = new URL(databaseUrl)
    const databaseName = decodeURIComponent(target.pathname.replace(/^\/+/, ''))
    if (!databaseName) throw new LocalServerError('database-name-required')
    target.pathname = '/postgres'
    const { Client } = require('pg')
    const client = new Client({ connectionString: target.toString(), connectionTimeoutMillis: 3_000 })
    try {
      await client.connect()
      const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName])
      if (!found.rowCount) {
        const identifier = `"${databaseName.replace(/"/g, '""')}"`
        await client.query(`CREATE DATABASE ${identifier}`)
      }
    } catch (error) {
      if (error.code !== '42P04') throw new LocalServerError('database-create-failed')
    } finally {
      await client.end().catch(() => {})
    }
  }

  _runCommand(command, args, timeoutMs) {
    return new Promise((resolve) => {
      const commandEnv = path.basename(command) === 'brew' ? { ...this.env, HOMEBREW_NO_AUTO_UPDATE: '1' } : this.env
      const child = this.spawnProcess(command, args, { env: commandEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => { child.kill('SIGTERM'); resolve({ code: 124, stdout, stderr }) }, timeoutMs)
      child.stdout?.on('data', (chunk) => { stdout = (stdout + String(chunk)).slice(-4_000) })
      child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-4_000) })
      child.once('error', () => { clearTimeout(timer); resolve({ code: 127, stdout, stderr }) })
      child.once('exit', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }) })
    })
  }

  _environment(config) {
    return {
      ...this.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(config.port),
      DATABASE_URL: config.databaseUrl,
      REDIS_URL: config.redisUrl,
      AGENT_RUNTIME_SECRET: config.runtimeSecret,
      CUMORA_ADMIN_EMAILS: config.adminEmail,
      CUMORA_SELF_HOSTED: '1',
      CUMORA_SERVER_NAME: config.serverName || 'Cumora Server',
      CUMORA_DISABLE_DAEMON_VERSION_CHECK: '1',
      CUMORA_CORS_ORIGINS: 'app://cumora,http://localhost:5180,http://127.0.0.1:5180,http://localhost:5173,http://127.0.0.1:5173',
      CUMORA_UPLOAD_DIR: path.join(this.userDataPath, 'server', 'uploads'),
      AGENT_RUNTIME_SERVER_URL: `${this.origin(config.port)}/runtime`,
      ELECTRON_RUN_AS_NODE: '1',
    }
  }

  async _runMigrations(config) {
    await this._runScript(this.migrationEntry, this._environment(config), 300_000)
  }

  async _launchServer(config) {
    const log = createWriteStream(this.logPath, { flags: 'a', mode: 0o600 })
    const child = this.spawnProcess(this.execPath, [this.serverEntry], {
      cwd: this.userDataPath,
      env: this._environment(config),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    child.stdout?.pipe(log, { end: false })
    child.stderr?.pipe(log, { end: false })
    child.once('exit', () => log.end())
    return child
  }

  _runScript(script, env, timeoutMs) {
    return new Promise((resolve, reject) => {
      const child = this.spawnProcess(this.execPath, [script], {
        cwd: this.userDataPath,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGTERM')
        reject(new LocalServerError('migration-timeout'))
      }, timeoutMs)
      child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8_000) })
      child.once('error', () => {
        clearTimeout(timer)
        reject(new LocalServerError('server-runtime-not-packaged'))
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else {
          const message = `[${new Date().toISOString()}] migration failed: ${stderr || `exit ${code}`}\n`
          void appendFile(this.logPath, message, { mode: 0o600 }).catch(() => {})
          this.log(`[local-server] migration failed with exit ${code}`)
          reject(new LocalServerError('migration-failed'))
        }
      })
    })
  }

  _failed(error) {
    const code = error?.code || 'invalid-server-config'
    this.state = { mode: 'failed', code }
    return { ok: false, code }
  }
}

module.exports = { LocalServerError, LocalServerManager, parseLocalDependency }
