import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SERVER_POLICY, getServerPolicy } from '../server-policy.js'

test('server policy defaults to managed execution with no resource caps', async () => {
  const policy = await getServerPolicy({
    query: async () => ({ rows: [] }),
  })
  assert.deepEqual(policy, DEFAULT_SERVER_POLICY)
  assert.notEqual(policy.limits, DEFAULT_SERVER_POLICY.limits)
})

test('server policy reads limits and quota group from the persisted JSON setting', async () => {
  const policy = await getServerPolicy({
    query: async <T extends object>() => ({ rows: [{ value: {
      managedExecutionEnabled: false,
      limits: { companiesPerUser: 2, agentsPerCompany: null, humansPerCompany: 8 },
      sub2apiGroupId: 42,
    } } as T] }),
  })
  assert.deepEqual(policy, {
    managedExecutionEnabled: false,
    limits: { companiesPerUser: 2, agentsPerCompany: null, humansPerCompany: 8 },
    sub2apiGroupId: 42,
  })
})
