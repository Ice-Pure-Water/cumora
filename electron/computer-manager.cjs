/* eslint-env node */
'use strict'

const { spawn } = require('node:child_process')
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
    if (computer && settings?.activeServerUrl === computer.serverUrl) {
      const service = await this._serviceStatus().catch(() => null)
      if (service?.installed) {
        this.state = service.running
          ? { mode: 'running', managed: true }
          : { mode: 'stopped', managed: true }
        return {
          ...this.state,
          computerId: computer.computerId,
          serverUrl: computer.serverUrl,
          autoStart: settings?.autoStart ?? false,
        }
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
    // Install the daemon under the OS supervisor so work survives desktop quit,
    // machine restart, and daemon crashes. The CLI pairs first, then exits after
    // the supervisor confirms installation.
    args.push('--install-service')
    const result = await this._runCli(args, 90_000)
    if (!result.ok) return result
    const computer = await this.readComputerConfig()
    const service = await this._serviceStatus().catch(() => null)
    if (!computer || computer.serverUrl !== serverUrl || !service?.installed || !service.running) {
      return { ok: false, code: 'computer-service-install-failed', details: result.details }
    }
    await this.writeSettings({ activeServerUrl: serverUrl, autoStart: true })
    this.state = { mode: 'running', managed: true }
    return { ok: true, computerId: computer.computerId, serverUrl, autoStart: true }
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
    const service = await this._serviceStatus().catch(() => null)
    const action = service?.installed
      ? (service.running ? null : '--restart')
      : '--install-service'
    if (action) {
      const started = await this._runCli(['agent', 'computer', action], 60_000)
      if (!started.ok) return started
    }
    const afterStart = await this._serviceStatus().catch(() => null)
    if (!afterStart?.running) return { ok: false, code: 'computer-service-not-running' }
    this.state = { mode: 'running', managed: true }
    return { ok: true, computerId: computer.computerId, serverUrl: computer.serverUrl, autoStart: settings?.autoStart ?? false }
  }

  async setActiveServer(origin) {
    let serverUrl
    try { serverUrl = normalizeServerOrigin(origin) }
    catch { return { ok: false, code: 'invalid-server-origin' } }
    const settings = await this.readSettings() ?? { autoStart: true }
    const computer = await this.readComputerConfig()
    if (computer && computer.serverUrl !== serverUrl) {
      if (this.child && this.currentServerUrl !== serverUrl) {
        await this.stop()
      } else if (settings.activeServerUrl === computer.serverUrl) {
        const service = await this._serviceStatus().catch(() => null)
        if (service?.installed && service.running) {
          const stopped = await this._runCli(['agent', 'computer', '--stop'], 30_000)
          if (!stopped.ok) return stopped
        }
      }
    }
    await this.writeSettings({ ...settings, activeServerUrl: serverUrl })
    if (computer?.serverUrl === serverUrl && settings.autoStart === true) return this.startSaved(false)
    return { ok: true, serverUrl }
  }

  async setAutoStart(enabled) {
    if (typeof enabled !== 'boolean') return { ok: false, code: 'invalid-computer-config' }
    const settings = await this.readSettings() ?? { activeServerUrl: null }
    await this.writeSettings({ ...settings, autoStart: enabled })
    const computer = await this.readComputerConfig()
    if (computer && settings.activeServerUrl === computer.serverUrl) {
      if (enabled) {
        const result = await this.startSaved(true)
        if (!result.ok) return result
      } else {
        const result = await this._runCli(['agent', 'computer', '--stop'], 30_000)
        if (!result.ok) return result
        this.state = { mode: 'stopped', managed: true }
      }
    }
    return { ok: true, autoStart: enabled }
  }

  async stop() {
    const child = this.child
    if (child) {
      this.stopping = true
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM')
        await Promise.race([new Promise((resolve) => child.once('exit', resolve)), this.wait(12_000)])
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }
      if (this.child === child) this.child = null
      this.currentServerUrl = null
    } else {
      const computer = await this.readComputerConfig()
      const settings = await this.readSettings()
      if (computer && settings?.activeServerUrl === computer.serverUrl) {
        const service = await this._serviceStatus().catch(() => null)
        if (service?.installed && service.running) {
          const result = await this._runCli(['agent', 'computer', '--stop'], 30_000)
          if (!result.ok) return result
        }
      }
    }
    this.state = { mode: 'stopped', managed: true }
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
      // Local project development runs the selected Agent CLI directly on the
      // chosen project root; Server keeps the durable Bot/session state.
      CUMORA_BYOA_ALLOW_UNSANDBOXED: this.env.CUMORA_BYOA_ALLOW_UNSANDBOXED ?? '1',
      CUMORA_SERVER_URL: serverUrl,
    }
  }

  async _serviceStatus() {
    const result = await this._runCli(['agent', 'computer', '--status'], 15_000)
    if (!result.ok) return { installed: false, running: false }
    const line = `${result.stdout}\n${result.stderr}`
    const serviceLine = line.split('\n').find((entry) => entry.startsWith('service:')) || ''
    return {
      installed: /\binstalled\b/i.test(serviceLine) && !/\bnot installed\b/i.test(serviceLine),
      running: /installed\s*[·:]\s*(?:running|active)\b/i.test(serviceLine),
      output: line.slice(-4_000),
    }
  }

  async _runOneShot(args, timeoutMs) {
    const result = await this._runCli(args, timeoutMs)
    return { code: result.ok ? 0 : 1, stdout: result.stdout || '', stderr: result.stderr || '' }
  }

  _runCli(args, timeoutMs) {
    return new Promise((resolve) => {
      const child = this.spawnProcess(this.execPath, [this.cliPath, ...args], {
        cwd: this.homePath,
        env: this._environment(''),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGTERM')
        resolve({ ok: false, code: 'computer-command-timeout', stdout, stderr })
      }, timeoutMs)
      child.stdout?.on('data', (chunk) => { stdout = (stdout + String(chunk)).slice(-24_000) })
      child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8_000) })
      child.once('error', () => {
        clearTimeout(timer)
        resolve({ ok: false, code: 'computer-runtime-unavailable', stdout, stderr })
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        const output = `${stdout}\n${stderr}`
        resolve({
          ok: code === 0,
          code: code === 0 ? undefined : 'computer-command-failed',
          stdout,
          stderr,
          details: output.slice(-4_000),
        })
      })
    })
  }

}

module.exports = { ComputerManager, ComputerManagerError, normalizeServerOrigin }
