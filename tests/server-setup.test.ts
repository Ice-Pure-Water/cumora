import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import {
  checkServerHealth,
  connectServer,
  ensureLocalWorkspaceId,
  getLocalWorkspaceId,
  getServerSetup,
  inferServerSetupMode,
  normalizeServerOrigin,
  removeServerConnection,
  saveServerConnection,
  getServerConnections,
  getServerToken,
  switchServerToken,
} from '../src/lib/server-setup.js'

class MemoryStorage implements Storage {
  private values = new Map<string, string>()
  get length(): number { return this.values.size }
  clear(): void { this.values.clear() }
  getItem(key: string): string | null { return this.values.get(key) ?? null }
  key(index: number): string | null { return [...this.values.keys()][index] ?? null }
  removeItem(key: string): void { this.values.delete(key) }
  setItem(key: string, value: string): void { this.values.set(key, String(value)) }
}

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalFetch = globalThis.fetch

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
  globalThis.fetch = originalFetch
})

function useMemoryStorage(): MemoryStorage {
  const storage = new MemoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  return storage
}

test('server origins accept only HTTP(S) origins', () => {
  assert.equal(normalizeServerOrigin(' https://cumora.example.com/ '), 'https://cumora.example.com')
  assert.equal(normalizeServerOrigin('http://localhost:5181'), 'http://localhost:5181')
  for (const input of [
    'cumora.example.com',
    'ftp://cumora.example.com',
    'https://user:secret@cumora.example.com',
    'https://cumora.example.com/admin',
    'https://cumora.example.com?token=x',
    'https://cumora.example.com/#fragment',
  ]) assert.throws(() => normalizeServerOrigin(input), /invalid-url/)
})

test('setup mode is inferred from loopback and remote origins', () => {
  assert.equal(inferServerSetupMode('http://localhost:5181'), 'local')
  assert.equal(inferServerSetupMode('http://127.0.0.1:5181'), 'local')
  assert.equal(inferServerSetupMode('https://cumora.example.com'), 'remote')
})

test('server setup and personal local workspace ID persist independently', async () => {
  useMemoryStorage()
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  const firstId = ensureLocalWorkspaceId()
  assert.ok(firstId)
  await connectServer({ mode: 'local', origin: 'http://localhost:5181' })
  assert.equal(getServerSetup()?.mode, 'local')
  assert.equal(getServerSetup()?.origin, 'http://localhost:5181')
  assert.equal(getLocalWorkspaceId(), firstId)
  await connectServer({ mode: 'remote', origin: 'https://cumora.example.com' })
  assert.equal(getServerSetup()?.mode, 'remote')
  assert.equal(getLocalWorkspaceId(), firstId)
})

test('failed server checks do not replace saved connection state', async () => {
  useMemoryStorage()
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  await connectServer({ mode: 'remote', origin: 'https://current.example.com', name: 'Current' })
  const before = getServerSetup()
  globalThis.fetch = async () => new Response('{}', { status: 503 })
  await assert.rejects(connectServer({ mode: 'remote', origin: 'https://next.example.com', name: 'Next' }), /server-unavailable/)
  assert.deepEqual(getServerSetup(), before)
  assert.deepEqual(getServerConnections().map((connection) => connection.name), ['Current'])
})

test('saved server profiles and authentication tokens stay origin-scoped', () => {
  const storage = useMemoryStorage()
  saveServerConnection({ name: 'Local', mode: 'local', origin: 'http://localhost:5181' })
  saveServerConnection({ name: 'Team', mode: 'remote', origin: 'https://team.example.com' })
  assert.deepEqual(getServerConnections().map((connection) => connection.name), ['Local', 'Team'])

  assert.equal(switchServerToken('http://localhost:5181', 'https://team.example.com', 'local-token'), null)
  assert.equal(switchServerToken('https://team.example.com', 'http://localhost:5181', 'team-token'), 'local-token')
  assert.equal(getServerToken('http://localhost:5181'), 'local-token')
  assert.equal(getServerToken('https://team.example.com'), 'team-token')

  storage.setItem('cumora.serverUrl', 'https://team.example.com')
  removeServerConnection('http://localhost:5181')
  assert.deepEqual(getServerConnections().map((connection) => connection.name), ['Team'])
  assert.equal(getServerToken('http://localhost:5181'), null)
  assert.equal(getServerToken('https://team.example.com'), 'team-token')
  assert.throws(() => removeServerConnection('https://team.example.com'), /cannot-remove-active-server/)
})

test('health check accepts success and rejects non-ready or unreachable servers', async () => {
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  await checkServerHealth('https://cumora.example.com')

  globalThis.fetch = async () => new Response('{}', { status: 503 })
  await assert.rejects(checkServerHealth('https://cumora.example.com'), /server-unavailable/)

  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  await assert.rejects(checkServerHealth('https://cumora.example.com'), /server-unreachable/)
})
