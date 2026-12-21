import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, test } from 'node:test'

const require = createRequire(import.meta.url)
const { LocalServerManager } = require('../../../electron/local-server.cjs') as {
  LocalServerManager: new (options: Record<string, unknown>) => {
    defaults(username?: string): Promise<Record<string, any>>
    start(input?: Record<string, unknown>): Promise<Record<string, any>>
    startSaved(): Promise<Record<string, any>>
    status(): Promise<Record<string, any>>
    stop(): Promise<Record<string, any>>
    setAutoStart(enabled: boolean): Promise<Record<string, any>>
    probeDependencies(input?: Record<string, unknown>): Promise<Record<string, any>>
    validate(input: Record<string, unknown>): Record<string, any>
    _ensureLocalServices(config: Record<string, unknown>): Promise<void>
  }
}
const roots: string[] = []

async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'cumora-local-server-'))
  roots.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function config(overrides: Record<string, unknown> = {}) {
  return {
    databaseUrl: 'postgres://byte@localhost:5432/cumora',
    redisUrl: 'redis://localhost:6379',
    adminEmail: 'admin@cumora.test',
    port: 5181,
    ...overrides,
  }
}

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    exitCode: number | null
    signalCode: string | null
    kill(signal: string): boolean
  }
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

test('an already-running healthy Server is reused without migrating or spawning another one', async () => {
  const dir = await root()
  let migrations = 0
  let launches = 0
  const manager = new LocalServerManager({
    userDataPath: dir,
    isPackaged: false,
    checkHealth: async () => true,
    runMigrations: async () => { migrations += 1 },
    launchServer: async () => { launches += 1; return fakeChild() },
  })
  const result = await manager.start(config())
  assert.deepEqual({ ok: result.ok, managed: result.managed, origin: result.origin }, {
    ok: true, managed: false, origin: 'http://127.0.0.1:5181',
  })
  assert.equal(migrations, 0)
  assert.equal(launches, 0)
})

test('saved local Server environment is reused as setup defaults', async () => {
  const dir = await root()
  let launched = false
  const manager = new LocalServerManager({
    userDataPath: dir, appPath: dir, isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => launched,
    portInUse: async () => false,
    probeDependency: async () => {},
    runMigrations: async () => {},
    launchServer: async () => { launched = true; return fakeChild() },
    wait: async () => {},
  })
  const saved = config({ databaseUrl: 'postgres://byte@localhost:5432/existing_cumora', redisUrl: 'redis://localhost:6381', adminEmail: 'admin@example.test', port: 5281, autoStart: false, installPostgres: false, installRedis: false, installDependencies: false })
  assert.equal((await manager.start(saved)).ok, true)
  assert.deepEqual(await manager.defaults('other-user'), {
    databaseUrl: 'postgres://byte@localhost:5432/existing_cumora',
    redisUrl: 'redis://localhost:6381',
    adminEmail: 'admin@example.test',
    port: 5281,
    autoStart: false,
    installPostgres: false,
    installRedis: false,
  })
})

test('dependencies and migrations complete before the Server process starts', async () => {
  const dir = await root()
  const order: string[] = []
  let launched = false
  const child = fakeChild()
  const manager = new LocalServerManager({
    userDataPath: dir,
    appPath: dir,
    isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => launched,
    portInUse: async () => false,
    probeDependency: async (value: { url: URL }) => { order.push(value.url.protocol) },
    runMigrations: async () => { order.push('migration') },
    launchServer: async () => { order.push('server'); launched = true; child.once('exit', () => { launched = false }); return child },
    wait: async () => {},
  })
  const result = await manager.start(config())
  assert.equal(result.ok, true)
  assert.deepEqual(order, ['postgres:', 'redis:', 'migration', 'server'])
  assert.equal((await manager.status()).mode, 'running')
  assert.equal((await manager.stop()).ok, true)
  assert.equal((await manager.status()).mode, 'stopped')
})

test('a port conflict does not run migrations or stop the existing process', async () => {
  const dir = await root()
  let migrations = 0
  let launches = 0
  const manager = new LocalServerManager({
    userDataPath: dir,
    appPath: dir,
    isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => false,
    portInUse: async () => true,
    runMigrations: async () => { migrations += 1 },
    launchServer: async () => { launches += 1; return fakeChild() },
  })
  const result = await manager.start(config())
  assert.deepEqual({ ok: result.ok, code: result.code }, { ok: false, code: 'port-in-use' })
  assert.equal(migrations, 0)
  assert.equal(launches, 0)
})

test('automatic startup keeps the runtime secret stable and uses saved dependencies', async () => {
  const dir = await root()
  let seen: Record<string, unknown> | null = null
  let launched = false
  const manager = new LocalServerManager({
    userDataPath: dir,
    appPath: dir,
    isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => launched,
    portInUse: async () => false,
    probeDependency: async () => {},
    runMigrations: async (saved: Record<string, unknown>) => { seen = saved },
    launchServer: async () => { launched = true; return fakeChild() },
    wait: async () => {},
  })
  const first = await manager.start(config({ autoStart: true }))
  assert.equal(first.ok, true)
  const persisted = JSON.parse(await readFile(join(dir, 'local-server.json'), 'utf8')) as Record<string, unknown>
  assert.equal(persisted.autoStart, true)
  assert.equal((await stat(join(dir, 'local-server.json'))).mode & 0o777, 0o600)
  const runtimeEnv = (manager as unknown as { _environment: (config: Record<string, unknown>) => NodeJS.ProcessEnv })._environment(persisted)
  assert.equal(runtimeEnv.HOST, '127.0.0.1')
  assert.equal(runtimeEnv.CUMORA_ADMIN_EMAILS, 'admin@cumora.test')
  assert.equal(runtimeEnv.CUMORA_UPLOAD_DIR, join(dir, 'server', 'uploads'))
  const secret = persisted.runtimeSecret
  assert.ok(secret)
  assert.equal((seen as Record<string, unknown> | null)?.databaseUrl, 'postgres://byte@localhost:5432/cumora')

  const second = new LocalServerManager({
    userDataPath: dir,
    isPackaged: true,
    checkHealth: async () => true,
    runMigrations: async () => { throw new Error('a ready server is reused') },
  })
  const restarted = await second.startSaved()
  assert.equal(restarted.ok, true)
  assert.equal((JSON.parse(await readFile(join(dir, 'local-server.json'), 'utf8')) as Record<string, unknown>).runtimeSecret, secret)
})

test('auto-start preference is persisted without exposing stored connection strings', async () => {
  const dir = await root()
  let launched = false
  const manager = new LocalServerManager({
    userDataPath: dir,
    appPath: dir,
    isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => launched,
    portInUse: async () => false,
    probeDependency: async () => {},
    runMigrations: async () => {},
    launchServer: async () => { launched = true; return fakeChild() },
    wait: async () => {},
  })
  await manager.start(config())
  const changed = await manager.setAutoStart(false)
  assert.deepEqual(changed, { ok: true, autoStart: false })
  const status = await manager.status()
  assert.equal(status.autoStart, false)
  assert.equal(JSON.stringify(status).includes('postgres://'), false)
})

test('enabled macOS dependency setup runs before migration and rechecks dependencies', async () => {
  const dir = await root()
  let probes = 0
  let installed = 0
  const order: string[] = []
  let launched = false
  const manager = new LocalServerManager({
    userDataPath: dir, appPath: dir, isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => launched,
    portInUse: async () => false,
    probeDependency: async () => {
      probes += 1
      if (probes === 1) { const error = new Error('missing service') as Error & { code: string }; error.code = 'dependency-unreachable'; throw error }
    },
    ensureLocalServices: async () => { installed += 1; order.push('install-services') },
    runMigrations: async () => { order.push('migrate') },
    launchServer: async () => { order.push('server'); launched = true; return fakeChild() },
    wait: async () => {},
  })
  const result = await manager.start(config({ installPostgres: true, installRedis: true }))
  assert.equal(result.ok, true)
  assert.equal(installed, 1)
  assert.equal(probes, 3, 'Postgres and Redis are rechecked after service setup')
  assert.deepEqual(order, ['install-services', 'migrate', 'server'])
})

test('a missing local database is created directly after PostgreSQL is available', async () => {
  const dir = await root()
  let pgProbes = 0
  let created = ''
  let installed = 0
  let ready = false
  const manager = new LocalServerManager({
    userDataPath: dir, appPath: dir, isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => ready,
    portInUse: async () => false,
    probeDependency: async (dependency: { url: URL }) => {
      if (dependency.url.protocol === 'postgres:') {
        pgProbes += 1
        if (pgProbes === 1) { const error = new Error('database missing') as Error & { code: string }; error.code = 'database-not-found'; throw error }
      }
    },
    ensureLocalServices: async () => { installed += 1 },
    createDatabase: async (url: string) => { created = url },
    runMigrations: async () => {},
    launchServer: async () => { ready = true; return fakeChild() },
    wait: async () => {},
  })
  const result = await manager.start(config({ installPostgres: true, installRedis: true }))
  assert.equal(result.ok, true)
  assert.equal(created, 'postgres://byte@localhost:5432/cumora')
  assert.equal(pgProbes, 2)
  assert.equal(installed, 0, 'a reachable PostgreSQL with an absent database needs no Homebrew install')
})

test('disabled dependency installation returns a recoverable dependency error', async () => {
  const dir = await root()
  let installed = 0
  const manager = new LocalServerManager({
    userDataPath: dir, appPath: dir, isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => false,
    portInUse: async () => false,
    probeDependency: async () => { const error = new Error('missing service') as Error & { code: string }; error.code = 'dependency-unreachable'; throw error },
    ensureLocalServices: async () => { installed += 1 },
  })
  const result = await manager.start(config({ installPostgres: false, installRedis: false }))
  assert.equal(result.code, 'dependency-unreachable')
  assert.equal(installed, 0)
})

test('existing PostgreSQL is reused while only the missing Redis service is initialized', async () => {
  const dir = await root()
  let launched = false
  let serviceCalls = 0
  let redisProbes = 0
  let installedConfig: Record<string, unknown> | null = null
  const setInstalledConfig = (current: Record<string, unknown>) => { serviceCalls += 1; installedConfig = current }
  const manager = new LocalServerManager({
    userDataPath: dir, appPath: dir, isPackaged: true,
    serverRuntimeAvailable: async () => true,
    checkHealth: async () => launched,
    portInUse: async () => false,
    probeDependency: async (dependency: { url: URL }) => {
      if (dependency.url.protocol === 'redis:') {
        redisProbes += 1
        if (redisProbes === 1) {
          const error = new Error('redis missing') as Error & { code: string }; error.code = 'dependency-unreachable'; throw error
        }
      }
    },
    ensureLocalServices: async (current: Record<string, unknown>) => { setInstalledConfig(current) },
    runMigrations: async () => {},
    launchServer: async () => { launched = true; return fakeChild() },
    wait: async () => {},
  })
  const result = await manager.start(config({ installPostgres: true, installRedis: true }))
  assert.equal(result.ok, true)
  assert.equal(serviceCalls, 1)
  assert.equal((installedConfig as Record<string, unknown> | null)?._installPostgres, false)
  assert.equal((installedConfig as Record<string, unknown> | null)?._installRedis, true)
  assert.equal(redisProbes, 2)
  assert.equal((await manager.defaults()).installPostgres, true)
})

test('macOS dependency setup installs missing Homebrew services and creates the local database', async () => {
  const dir = await root()
  const commands: string[] = []
  let createdDatabase = ''
  const manager = new LocalServerManager({
    userDataPath: dir, appPath: dir, isPackaged: true, platform: 'darwin',
    spawnProcess: (_command: string, args: string[]) => {
      commands.push(args.join(' '))
      const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; kill(): void }
      child.stdout = new PassThrough(); child.stderr = new PassThrough()
      child.kill = () => {}
      setImmediate(() => { child.emit('exit', args[0] === 'list' ? 1 : 0, null) })
      return child
    },
    waitForServices: async () => {},
    createDatabase: async (databaseUrl: string) => { createdDatabase = databaseUrl },
  })
  await manager._ensureLocalServices(config({ installPostgres: true, installRedis: true }))
  assert.ok(commands.includes('install postgresql@16'))
  assert.ok(commands.includes('install redis'))
  assert.ok(commands.includes('services start postgresql@16'))
  assert.ok(commands.includes('services start redis'))
  assert.equal(createdDatabase, 'postgres://byte@localhost:5432/cumora')
})

test('probeDependencies reports each local service without mutating saved settings', async () => {
  const dir = await root()
  const manager = new LocalServerManager({
    userDataPath: dir,
    probeDependency: async (dependency: { url: URL }) => {
      if (dependency.url.protocol === 'redis:') {
        const error = new Error('missing') as Error & { code: string }; error.code = 'dependency-unreachable'; throw error
      }
    },
  })
  const probe = await manager.probeDependencies(config())
  assert.equal(probe.postgres.ok, true)
  assert.equal(probe.postgres.status, 'ready')
  assert.equal(probe.redis.ok, false)
  assert.equal(probe.redis.status, 'unreachable')
  await assert.rejects(readFile(join(dir, 'local-server.json'), 'utf8'), { code: 'ENOENT' })
})

test('non-macOS dependency installation returns a platform-specific boundary', async () => {
  const dir = await root()
  const manager = new LocalServerManager({ userDataPath: dir, platform: 'linux' })
  await assert.rejects(manager._ensureLocalServices(config()), /dependency-install-unsupported/)
})

test('Server configuration accepts dependency addresses on other machines', async () => {
  const dir = await root()
  const manager = new LocalServerManager({ userDataPath: dir })
  const configured = manager.validate(config({
    databaseUrl: 'postgres://db.example.com:5432/cumora',
    redisUrl: 'redis://cache.example.com:6379',
  }))
  assert.equal(new URL(configured.databaseUrl).hostname, 'db.example.com')
  assert.equal(new URL(configured.redisUrl).hostname, 'cache.example.com')
})
