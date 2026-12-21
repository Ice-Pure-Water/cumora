import { test } from 'node:test'
import assert from 'node:assert/strict'
import { env } from '../env.js'
import { provisionUser, sub2apiOpenAIBaseURL } from '../sub2api.js'

test('sub2apiOpenAIBaseURL prefers the internal service URL for backend model traffic', () => {
  assert.equal(sub2apiOpenAIBaseURL({ internalUrl: 'http://sub2api:8080/', publicUrl: 'https://sub2api.cumora.ai/' }), 'http://sub2api:8080/v1')
})
test('sub2apiOpenAIBaseURL falls back to the public URL when no internal URL exists', () => {
  assert.equal(sub2apiOpenAIBaseURL({ internalUrl: '', publicUrl: 'https://sub2api.cumora.ai/' }), 'https://sub2api.cumora.ai/v1')
})

const savedEnv = { internalUrl: env.SUB2API_INTERNAL_URL, adminKey: env.SUB2API_ADMIN_KEY }
const originalFetch = globalThis.fetch
function restore(): void {
  env.SUB2API_INTERNAL_URL = savedEnv.internalUrl
  env.SUB2API_ADMIN_KEY = savedEnv.adminKey
  globalThis.fetch = originalFetch
}
function ok(data: unknown): Response {
  return new Response(JSON.stringify({ code: 0, message: 'success', data }), { status: 200, headers: { 'content-type': 'application/json' } })
}

for (const configuredGroup of [17, null] as const) {
  test(`sub2api provisions accounts with the configured quota group (${configuredGroup ?? 'unset'})`, async () => {
    env.SUB2API_INTERNAL_URL = 'http://sub2api.test'
    env.SUB2API_ADMIN_KEY = 'admin-test-key'
    const calls: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = []
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      const path = url.pathname
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      calls.push({ method, path, body })
      if (method === 'POST' && path === '/api/v1/admin/users') return ok({ id: 76, email: 'person@test.local' })
      if (method === 'POST' && path === '/api/v1/admin/subscriptions/assign') return ok({ id: 1 })
      if (method === 'POST' && path === '/api/v1/admin/users/76/api-keys') return ok({ id: 501, key: 'user-api-key' })
      return new Response(JSON.stringify({ code: 404, message: `unexpected ${method} ${path}` }), { status: 404 })
    }) as typeof fetch

    try {
      const result = await provisionUser({ cumoraUserId: 'user-1', email: 'person@test.local', displayName: 'Person', quotaGroupId: configuredGroup })
      assert.deepEqual(result, { sub2apiUserId: 76, apiKey: 'user-api-key', groupId: configuredGroup })
    } finally { restore() }

    assert.deepEqual(calls.map((call) => `${call.method} ${call.path}`), configuredGroup
      ? ['POST /api/v1/admin/users', 'POST /api/v1/admin/subscriptions/assign', 'POST /api/v1/admin/users/76/api-keys']
      : ['POST /api/v1/admin/users', 'POST /api/v1/admin/users/76/api-keys'])
    assert.deepEqual(calls[0]?.body?.allowed_groups, configuredGroup ? [configuredGroup] : [])
    if (configuredGroup) {
      assert.deepEqual(calls[1]?.body, {
        user_id: 76, group_id: configuredGroup, validity_days: 3650, notes: 'cumora auto-provision',
      })
      assert.equal(calls[2]?.body?.group_id, configuredGroup)
    } else {
      assert.equal(calls[1]?.body?.group_id, null)
    }
  })
}

test('sub2api provisioning restores environment and fetch even after an error', () => {
  restore()
  assert.equal(globalThis.fetch, originalFetch)
})
