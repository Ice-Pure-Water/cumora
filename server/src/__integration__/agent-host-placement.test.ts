import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { pool } from '../db/pool.js'
import { resolveAgentHost } from '../agents/computer/registry.js'
import { verifyManagedPodPlacement } from '../agents/runtime/orchestrator.js'
import { ensureSchemaOnce, resetAllTables, teardownAll } from './_helpers.js'

before(async () => { await ensureSchemaOnce() })
beforeEach(async () => { await resetAllTables() })
after(async () => { await teardownAll() })

async function seedPlacementFixture(): Promise<void> {
  await pool.query(
    `INSERT INTO users (id, email, display_name) VALUES
       ('owner-pro', 'pro@test.local', 'Owner One'),
       ('owner-free', 'free@test.local', 'Owner Two')`,
  )
  await pool.query(
    `INSERT INTO companies (id, name, slug, owner_user_id) VALUES
       ('co-pro', 'Workspace One', 'workspace-one', 'owner-pro'),
       ('co-free', 'Workspace Two', 'workspace-two', 'owner-free')`,
  )
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by)
     VALUES ('cumora' || '.server_policy.v1', '{"managedExecutionEnabled":false}'::jsonb, NOW(), 'integration-test')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
  )
  await pool.query(
    `INSERT INTO computers
       (id, company_id, name, kind, available_engines, status, revoked_at)
     VALUES
       ('cloud-one', 'co-pro', 'Cumora Cloud', 'cloud', '["managed"]', 'online', NULL),
       ('local-one', 'co-pro', 'Laptop', 'local', '["codex"]', 'offline', NULL),
       ('revoked-one', 'co-pro', 'Old laptop', 'local', '["codex"]', 'offline', NOW()),
       ('cloud-two', 'co-free', 'Cumora Cloud', 'cloud', '["managed"]', 'online', NULL)`,
  )
  await pool.query(
    `INSERT INTO participants
       (id, company_id, kind, name, initial, avatar_bg, status, computer_id, runtime_assignment_id)
     VALUES
       ('agent-cloud', 'co-pro', 'agent', 'Cloud', 'C', '#111111', 'resting', 'cloud-one', 'assignment-cloud'),
       ('agent-local', 'co-pro', 'agent', 'Local', 'L', '#222222', 'resting', 'local-one', 'assignment-local'),
       ('agent-unassigned', 'co-free', 'agent', 'Unassigned', 'U', '#333333', 'resting', NULL, 'assignment-unassigned'),
       ('agent-revoked', 'co-pro', 'agent', 'Revoked', 'R', '#444444', 'resting', 'revoked-one', 'assignment-revoked'),
       ('agent-cross', 'co-pro', 'agent', 'Cross', 'X', '#555555', 'resting', 'cloud-two', 'assignment-cross')`,
  )
}

test('[integration] managed execution follows the Server policy, independently of legacy users.tier', async () => {
  await seedPlacementFixture()
  await pool.query(`UPDATE users SET tier = 'pro' WHERE id = 'owner-free'`)

  const cloud = await resolveAgentHost('agent-cloud')
  assert.equal(cloud.status, 'found')
  if (cloud.status !== 'found') return
  assert.equal(cloud.kind, 'cloud')
  assert.equal(cloud.managedExecutionEnabled, false)
  assert.deepEqual(await verifyManagedPodPlacement('agent-cloud'), {
    ok: false,
    code: 'placement_denied',
    reason: 'managed execution is disabled by the server administrator',
  })

  const local = await resolveAgentHost('agent-local')
  assert.equal(local.status, 'found')
  if (local.status === 'found') assert.equal(local.managedExecutionEnabled, false)
  const byoa = await verifyManagedPodPlacement('agent-local')
  assert.equal(byoa.ok, false)
  if (!byoa.ok) assert.equal(byoa.code, 'placement_denied')

  const unassigned = await resolveAgentHost('agent-unassigned')
  assert.equal(unassigned.status, 'found')
  if (unassigned.status === 'found') assert.equal(unassigned.managedExecutionEnabled, false)
})

test('[integration] invalid soft Computer references fail closed', async () => {
  await seedPlacementFixture()

  for (const agentId of ['agent-revoked', 'agent-cross']) {
    const host = await resolveAgentHost(agentId)
    assert.equal(host.status, 'error')
    if (host.status === 'error') assert.equal(host.code, 'invalid_assignment')

    const placement = await verifyManagedPodPlacement(agentId)
    assert.equal(placement.ok, false)
    if (!placement.ok) assert.equal(placement.code, 'placement_denied')
  }
})
