import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appendFallbackEvent,
  chooseFallbackResource,
  resourceCanRun,
  type FallbackResourceRow,
} from '../execution-resource-fallback.js'

const local = (id: string, over: Partial<FallbackResourceRow> = {}): FallbackResourceRow => ({
  id,
  kind: 'local',
  enabled: true,
  priority: 100,
  health: 'online',
  capabilities: { engines: ['codex'], models: ['gpt-6.3-astra'] },
  ...over,
})
const vps = (id: string, over: Partial<FallbackResourceRow> = {}): FallbackResourceRow => ({
  ...local(id, { kind: 'vps', ...over }),
})
const server = (id: string, over: Partial<FallbackResourceRow> = {}): FallbackResourceRow => ({
  id,
  kind: 'server',
  enabled: true,
  priority: 200,
  health: 'online',
  capabilities: { engines: ['managed'], models: [] },
  ...over,
})

const none = () => undefined

test('keeps the current Resource when it can still run the Segment', () => {
  const choice = chooseFallbackResource(
    { engine: 'codex', model: 'gpt-6.3-astra', resourceId: 'computer:mac' },
    [local('computer:mac')],
    () => local('computer:mac'),
  )
  assert.deepEqual(choice, { resourceId: 'computer:mac', fallbackFrom: null })
})

test('falls back to the owner local Resource first when the current one is offline', () => {
  const choice = chooseFallbackResource(
    { engine: 'codex', model: null, resourceId: 'computer:vps', ownerUserId: 'u-1' },
    [vps('computer:vps', { health: 'offline' }), local('computer:mac', { ownerUserId: 'u-1' })],
    none,
  )
  assert.equal(choice.fallbackFrom, 'computer:vps')
  assert.equal(choice.resourceId, 'computer:mac')
})

test('falls back to another local then to Server by priority', () => {
  const choice = chooseFallbackResource(
    { engine: 'codex', model: null, resourceId: 'computer:mac' },
    [
      server('server:managed', { capabilities: { engines: ['managed'] } }),
      local('computer:mac', { health: 'offline' }),
      vps('computer:vps'),
    ],
    none,
  )
  // VPS (codex-capable) ranks before Server (managed only), so codex keeps working.
  assert.equal(choice.resourceId, 'computer:vps')
})

test('falls back to Server Resource when no local Engine matches', () => {
  const choice = chooseFallbackResource(
    { engine: 'claude', model: null, resourceId: 'computer:mac' },
    [local('computer:mac', { capabilities: { engines: ['codex'] } }), server('server:managed', { capabilities: { engines: ['managed', 'claude'] } })],
    none,
  )
  assert.equal(choice.resourceId, 'server:managed')
})

test('leaves the Segment unresolved when nothing can run it', () => {
  const choice = chooseFallbackResource(
    { engine: 'codex', model: null, resourceId: 'computer:mac' },
    [local('computer:mac', { health: 'offline' })],
    none,
  )
  assert.equal(choice.resourceId, null)
  assert.equal(choice.fallbackFrom, 'computer:mac')
})

test('disabled and offline resources never run segments', () => {
  assert.equal(resourceCanRun(local('a', { enabled: false }), { engine: null, model: null, resourceId: null }), false)
  assert.equal(resourceCanRun(local('a', { health: 'offline' }), { engine: null, model: null, resourceId: null }), false)
  assert.equal(resourceCanRun(local('a'), { engine: 'codex', model: null, resourceId: null }), true)
  assert.equal(resourceCanRun(server('s', { capabilities: { engines: ['managed'], models: ['opus'] } }), { engine: 'managed', model: 'opus', resourceId: null }), true)
})

test('appendFallbackEvent records the fallback chain without mutating input', () => {
  const input = { sourceMessageId: 'm-1', conversationId: 'c-1' }
  const next = appendFallbackEvent(input, { from: 'computer:mac', to: 'server:managed', at: '2026-12-21T00:00:00Z' })
  assert.deepEqual(next.fallbacks, [{ from: 'computer:mac', to: 'server:managed', at: '2026-12-21T00:00:00Z' }])
  assert.deepEqual(input, { sourceMessageId: 'm-1', conversationId: 'c-1' })
  const chained = appendFallbackEvent(next, { from: 'server:managed', to: 'computer:vps', at: '2026-12-21T00:00:01Z' })
  assert.equal((chained.fallbacks as unknown[]).length, 2)
})
