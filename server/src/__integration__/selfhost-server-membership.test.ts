import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createServer, type Server } from 'node:http'
import { api } from '../api/router.js'
import { env } from '../env.js'
import { pool } from '../db/pool.js'
import { initializeSelfHostedServer } from '../server-policy.js'
import { ensureSchemaOnce, resetAllTables, teardownAll } from './_helpers.js'

const OWNER_EMAIL = 'server-owner@test.local'
const SERVER_NAME = 'Integration Server'
let server: Server
let baseUrl = ''
const previousMode = env.SELF_HOSTED
const previousServerName = env.SERVER_NAME
const previousAdminEmails = [...env.ADMIN_EMAILS]

before(async () => {
  await ensureSchemaOnce()
  const app = express()
  app.use('/api', api)
  server = createServer(app)
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address && typeof address === 'object') baseUrl = `http://127.0.0.1:${address.port}/api`
      resolve()
    })
  })
})

beforeEach(async () => {
  await resetAllTables()
  env.SELF_HOSTED = true
  env.SERVER_NAME = SERVER_NAME
  env.ADMIN_EMAILS = [OWNER_EMAIL]
  await initializeSelfHostedServer()
})

after(async () => {
  env.SELF_HOSTED = previousMode
  env.SERVER_NAME = previousServerName
  env.ADMIN_EMAILS = previousAdminEmails
  await teardownAll(server)
})

async function request(path: string, options: {
  token?: string
  companyId?: string
  method?: string
  body?: unknown
} = {}): Promise<{ response: Response; body: unknown }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (options.token) headers.authorization = `Bearer ${options.token}`
  if (options.companyId) headers['x-company-id'] = options.companyId
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
  const body = await response.json().catch(() => null) as unknown
  return { response, body }
}

async function register(email: string, inviteToken?: string): Promise<{ token: string; companyId: string | null; userId: string }> {
  const { response, body: rawBody } = await request('/auth/register', {
    method: 'POST',
    body: {
      email,
      password: 'integration-server-password-123',
      displayName: email.split('@')[0],
      ...(inviteToken ? { inviteToken } : {}),
    },
  })
  assert.equal(response.status, 200)
  const body = rawBody as { token: string; companyId: string | null; user: { id: string } }
  return { token: body.token, companyId: body.companyId, userId: body.user.id }
}

test('[integration] the first allowlisted signup becomes the Server Owner and cannot create a workspace', async () => {
  const owner = await register(OWNER_EMAIL)
  assert.equal(owner.companyId, 'server')

  const { response, body: rawMe } = await request('/auth/me', { token: owner.token })
  const body = rawMe as { serverCapabilities: { singleServerMode: boolean; serverName: string }; companies: Array<{ id: string; role: string }> }
  assert.equal(response.status, 200)
  assert.equal(body.serverCapabilities.singleServerMode, true)
  assert.equal(body.serverCapabilities.serverName, SERVER_NAME)
  assert.equal(body.companies.length, 1)
  assert.equal(body.companies[0].id, 'server')
  assert.equal(body.companies[0].role, 'owner')

  const create = await request('/companies', {
    token: owner.token,
    method: 'POST',
    body: { name: 'Second scope' },
  })
  assert.equal(create.response.status, 403)
})

test('[integration] a new member needs a Server invitation and joins its shared conversations', async () => {
  const owner = await register(OWNER_EMAIL)
  const createdInvite = await request('/companies/server/invitations', {
    token: owner.token,
    companyId: 'server',
    method: 'POST',
    body: { multiUse: true, role: 'member' },
  })
  assert.equal(createdInvite.response.status, 201)
  const invitation = createdInvite.body as { url: string; token: string }
  assert.equal(invitation.url.includes('/invite/'), true)

  const rejected = await request('/auth/register', {
    method: 'POST',
    body: { email: 'no-invite@test.local', password: 'integration-server-password-123' },
  })
  assert.equal(rejected.response.status, 403)
  assert.match((rejected.body as { error: string }).error, /invitation/i)

  const member = await register('member@test.local', invitation.token)
  assert.equal(member.companyId, null)
  const accepted = await request(`/invitations/${encodeURIComponent(invitation.token)}/accept`, {
    token: member.token,
    method: 'POST',
    body: {},
  })
  assert.equal(accepted.response.status, 200)
  assert.equal((accepted.body as { company: { id: string } }).company.id, 'server')

  const me = await request('/auth/me', { token: member.token })
  const memberMe = me.body as { companies: Array<{ id: string; role: string }> }
  assert.equal(me.response.status, 200)
  assert.equal(memberMe.companies.length, 1)
  assert.equal(memberMe.companies[0].id, 'server')
  assert.equal(memberMe.companies[0].role, 'member')

  const conversations = await request('/conversations', { token: member.token, companyId: 'server' })
  assert.equal(conversations.response.status, 200)
  assert.equal((conversations.body as Array<{ title: string }>).some((conversation) => conversation.title === 'Everyone'), true)

  const serverDeletion = await request('/companies/server', {
    token: owner.token,
    method: 'DELETE',
    body: { confirmation: SERVER_NAME },
  })
  assert.equal(serverDeletion.response.status, 403)
})

test('[integration] single-server startup refuses to merge existing member scopes', async () => {
  await pool.query(
    `INSERT INTO companies (id, name, slug) VALUES ('server-a', 'A', 'a'), ('server-b', 'B', 'b')`,
  )
  await assert.rejects(initializeSelfHostedServer(), /multiple companies/)
})
