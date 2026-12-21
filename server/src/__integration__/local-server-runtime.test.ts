import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { createRequire } from 'node:module'
import { env } from '../env.js'

const require = createRequire(import.meta.url)
const { LocalServerManager } = require('../../../electron/local-server.cjs') as {
  LocalServerManager: new (options: Record<string, unknown>) => {
    start(input: Record<string, unknown>): Promise<Record<string, any>>
    stop(): Promise<Record<string, any>>
    status(): Promise<Record<string, any>>
  }
}
const { ComputerManager } = require('../../../electron/computer-manager.cjs') as {
  ComputerManager: new (options: Record<string, unknown>) => {
    doctor(): Promise<Record<string, any>>
    connect(input: Record<string, unknown>): Promise<Record<string, any>>
    stop(): Promise<Record<string, any>>
  }
}
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const packagedAppPath = process.env.CUMORA_TEST_ELECTRON_APP_PATH || null
const packagedRoot = packagedAppPath?.endsWith('.asar') ? packagedAppPath.replace(/\.asar$/, '.asar.unpacked') : repoRoot
const serverEntry = join(packagedRoot, 'server-dist', 'server', 'src', 'index.js')
const managers: Array<{ stop(): Promise<unknown> }> = []
const tempDirs: string[] = []

after(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.stop().catch(() => {})))
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function unusedLocalPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('failed to allocate local test port')
  await new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()))
  return address.port
}

test('desktop local Server manager migrates, starts on loopback, reports readiness, and stops', async (t) => {
  if (!process.env.INTEGRATION_DATABASE_URL) {
    t.skip('requires an isolated INTEGRATION_DATABASE_URL')
    return
  }
  try { await stat(serverEntry) } catch {
    t.skip('run npm run server:build before the local Server integration test')
    return
  }

  const port = await unusedLocalPort()
  const userDataPath = await mkdtemp(join(tmpdir(), 'cumora-local-server-it-'))
  tempDirs.push(userDataPath)
  const manager = new LocalServerManager({
    userDataPath,
    appPath: packagedAppPath || repoRoot,
    execPath: process.env.CUMORA_TEST_ELECTRON_EXEC || process.execPath,
    isPackaged: true,
    env: process.env,
  })
  managers.push(manager)
  const result = await manager.start({
    databaseUrl: process.env.INTEGRATION_DATABASE_URL,
    redisUrl: env.REDIS_URL,
    adminEmail: 'local-server-integration@cumora.test',
    port,
    autoStart: false,
  })
  assert.equal(result.ok, true, `local Server failed to start: ${result.code ?? 'unknown'}`)
  assert.equal(result.origin, `http://127.0.0.1:${port}`)
  const status = await manager.status()
  assert.equal(status.mode, 'running')
  assert.equal(status.managed, true)

  const health = await fetch(`${result.origin}/api/health`)
  assert.equal(health.status, 200)
  assert.equal((await health.json() as { ok: boolean }).ok, true)

  const stopped = await manager.stop()
  assert.equal(stopped.ok, true)
  assert.equal((await manager.status()).mode, 'stopped')
  await assert.rejects(fetch(`${result.origin}/api/health`))
})

test('packaged desktop one-click pairing connects a local Computer to its selected Server', async (t) => {
  if (!process.env.INTEGRATION_DATABASE_URL || !packagedAppPath || !process.env.CUMORA_TEST_ELECTRON_EXEC) {
    t.skip('requires isolated integration database and packaged Electron executable paths')
    return
  }
  try { await stat(join(packagedRoot, 'agent-cli', 'dist', 'cli.js')) } catch {
    t.skip('build the packaged agent-cli before testing one-click Computer pairing')
    return
  }

  const port = await unusedLocalPort()
  const serverData = await mkdtemp(join(tmpdir(), 'cumora-local-computer-server-it-'))
  const computerData = await mkdtemp(join(tmpdir(), 'cumora-local-computer-it-'))
  const computerHome = join(computerData, 'home')
  await mkdir(computerHome, { recursive: true })
  tempDirs.push(serverData, computerData)

  const localServer = new LocalServerManager({
    userDataPath: serverData,
    appPath: packagedAppPath,
    execPath: process.env.CUMORA_TEST_ELECTRON_EXEC,
    isPackaged: true,
    env: process.env,
  })
  managers.push(localServer)
  const local = await localServer.start({
    databaseUrl: process.env.INTEGRATION_DATABASE_URL,
    redisUrl: env.REDIS_URL,
    adminEmail: 'local-computer-integration@cumora.test',
    port,
    autoStart: false,
  })
  assert.equal(local.ok, true, `local test Server failed to start: ${local.code ?? 'unknown'}`)

  const computer = new ComputerManager({
    userDataPath: join(computerData, 'settings'),
    homePath: computerHome,
    appPath: packagedAppPath,
    execPath: process.env.CUMORA_TEST_ELECTRON_EXEC,
    env: { ...process.env, HOME: computerHome, USERPROFILE: computerHome },
  })
  managers.push(computer)
  const doctor = await computer.doctor()
  if (!doctor.ok || !doctor.engine) {
    await computer.stop()
    t.skip(`no supported local Agent CLI is runnable: ${doctor.code ?? 'none found'}`)
    return
  }

  const email = `local-computer-${process.pid}-${Date.now()}@cumora.test`
  const signup = await fetch(`${local.origin}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: ['local', 'test', 'computer', 'password', '42'].join('-') + '!', displayName: 'Local Computer Tester' }),
  })
  const session = await signup.json() as { token?: string; companyId?: string; user?: { email?: string } }
  assert.equal(signup.status, 200, `test account signup failed: ${JSON.stringify(session)}`)
  assert.ok(session.token)
  assert.ok(session.companyId)

  const headers = { authorization: `Bearer ${session.token}`, 'x-company-id': session.companyId!, 'content-type': 'application/json' }
  const pairingResponse = await fetch(`${local.origin}/api/computers`, { method: 'POST', headers, body: '{}' })
  const pairing = await pairingResponse.json() as { code?: string }
  assert.equal(pairingResponse.status, 201)
  assert.ok(pairing.code)

  const paired = await computer.connect({ pairingCode: pairing.code, serverUrl: local.origin!, engine: doctor.engine })
  assert.equal(paired.ok, true, `desktop pairing failed: ${paired.code ?? 'unknown'}`)
  assert.ok(paired.computerId)
  const computersResponse = await fetch(`${local.origin}/api/computers`, { headers })
  const computers = await computersResponse.json() as Array<{ id: string; kind: string; status: string }>
  assert.equal(computersResponse.status, 200)
  assert.ok(computers.some((entry) => entry.id === paired.computerId && entry.kind === 'local' && entry.status === 'online'))
  await computer.stop()
})
