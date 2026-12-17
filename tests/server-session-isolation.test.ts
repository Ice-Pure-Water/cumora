import assert from 'node:assert/strict'
import { after, before, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'

let server: ViteDevServer
let auth: typeof import('../src/stores/auth')
let client: typeof import('../src/api/client')
let getServerToken: typeof import('../src/lib/server-setup')['getServerToken']
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

before(async () => {
  const values = new Map<string, string>([
    ['cumora.serverUrl', 'https://first.example.test'],
    ['cumora.auth.token', 'first-token'],
    ['cumora.auth.company', 'first-company'],
  ])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } })
  server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('..', import.meta.url)),
    resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
    server: { middlewareMode: true, watch: null },
    appType: 'custom',
  })
  auth = await server.ssrLoadModule('/src/stores/auth.ts') as typeof auth
  client = await server.ssrLoadModule('/src/api/client.ts') as typeof client
  mock.method(client.ws, 'reconnect', () => {})
  mock.method(client.ws, 'close', () => {})
  const serverSetup = await server.ssrLoadModule('/src/lib/server-setup.ts') as typeof import('../src/lib/server-setup')
  getServerToken = serverSetup.getServerToken
  serverSetup.saveServerToken('https://second.example.test', 'second-token')
})

after(async () => {
  mock.restoreAll()
  await server?.close()
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

test('changing Server switches to its token and stores the previous token by origin', () => {
  auth.useAuth.getState().setSession('first-token', { id: 'u1', email: 'u1@example.test', name: 'User' }, 'first-company')
  client.setServerOrigin('https://second.example.test')

  assert.equal(globalThis.localStorage.getItem('cumora.serverUrl'), 'https://second.example.test')
  assert.equal(globalThis.localStorage.getItem('cumora.auth.token'), 'second-token')
  assert.equal(globalThis.localStorage.getItem('cumora.auth.company'), null)
  assert.equal(auth.useAuth.getState().token, 'second-token')
  assert.equal(getServerToken('https://first.example.test'), 'first-token')
})
