/**
 * Bot execution placement tests: the Server retains the durable wake path
 * for both execution resources. Managed hosts may spawn a Server runtime;
 * paired local Computers only run when their daemon is subscribed, and an
 * offline Computer defers durable message wakes without starting a Pod.
 */
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { pool } from '../db/pool.js'
import { wakePlacementDecision } from '../agents/scheduler.js'
import { managedPodPlacement } from '../agents/computer/registry.js'

after(async () => {
  try { await pool.end() } catch { /* ignore */ }
  try {
    const { redis, sub } = await import('../redis.js')
    redis.disconnect()
    sub.disconnect()
  } catch { /* ignore */ }
})

const base = {
  status: 'found' as const,
  companyId: 'company-1',
  runtimeAssignmentId: 'assignment-1',
  managedExecutionEnabled: true,
}

test('server resources dispatch managed Agents to the Server runtime', () => {
  const decision = wakePlacementDecision({
    ...base, kind: 'cloud', computerId: 'cumora-cloud-company-1',
  })
  assert.deepEqual(decision, { action: 'dispatch', kind: 'cloud' })
  assert.equal(managedPodPlacement({ ...base, kind: 'cloud', computerId: 'cumora-cloud-company-1' }).status, 'allowed')
})

test('local Computer resources keep execution on the local Computer host', () => {
  const decision = wakePlacementDecision({ ...base, kind: 'local', computerId: 'computer-laptop' })
  assert.deepEqual(decision, { action: 'dispatch', kind: 'local' })
  assert.equal(managedPodPlacement({ ...base, kind: 'local', computerId: 'computer-laptop' }).status, 'denied')
})

test('failed host lookup defers dispatch instead of silently choosing Server resources', () => {
  assert.deepEqual(wakePlacementDecision({
    status: 'error', code: 'lookup_failed', reason: 'host lookup failed',
  }), { action: 'defer', code: 'host_lookup_failed' })
})

test('invalid or revoked Computer assignment never falls back to managed execution', () => {
  assert.deepEqual(wakePlacementDecision({
    status: 'error', code: 'invalid_assignment', reason: 'revoked assignment',
  }), { action: 'defer', code: 'invalid_assignment' })
})
