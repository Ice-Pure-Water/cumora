import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeBotMcpServers, publicBotMcpServers, resolvedBotMcpServers } from '../agents/mcp.js'

test('normalizeBotMcpServers seals HTTP header secrets and stdio env secrets', () => {
  const servers = normalizeBotMcpServers([
    { id: 'sentry', name: 'Sentry', transport: 'http', url: 'https://mcp.sentry.dev/sse', headers: [{ key: 'Authorization', value: 'Bearer secret-1' }] },
    { id: 'local', name: 'Local', transport: 'stdio', command: '/usr/local/bin/mcp', args: ['--config', '/tmp/c.json'], env: [{ key: 'API_KEY', value: 'secret-2' }] },
  ])
  assert.ok(servers)
  assert.equal(servers!.length, 2)
  const http = servers![0] as { headers?: Array<{ key: string; sealed?: string; value?: string }> }
  assert.equal(http.headers?.[0].key, 'Authorization')
  assert.ok(http.headers?.[0].sealed && !http.headers?.[0].sealed!.includes('secret-1'))
  assert.equal(http.headers?.[0].value, undefined)
})

test('publicBotMcpServers masks secrets and exposes only names', () => {
  const stored = normalizeBotMcpServers([
    { id: 'sentry', name: 'Sentry', transport: 'http', url: 'https://mcp.sentry.dev/sse', headers: [{ key: 'Authorization', value: 'Bearer secret-1' }] },
  ])
  const pub = publicBotMcpServers(stored)
  assert.deepEqual(pub.map((s) => ({ id: s.id, name: s.name, transport: s.transport, url: s.url, headerNames: s.headerNames, enabled: s.enabled })), [
    { id: 'sentry', name: 'Sentry', transport: 'http', url: 'https://mcp.sentry.dev/sse', headerNames: ['Authorization'], enabled: true },
  ])
  assert.ok(!JSON.stringify(pub).includes('secret-1'))
})

test('resolvedBotMcpServers unseals runtime secrets', () => {
  const stored = normalizeBotMcpServers([
    { id: 'sentry', name: 'Sentry', transport: 'http', url: 'https://mcp.sentry.dev/sse', headers: [{ key: 'Authorization', value: 'Bearer secret-1' }] },
    { id: 'local', name: 'Local', transport: 'stdio', command: '/bin/mcp', env: [{ key: 'API_KEY', value: 'secret-2' }] },
  ])
  const resolved = resolvedBotMcpServers(stored)
  assert.equal(resolved[0].headers?.Authorization, 'Bearer secret-1')
  assert.equal(resolved[1].env?.API_KEY, 'secret-2')
})

test('keep preserves a previously sealed secret and rejects keep without a previous row', () => {
  const stored = normalizeBotMcpServers([
    { id: 'sentry', name: 'Sentry', transport: 'http', url: 'https://mcp.sentry.dev/sse', headers: [{ key: 'Authorization', value: 'Bearer old' }] },
  ])
  const kept = normalizeBotMcpServers([
    { id: 'sentry', name: 'Sentry', transport: 'http', url: 'https://mcp.sentry.dev/sse', headers: [{ key: 'Authorization', keep: true }] },
  ], stored)
  assert.ok(kept)
  assert.equal(resolvedBotMcpServers(kept)[0].headers?.Authorization, 'Bearer old')
  assert.equal(normalizeBotMcpServers([
    { id: 'other', name: 'Other', transport: 'http', url: 'https://mcp.example.com/sse', headers: [{ key: 'X-Api-Key', keep: true }] },
  ], stored), null)
})

test('rejects invalid transports, urls, duplicate ids and credential-bearing urls', () => {
  assert.equal(normalizeBotMcpServers([{ id: 'a', name: 'A', transport: 'ws', url: 'https://x' }]), null)
  assert.equal(normalizeBotMcpServers([{ id: 'a', name: 'A', transport: 'http', url: 'ftp://x' }]), null)
  assert.equal(normalizeBotMcpServers([
    { id: 'a', name: 'A', transport: 'http', url: 'https://x' },
    { id: 'a', name: 'A2', transport: 'http', url: 'https://y' },
  ]), null)
  assert.equal(normalizeBotMcpServers([{ id: 'a', name: 'A', transport: 'stdio', command: '' }]), null)
})
