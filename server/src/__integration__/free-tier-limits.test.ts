import { test, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { buildApiTestApp, ensureSchemaOnce, resetAllTables, teardownAll, seedUserMembership } from './_helpers.js'
import { pool } from '../db/pool.js'
import { createAgentRecord } from '../agents/create.js'
import { issuePairingCode } from '../agents/computer/registry.js'

const ADMIN_ID = 'u-server-policy-admin'
let server: Server
let baseUrl = ''

before(async () => {
  await ensureSchemaOnce()
  const app = await buildApiTestApp(ADMIN_ID)
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const addr = server.address()
      if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`
      resolve()
    })
  })
})

beforeEach(async () => {
  await resetAllTables()
  await pool.query(
    `INSERT INTO users (id, email, display_name, is_admin)
     VALUES ($1, $2, 'Policy Admin', TRUE)`,
    [ADMIN_ID, `${ADMIN_ID}@test.local`],
  )
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by)
     VALUES ('cumora' || '.server_policy.v1', $1::jsonb, NOW(), 'integration-test')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [JSON.stringify({ managedExecutionEnabled: true, limits: { companiesPerUser: null, agentsPerCompany: null, humansPerCompany: null }, sub2apiGroupId: null })],
  )
})

after(async () => { await teardownAll(server) })

async function savePolicy(policy: Record<string, unknown>): Promise<Response> {
  return fetch(`${baseUrl}/api/admin/server-policy`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(policy),
  })
}

async function seedCompany(companyId: string, ownerId: string): Promise<void> {
  await pool.query(
    `INSERT INTO users (id, email, display_name) VALUES ($1, $2, $1) ON CONFLICT (id) DO NOTHING`,
    [ownerId, `${ownerId}@test.local`],
  )
  await pool.query(
    `INSERT INTO companies (id, name, slug, owner_user_id) VALUES ($1, $1, $1, $2)`,
    [companyId, ownerId],
  )
  await seedUserMembership(ownerId, companyId)
}

async function seedInvitation(companyId: string, invitedBy: string): Promise<string> {
  const token = `invite-${companyId}`
  const tokenHash = createHash('sha256').update(token).digest('base64url')
  await pool.query(
    `INSERT INTO company_invitations
       (token_hash, company_id, invited_by, email, role, note, max_uses, expires_at)
     VALUES ($1, $2, $3, NULL, 'member', NULL, 1, NOW() + INTERVAL '1 day')`,
    [tokenHash, companyId, invitedBy],
  )
  return token
}

test('[integration] new server policy defaults to hosted execution and unlimited resource counts', async () => {
  const response = await fetch(`${baseUrl}/api/admin/server-policy`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    managedExecutionEnabled: true,
    limits: { companiesPerUser: null, agentsPerCompany: null, humansPerCompany: null },
    sub2apiGroupId: null,
  })
})

test('[integration] workspace count limits are read from the server policy, not users.tier', async () => {
  assert.equal((await savePolicy({ limits: { companiesPerUser: 1 } })).status, 200)
  await seedCompany('co-existing', ADMIN_ID)

  const response = await fetch(`${baseUrl}/api/companies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Second workspace' }),
  })
  assert.equal(response.status, 403)
  assert.match((await response.json() as { error: string }).error, /at most 1 workspaces per user/)
})

test('[integration] human member limits are configurable per workspace', async () => {
  assert.equal((await savePolicy({ limits: { humansPerCompany: 1 } })).status, 200)
  await seedCompany('co-human-policy', 'u-human-owner')
  const token = await seedInvitation('co-human-policy', 'u-human-owner')

  const response = await fetch(`${baseUrl}/api/invitations/${encodeURIComponent(token)}/accept`, { method: 'POST' })
  assert.equal(response.status, 403)
  assert.match((await response.json() as { error: string }).error, /at most 1 human members/)
})

test('[integration] active Bot limits are configurable per workspace', async () => {
  assert.equal((await savePolicy({ limits: { agentsPerCompany: 1 } })).status, 200)
  await seedCompany('co-agent-policy', ADMIN_ID)
  await pool.query(
    `INSERT INTO participants (id, company_id, kind, name, role, initial, avatar_bg, status, system_prompt)
     VALUES ('existing-agent', 'co-agent-policy', 'agent', 'Existing Bot', 'agent', 'E', '#abcdef', 'avail', 'test agent prompt')`,
  )

  const response = await fetch(`${baseUrl}/api/agents`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-company-id': 'co-agent-policy' },
    body: JSON.stringify({ name: 'Another Bot', role: 'Agent', systemPrompt: 'A valid test prompt with enough length.' }),
  })
  assert.equal(response.status, 403)
  assert.match((await response.json() as { error: string }).error, /at most 1 active Bots/)
})

test('[integration] without managed execution, starter Bots wait for a local Computer and pair onto it', async () => {
  assert.equal((await savePolicy({ managedExecutionEnabled: false })).status, 200)

  const created = await fetch(`${baseUrl}/api/companies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Local execution workspace' }),
  })
  assert.equal(created.status, 201)
  const company = await created.json() as { id: string }

  const beforePairing = await pool.query<{ id: string; computer_id: string | null; engine: string | null }>(
    `SELECT id, computer_id, engine FROM participants
      WHERE company_id = $1 AND kind = 'agent' AND departed_at IS NULL`,
    [company.id],
  )
  assert.ok(beforePairing.rows.length > 0)
  assert.ok(beforePairing.rows.every((agent) => agent.computer_id === null && agent.engine === null))
  const cloudComputers = await pool.query(
    `SELECT id FROM computers WHERE company_id = $1 AND kind = 'cloud'`,
    [company.id],
  )
  assert.equal(cloudComputers.rowCount, 0)

  const pairing = await issuePairingCode({ companyId: company.id, ownerUserId: ADMIN_ID })
  const pairedResponse = await fetch(`${baseUrl}/api/computers/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: pairing.code, hostName: 'Policy test computer', engines: ['codex'] }),
  })
  assert.equal(pairedResponse.status, 200)
  const paired = await pairedResponse.json() as { computerId: string; companyId: string }
  assert.equal(paired.companyId, company.id)

  const afterPairing = await pool.query<{ id: string; computer_id: string | null; engine: string | null }>(
    `SELECT id, computer_id, engine FROM participants
      WHERE company_id = $1 AND kind = 'agent' AND departed_at IS NULL`,
    [company.id],
  )
  assert.ok(afterPairing.rows.length >= beforePairing.rows.length)
  assert.ok(afterPairing.rows.every((agent) => agent.computer_id === paired.computerId && agent.engine === 'codex'))

  await pool.query(
    `INSERT INTO computers (id, company_id, name, kind, available_engines, status)
     VALUES ($1, $2, 'Disabled hosted target', 'cloud', '["managed"]'::jsonb, 'online')`,
    [`cloud-disabled-${company.id}`, company.id],
  )
  await assert.rejects(createAgentRecord({
    companyId: company.id,
    maxActiveAgents: null,
    requestId: 'managed-disabled-create',
    name: 'Hosted Bot must be rejected',
    role: 'Agent',
    systemPrompt: 'A valid integration test prompt.',
    computerId: `cloud-disabled-${company.id}`,
    engine: 'managed',
    inherit: false,
  }), /server managed execution is disabled/)
})

test('[integration] invalid server limits are rejected instead of silently changing policy', async () => {
  const response = await savePolicy({ limits: { agentsPerCompany: 0 } })
  assert.equal(response.status, 400)
})
