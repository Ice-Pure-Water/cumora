/* eslint-env node */
'use strict'

const { spawn } = require('node:child_process')
const { createWriteStream } = require('node:fs')
const { PassThrough } = require('node:stream')
const { chmod, mkdir, readFile, rename, writeFile } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const RUNNABLE_ENGINES = new Set([
  'claude', 'codex', 'grok', 'cursor', 'opencode', 'pi', 'gemini', 'qwen', 'antigravity', 'zcode', 'maka', 'omp',
])
const SETTINGS_VERSION = 1

function normalizeServerOrigin(input) {
  let url
  try { url = new URL(String(input).trim()) } catch { throw new ComputerManagerError('invalid-server-origin') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new ComputerManagerError('invalid-server-origin')
  }
  return url.origin
}

class ComputerManagerError extends Error {
  constructor(code) { super(code); this.name = 'ComputerManagerError'; this.code = code }
}

class ComputerManager {
  constructor(options = {}) {
    this.userDataPath = path.resolve(options.userDataPath || process.cwd())
    this.appPath = options.appPath || process.cwd()
    this.execPath = options.execPath || process.execPath
    this.homePath = options.homePath || os.homedir()
    this.spawnProcess = options.spawnProcess || spawn
    this.env = options.env || process.env
    this.wait = options.wait || delay
    this.log = options.log || (() => {})
    this.checkCliAvailable = options.checkCliAvailable || (() => this._assertCliAvailable())
    this.child = null
    this.starting = null
    this.stopping = false
    this.currentServerUrl = null
    this.state = { mode: 'unpaired' }
  }

  get settingsPath() { return path.join(this.userDataPath, 'computer-manager.json') }
  get logPath() { return path.join(this.userDataPath, 'computer.log') }
  get computerConfigPath() { return path.join(this.homePath, '.cumora', 'computer.json') }

  get bundledRoot() {
    return this.appPath.endsWith('.asar') ? this.appPath.replace(/\.asar$/, '.asar.unpacked') : this.appPath
  }

  get cliPath() { return path.join(this.bundledRoot, 'agent-cli', 'dist', 'cli.js') }

  async readSettings() {
    try {
      const settings = JSON.parse(await readFile(this.settingsPath, 'utf8'))
      return settings?.version === SETTINGS_VERSION ? settings : null
    } catch { return null }
  }

  async readComputerConfig() {
    try {
      const config = JSON.parse(await readFile(this.computerConfigPath, 'utf8'))
      if (typeof config?.serverUrl !== 'string' || typeof config?.computerId !== 'string') return null
      return { serverUrl: normalizeServerOrigin(config.serverUrl), computerId: config.computerId }
    } catch { return null }
  }

  async writeSettings(settings) {
    await mkdir(this.userDataPath, { recursive: true, mode: 0o700 })
    const temporary = `${this.settingsPath}.${process.pid}.tmp`
    await writeFile(temporary, `${JSON.stringify({ version: SETTINGS_VERSION, ...settings }, null, 2)}\n`, { mode: 0o600 })
    await chmod(temporary, 0o600).catch(() => {})
    await rename(temporary, this.settingsPath)
    await chmod(this.settingsPath, 0o600).catch(() => {})
  }

  async status() {
    const settings = await this.readSettings()
    const computer = await this.readComputerConfig()
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      return {
        mode: 'running',
        computerId: computer?.computerId,
        serverUrl: this.currentServerUrl || computer?.serverUrl,
        autoStart: settings?.autoStart ?? false,
        managed: true,
      }
    }
    if (this.state.mode === 'failed') return { ...this.state, computerId: computer?.computerId, serverUrl: computer?.serverUrl, autoStart: settings?.autoStart ?? false }
    return {
      mode: computer ? 'stopped' : 'unpaired',
      computerId: computer?.computerId,
      serverUrl: computer?.serverUrl,
      autoStart: settings?.autoStart ?? false,
      managed: false,
    }
  }

  async doctor() {
    try {
      await this.checkCliAvailable()
      const result = await this._runOneShot(['agent', 'computer', '--check-engines'], 30_000)
      const details = `${result.stdout}\n${result.stderr}`.trim().slice(-8_000)
      if (result.code !== 0) return { ok: false, code: 'no-usable-agent', details }
      let inventory
      try { inventory = JSON.parse(result.stdout.trim()) } catch { return { ok: false, code: 'invalid-engine-inventory', details } }
      const runnable = Array.isArray(inventory?.runnable) ? inventory.runnable.filter((id) => RUNNABLE_ENGINES.has(id)) : []
      if (!runnable.length) return { ok: false, code: 'no-usable-agent', details }
      // Let pairing use the daemon's first engine in the same runnable inventory.
      return { ok: true, engine: runnable[0], details }
    } catch (error) {
      return { ok: false, code: error.code || 'computer-runtime-unavailable', details: '' }
    }
  }

  async connect(input) {
    if (this.starting) return this.starting
    this.starting = this._connect(input).finally(() => { this.starting = null })
    return this.starting
  }

  async _connect(input) {
    let serverUrl
    try {
      serverUrl = normalizeServerOrigin(input?.serverUrl)
      if (typeof input?.pairingCode !== 'string' || !/^[A-Za-z0-9_-]{8,256}$/.test(input.pairingCode)) {
        throw new ComputerManagerError('invalid-pairing-code')
      }
      if (input.engine != null && !RUNNABLE_ENGINES.has(input.engine)) throw new ComputerManagerError('invalid-engine')
      await this.checkCliAvailable()
    } catch (error) {
      return { ok: false, code: error.code || 'invalid-computer-config' }
    }

    if (this.child) await this.stop()
    const args = ['agent', 'computer', '--pair', input.pairingCode, '--server', serverUrl]
    if (input.engine) args.push('--engine', input.engine)
    const result = await this._spawnDaemon(args, serverUrl, 90_000)
    if (!result.ok) return result

    await this.writeSettings({ activeServerUrl: serverUrl, autoStart: true })
    return { ok: true, computerId: result.computerId, serverUrl, autoStart: true }
  }

  async startSaved(force = false) {
    if (this.starting) return this.starting
    this.starting = this._startSaved(force).finally(() => { this.starting = null })
    return this.starting
  }

  async _startSaved(force) {
    const settings = await this.readSettings()
    const computer = await this.readComputerConfig()
    if (!computer) return { ok: false, code: 'computer-not-paired' }
    if (settings?.activeServerUrl && settings.activeServerUrl !== computer.serverUrl) return { ok: false, code: 'computer-paired-to-another-server' }
    if (!force && settings?.autoStart !== true) return { ok: false, code: 'computer-auto-start-disabled' }
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      if (this.currentServerUrl === computer.serverUrl) return { ok: true, computerId: computer.computerId, serverUrl: computer.serverUrl }
      await this.stop()
    }
    try { await this.checkCliAvailable() }
    catch (error) { return { ok: false, code: error.code || 'computer-runtime-unavailable' } }
    const result = await this._spawnDaemon(['agent', 'computer', '--server', computer.serverUrl], computer.serverUrl, 60_000)
    if (!result.ok) return result
    return { ok: true, computerId: computer.computerId, serverUrl: computer.serverUrl, autoStart: settings?.autoStart ?? false }
  }

  async setActiveServer(origin) {
    let serverUrl
    try { serverUrl = normalizeServerOrigin(origin) }
    catch { return { ok: false, code: 'invalid-server-origin' } }
    const settings = await this.readSettings() ?? { autoStart: true }
    await this.writeSettings({ ...settings, activeServerUrl: serverUrl })
    if (this.child && this.currentServerUrl !== serverUrl) await this.stop()
    const computer = await this.readComputerConfig()
    if (computer?.serverUrl === serverUrl && settings.autoStart === true) return this.startSaved(false)
    return { ok: true, serverUrl }
  }

  async setAutoStart(enabled) {
    if (typeof enabled !== 'boolean') return { ok: false, code: 'invalid-computer-config' }
    const settings = await this.readSettings() ?? { activeServerUrl: null }
    await this.writeSettings({ ...settings, autoStart: enabled })
    return { ok: true, autoStart: enabled }
  }

  async stop() {
    const child = this.child
    if (!child) { this.state = { mode: 'stopped' }; return { ok: true } }
    this.stopping = true
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      await Promise.race([new Promise((resolve) => child.once('exit', resolve)), this.wait(12_000)])
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    if (this.child === child) this.child = null
    this.currentServerUrl = null
    this.state = { mode: 'stopped' }
    return { ok: true }
  }

  async _assertCliAvailable() {
    const { access } = require('node:fs/promises')
    try { await access(this.cliPath) } catch { throw new ComputerManagerError('computer-runtime-unavailable') }
  }

  _environment(serverUrl) {
    return {
      ...this.env,
      ELECTRON_RUN_AS_NODE: '1',
      CUMORA_SHUTDOWN_GRACE_MS: '1000',
      CUMORA_SERVER_URL: serverUrl,
    }
  }

  _runOneShot(args, timeoutMs) {
    return new Promise((resolve, reject) => {
      const child = this.spawnProcess(this.execPath, [this.cliPath, ...args], {
        cwd: this.homePath,
        env: this._environment(''),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new ComputerManagerError('computer-doctor-timeout')) }, timeoutMs)
      child.stdout?.on('data', (chunk) => { stdout = (stdout + String(chunk)).slice(-24_000) })
      child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8_000) })
      child.once('error', () => { clearTimeout(timer); reject(new ComputerManagerError('computer-runtime-unavailable')) })
      child.once('exit', (code) => {
        clearTimeout(timer)
        resolve({ code: code ?? 1, stdout, stderr })
      })
    })
  }

  _spawnDaemon(args, serverUrl, timeoutMs) {
    return new Promise((resolve) => {
      const log = new PassThrough()
      void mkdir(this.userDataPath, { recursive: true, mode: 0o700 }).then(() => {
        const stream = createWriteStream(this.logPath, { flags: 'a', mode: 0o600 })
        stream.on('error', () => {})
        log.pipe(stream)
      }).catch(() => {})
      const child = this.spawnProcess(this.execPath, [this.cliPath, ...args], {
        cwd: this.homePath,
        env: this._environment(serverUrl),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      this.child = child
      this.currentServerUrl = serverUrl
      this.stopping = false
      this.state = { mode: 'starting' }
      let buffer = ''
      let settled = false
      let pairedComputerId = null
      const finish = (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
      const onData = (chunk) => {
        const text = String(chunk)
        log.write(text)
        buffer = (buffer + text).slice(-24_000)
        const paired = buffer.match(/paired as ([A-Za-z0-9_-]+)/)
        if (paired) pairedComputerId = paired[1]
        if (/starting .+ @ https?:\/\//.test(buffer)) {
          this.state = { mode: 'running', serverUrl, computerId: pairedComputerId }
          finish({ ok: true, computerId: pairedComputerId })
        }
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', (chunk) => { log.write(chunk); buffer = (buffer + String(chunk)).slice(-24_000) })
      const timer = setTimeout(() => {
        this.state = { mode: 'failed', code: 'computer-start-timeout' }
        finish({ ok: false, code: 'computer-start-timeout' })
        child.kill('SIGTERM')
      }, timeoutMs)
      child.once('error', () => {
        this.state = { mode: 'failed', code: 'computer-runtime-unavailable' }
        finish({ ok: false, code: 'computer-runtime-unavailable' })
      })
      child.once('exit', (code) => {
        log.end()
        if (this.child === child) this.child = null
        if (this.stopping) return
        this.state = { mode: 'failed', code: code === 0 ? 'computer-exited' : 'computer-start-failed' }
        finish({ ok: false, code: this.state.code, details: buffer.slice(-4_000) })
      })
    })
  }
}

module.exports = { ComputerManager, ComputerManagerError, normalizeServerOrigin }
