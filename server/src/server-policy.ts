import { pool } from './db/pool.js'

const SETTING_KEY = 'cumora' + '.server_policy.v1'

export interface ServerPolicy {
  managedExecutionEnabled: boolean
  limits: {
    companiesPerUser: number | null
    agentsPerCompany: number | null
    humansPerCompany: number | null
  }
  sub2apiGroupId: number | null
}

export interface ServerPolicyInput {
  managedExecutionEnabled?: unknown
  limits?: unknown
  sub2apiGroupId?: unknown
}

export const DEFAULT_SERVER_POLICY: ServerPolicy = {
  managedExecutionEnabled: true,
  limits: {
    companiesPerUser: null,
    agentsPerCompany: null,
    humansPerCompany: null,
  },
  sub2apiGroupId: null,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readLimit(value: unknown, fallback: number | null): number | null {
  if (value === undefined) return fallback
  if (value === null || value === '') return null
  const limit = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('limits must be positive whole numbers or unlimited')
  return limit
}

function parsePolicy(value: unknown): ServerPolicy {
  if (!isRecord(value)) return structuredClone(DEFAULT_SERVER_POLICY)
  const limits = isRecord(value.limits) ? value.limits : {}
  const group = value.sub2apiGroupId
  const sub2apiGroupId = group === undefined || group === null || group === ''
    ? null
    : typeof group === 'number' ? group : Number(group)
  if (sub2apiGroupId !== null && (!Number.isSafeInteger(sub2apiGroupId) || sub2apiGroupId < 1)) {
    throw new Error('quota group id must be a positive whole number or unset')
  }
  return {
    managedExecutionEnabled: typeof value.managedExecutionEnabled === 'boolean'
      ? value.managedExecutionEnabled
      : DEFAULT_SERVER_POLICY.managedExecutionEnabled,
    limits: {
      companiesPerUser: readLimit(limits.companiesPerUser, DEFAULT_SERVER_POLICY.limits.companiesPerUser),
      agentsPerCompany: readLimit(limits.agentsPerCompany, DEFAULT_SERVER_POLICY.limits.agentsPerCompany),
      humansPerCompany: readLimit(limits.humansPerCompany, DEFAULT_SERVER_POLICY.limits.humansPerCompany),
    },
    sub2apiGroupId,
  }
}

export async function getServerPolicy(db: { query<T extends object = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<{ rows: T[] }> } = pool): Promise<ServerPolicy> {
  const { rows } = await db.query<{ value: unknown }>(
    'SELECT value FROM app_settings WHERE key = $1 LIMIT 1',
    [SETTING_KEY],
  )
  if (!rows[0]) return structuredClone(DEFAULT_SERVER_POLICY)
  return parsePolicy(rows[0].value)
}

export async function saveServerPolicy(input: ServerPolicyInput, updatedBy: string): Promise<ServerPolicy> {
  const current = await getServerPolicy()
  const body = isRecord(input) ? input : {}
  const limits = isRecord(body.limits) ? body.limits : {}
  const policy = parsePolicy({
    managedExecutionEnabled: body.managedExecutionEnabled ?? current.managedExecutionEnabled,
    limits: {
      companiesPerUser: limits.companiesPerUser ?? (Object.hasOwn(limits, 'companiesPerUser') ? null : current.limits.companiesPerUser),
      agentsPerCompany: limits.agentsPerCompany ?? (Object.hasOwn(limits, 'agentsPerCompany') ? null : current.limits.agentsPerCompany),
      humansPerCompany: limits.humansPerCompany ?? (Object.hasOwn(limits, 'humansPerCompany') ? null : current.limits.humansPerCompany),
    },
    sub2apiGroupId: body.sub2apiGroupId ?? (Object.hasOwn(body, 'sub2apiGroupId') ? null : current.sub2apiGroupId),
  })
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by)
     VALUES ($1, $2::jsonb, NOW(), $3)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [SETTING_KEY, JSON.stringify(policy), updatedBy],
  )
  return policy
}

export function parseServerLimit(value: number | null, label: string): number | null {
  if (value === null) return null
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${label} must be a positive whole number or unlimited`)
  return value
}
