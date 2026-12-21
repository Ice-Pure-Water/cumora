import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, test } from 'node:test'

const require = createRequire(import.meta.url)
const { ComputerManager } = require('../../../electron/computer-manager.cjs') as {
  ComputerManager: new (options: Record<string, unknown>) => {
    doctor(): Promise<Record<string, any>>
    connect(input: Record<string, unknown>): Promise<Record<string, any>>
    startSaved(force?: boolean): Promise<Record<string, any>>
    setActiveServer(origin: string): Promise<Record<string, any>>
    setAutoStart(enabled: boolean): Promise<Record<string, any>>
    status(): Promise<Record<string, any>>
    stop(): Promise<Record<string, any>>
  }
}
const roots: string[] = []

async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'cumora-computer-manager-'))
  roots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdout: PassThrough
    stderr: PassThrough
    exitCode: number | null
    signalCode: string | null
    kill(signal: string): boolean
  }
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.exitCode = null
  child.signalCode = null
  child.kill = (signal: string) => {
    child.signalCode = signal
    child.exitCode = 0
    child.emit('exit', 0, signal)
    return true
  }
  return child
}

function spawnFor(
  rootPath: string,
  calls: Array<{ args: string[]; env: NodeJS.ProcessEnv }>,
  serviceState = { installed: false, running: false },
) {
  const state = serviceState
  return (_executable: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
    calls.push({ args, env: options.env })
    const child = fakeChild()
    const finish = (code = 0) => {
      child.exitCode = code
      child.emit('exit', code, null)
    }
    setImmediate(async () => {
      if (args.includes('--check-engines')) {
        child.stdout.write(JSON.stringify({ runnable: ['codex'], blocked: [] }) + '\n')
        finish()
        return
      }
      if (args.includes('--status')) {
        child.stdout.write(state.installed
          ? `service: installed · ${state.running ? 'running (pid 42)' : 'NOT running'}\n`
          : 'service: not installed — run --install-service\n')
        finish()
        return
      }
      if (args.includes('--pair')) {
        const configDir = join(rootPath, '.cumora')
        await mkdir(configDir, { recursive: true })
        await writeFile(join(configDir, 'computer.json'), JSON.stringify({
          serverUrl: args[args.indexOf('--server') + 1], computerId: 'comp-local-test', deviceToken: 'private-token',
        }))
      }
      if (args.includes('--install-service')) {
        state.installed = true
        state.running = true
        child.stdout.write('[computer] installed background service\n')
        finish()
        return
      }
      if (args.includes('--stop')) {
        state.installed = false
        state.running = false
        finish()
        return
      }
      if (args.includes('--restart')) {
        state.running = state.installed
        finish(state.installed ? 0 : 1)
        return
      }
      finish()
    })
    return child
  }
}

test('one-click pairing starts the local daemon without exposing its device token', async () => {
  const dir = await root()
  const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = []
  const manager = new ComputerManager({
    userDataPath: join(dir, 'settings'), homePath: dir, appPath: dir, execPath: process.execPath,
    checkCliAvailable: async () => {}, spawnProcess: spawnFor(dir, calls), wait: async () => {},
  })
  const doctor = await manager.doctor()
  assert.equal(doctor.ok, true, JSON.stringify(doctor))
  assert.equal(doctor.engine, 'codex')
  const result = await manager.connect({ pairingCode: 'pairing-code-123456', serverUrl: 'https://cumora.example.test', engine: doctor.engine })
  assert.equal(result.ok, true)
  assert.equal(result.computerId, 'comp-local-test')
  assert.ok(calls.some(({ args }) => args.includes('--pair') && args.includes('--install-service')))
  assert.equal((await manager.status()).mode, 'running')
  assert.equal(JSON.stringify(await manager.status()).includes('private-token'), false)
  assert.equal((JSON.parse(await readFile(join(dir, 'settings', 'computer-manager.json'), 'utf8')) as Record<string, unknown>).activeServerUrl, 'https://cumora.example.test')
})

test('a saved local Computer restarts only for its selected Server', async () => {
  const dir = await root()
  const homePath = join(dir, 'home')
  await mkdir(join(homePath, '.cumora'), { recursive: true })
  await writeFile(join(homePath, '.cumora', 'computer.json'), JSON.stringify({
    serverUrl: 'https://first.example.test', computerId: 'comp-one', deviceToken: 'secret-token',
  }))
  const settingsPath = join(dir, 'settings', 'computer-manager.json')
  await mkdir(join(dir, 'settings'), { recursive: true })
  await writeFile(settingsPath, JSON.stringify({ version: 1, activeServerUrl: 'https://first.example.test', autoStart: true }))
  const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = []
  const manager = new ComputerManager({
    userDataPath: join(dir, 'settings'), homePath, appPath: dir, execPath: process.execPath,
    checkCliAvailable: async () => {}, spawnProcess: spawnFor(homePath, calls), wait: async () => {},
  })
  const switched = await manager.setActiveServer('https://second.example.test')
  assert.equal(switched.ok, true)
  assert.equal((await manager.startSaved()).code, 'computer-paired-to-another-server')
  assert.equal(calls.filter(({ args }) => args.includes('--status')).length, 1)
  assert.equal(calls.some(({ args }) => args.includes('--restart') || args.includes('--install-service')), false)
})

test('saved Computer service starts, reports a crash, recovers, and stops cleanly', async () => {
  const dir = await root()
  const homePath = join(dir, 'home')
  await mkdir(join(homePath, '.cumora'), { recursive: true })
  await writeFile(join(homePath, '.cumora', 'computer.json'), JSON.stringify({
    serverUrl: 'https://local.example.test', computerId: 'comp-local-test', deviceToken: 'private-token',
  }))
  const settingsPath = join(dir, 'settings')
  await mkdir(settingsPath, { recursive: true })
  await writeFile(join(settingsPath, 'computer-manager.json'), JSON.stringify({
    version: 1, activeServerUrl: 'https://local.example.test', autoStart: true,
  }))
  const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = []
  const service = { installed: false, running: false }
  const manager = new ComputerManager({
    userDataPath: settingsPath, homePath, appPath: dir, execPath: process.execPath,
    checkCliAvailable: async () => {}, spawnProcess: spawnFor(homePath, calls, service), wait: async () => {},
  })

  const started = await manager.startSaved(true)
  assert.equal(started.ok, true)
  assert.ok(calls.some(({ args }) => args.includes('--install-service')))
  assert.equal((await manager.status()).mode, 'running')

  // Model a supervised daemon crash while leaving the OS service installed.
  service.running = false
  assert.equal((await manager.status()).mode, 'stopped')
  const recovered = await manager.startSaved(true)
  assert.equal(recovered.ok, true)
  assert.ok(calls.some(({ args }) => args.includes('--restart')))
  assert.equal((await manager.status()).mode, 'running')

  const stopped = await manager.stop()
  assert.equal(stopped.ok, true)
  assert.equal(service.installed, false)
  assert.equal((await manager.status()).mode, 'stopped')
})

test('computer startup-at-login setting is persisted', async () => {
  const dir = await root()
  const manager = new ComputerManager({ userDataPath: dir, homePath: dir, appPath: dir })
  const result = await manager.setAutoStart(true)
  assert.equal(result.ok, true)
  assert.equal((await manager.status()).autoStart, true)
  assert.equal((await manager.setAutoStart(false)).autoStart, false)
})
