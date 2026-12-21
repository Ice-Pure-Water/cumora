import { pool } from './db/pool.js'
import { env } from './env.js'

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

/** Apply first-boot self-host defaults without overwriting stored admin choices. */
export async function initializeSelfHostedServer(): Promise<void> {
  if (!env.SELF_HOSTED) return
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT pg_advisory_xact_lock(0, hashtext('cumora.selfhost.single-server'))")
    const { rows: companies } = await client.query<{ id: string }>(
      `SELECT id FROM companies WHERE id <> 'personal' ORDER BY created_at LIMIT 2 FOR UPDATE`,
    )
    if (companies.length > 1) {
      throw new Error('CUMORA_SELF_HOSTED requires one Server scope; consolidate multiple companies before startup')
    }
    if (companies[0]) {
      await client.query('UPDATE companies SET name = $1 WHERE id = $2', [env.SERVER_NAME, companies[0].id])
    }
    const seeded = await client.query(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ($1, '{"managedExecutionEnabled":false,"limits":{"companiesPerUser":null,"agentsPerCompany":null,"humansPerCompany":null},"sub2apiGroupId":null}'::jsonb, NOW(), 'selfhost-bootstrap')
       ON CONFLICT (key) DO NOTHING`,
      [SETTING_KEY],
    )
    const migrated = await client.query(
      `UPDATE app_settings
          SET value = jsonb_set(value, '{managedExecutionEnabled}', 'false'::jsonb),
              updated_at = NOW(), updated_by = 'selfhost-bootstrap'
        WHERE key = $1 AND updated_by IN ('migration-0015', 'migration-0023')`,
      [SETTING_KEY],
    )
    if ((migrated.rowCount ?? 0) > 0) {
      // A self-host bootstrap that turns managed execution off must release
      // starter Bots from the synthetic cloud Computer. They remain valid
      // roster entries and can be assigned to a paired local/VPS Computer.
      await client.query(
        `UPDATE participants p
            SET computer_id = NULL, engine = NULL, engine_inherit = TRUE
          WHERE p.kind = 'agent'
            AND p.computer_id IN (
              SELECT c.id FROM computers c WHERE c.company_id = p.company_id AND c.kind = 'cloud'
            )`,
      )
    }
    await client.query('COMMIT')
    console.log(`[selfhost] single Server mode ready${companies[0] ? ` (${companies[0].id})` : ' (awaiting the first Owner)'}`)
    if ((seeded.rowCount ?? 0) > 0 || (migrated.rowCount ?? 0) > 0) {
      console.log('[selfhost] disabled managed execution for the initial Server policy')
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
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
