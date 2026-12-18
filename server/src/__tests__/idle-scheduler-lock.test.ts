/**
 * The idle tick used to run on every replica. Two Pods meant two classifier
 * calls and two agent turns per tenant. The tick now holds one advisory lock
 * and refuses to overlap itself.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

process.env.CUMORA_RUNTIME_CLIENT = 'http'
process.env.OPENAI_API_KEY ??= 'test-key'

const {
  runIdleTick,
  runByoaAgendaTick,
  startIdleScheduler,
  startByoaAgendaScheduler,
  __setIdleWakeForTesting,
  _resetIdleForTests,
} = await import('../agents/idle.js')
const { pool } = await import('../db/pool.js')

test('a replica that does not get the idle lock does no tenant work', async () => {
  const originalConnect = pool.connect
  const originalQuery = pool.query.bind(pool)
  let companyQueries = 0
  let unlocked = false
  pool.connect = (async () => ({
    async query(sql: string) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ ok: false }] }
      if (sql.includes('pg_advisory_unlock')) {
        unlocked = true
        return { rows: [] }
      }
      throw new Error(`unexpected client query: ${sql}`)
    },
    release() {},
  })) as unknown as typeof pool.connect
  pool.query = (async (sql: string) => {
    if (String(sql).includes('FROM companies')) companyQueries += 1
    return { rows: [] }
  }) as unknown as typeof pool.query
  try {
    await runIdleTick()
  } finally {
    pool.connect = originalConnect
    pool.query = originalQuery as typeof pool.query
  }
  assert.equal(companyQueries, 0)
  assert.equal(unlocked, false)
})

test('the lock holder walks companies in id order and then unlocks', async () => {
  const originalConnect = pool.connect
  const originalQuery = pool.query.bind(pool)
  const clientSql: string[] = []
  let companySql = ''
  pool.connect = (async () => ({
    async query(sql: string) {
      clientSql.push(sql)
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ ok: true }] }
      return { rows: [] }
    },
    release() {},
  })) as unknown as typeof pool.connect
  pool.query = (async (sql: string) => {
    companySql = String(sql)
    return { rows: [] }
  }) as unknown as typeof pool.query
  try {
    await runIdleTick()
  } finally {
    pool.connect = originalConnect
    pool.query = originalQuery as typeof pool.query
  }
  assert.match(companySql, /ORDER BY id/)
  assert.equal(clientSql.filter((sql) => sql.includes('pg_advisory_unlock')).length, 1)
})

test('startIdleScheduler refuses a non-positive interval', () => {
  assert.equal(startIdleScheduler(0), null)
  assert.equal(startIdleScheduler(-1), null)
})

test('BYOA agenda scheduler pages through local agents and emits the Server-tick wake', async () => {
  const originalConnect = pool.connect
  const originalQuery = pool.query.bind(pool)
  const queries: Array<{ sql: string; args: unknown[] }> = []
  const wakes: Array<{ id: string; reason: string; options: unknown }> = []
  let page = Array.from({ length: 20 }, (_, i) => ({ id: `agent-${String(i).padStart(2, '0')}` }))
  pool.connect = (async () => ({
    async query(sql: string) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ ok: true }] }
      if (sql.includes('pg_advisory_unlock')) return { rows: [] }
      throw new Error(`unexpected client query: ${sql}`)
    },
    release() {},
  })) as unknown as typeof pool.connect
  pool.query = (async (sql: string, args: unknown[] = []) => {
    queries.push({ sql: String(sql), args })
    return { rows: page }
  }) as unknown as typeof pool.query
  __setIdleWakeForTesting(async (id, reason, _conversationId, _steer, options) => {
    wakes.push({ id, reason, options })
    return true
  })
  try {
    await runByoaAgendaTick()
    page = [{ id: 'agent-20' }]
    await runByoaAgendaTick()
  } finally {
    pool.connect = originalConnect
    pool.query = originalQuery as typeof pool.query
    _resetIdleForTests()
  }
  assert.equal(wakes.length, 21)
  assert.equal(wakes[0].reason, 'idle')
  assert.deepEqual(wakes[0].options, { idleReason: 'server agenda schedule tick' })
  assert.equal(wakes.at(-1)?.id, 'agent-20')
  assert.ok(queries.every(({ sql }) => /c\.kind IN \('local', 'vps'\)/.test(sql)))
  assert.deepEqual(queries.map(({ args }) => args[0]), ['', 'agent-19'])
})

test('BYOA agenda scheduler refuses invalid intervals', () => {
  assert.equal(startByoaAgendaScheduler(0), null)
  assert.equal(startByoaAgendaScheduler(-1), null)
  assert.equal(startByoaAgendaScheduler(Number.NaN), null)
})
