import { randomUUID } from 'node:crypto'
import { pool } from './db/pool.js'
import { runAgentTurn } from './agents/turn.js'
import { chooseFallbackResource, resourceCanRun, appendFallbackEvent, type FallbackResourceRow } from './execution-resource-fallback.js'

const POLL_MS = 2_000
const LEASE_MS = 90_000

let stopped = false
let timer: ReturnType<typeof setInterval> | null = null
let inFlight: Promise<void> | null = null

async function claimServerSegment(): Promise<{
  id: string
  task_id: string
  company_id: string
  bot_id: string
  engine: string | null
  model: string | null
} | null> {
  const lease = `server-lease-${randomUUID()}`
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query<{
      id: string; task_id: string; company_id: string; bot_id: string; engine: string | null; model: string | null
    }>(
      `SELECT s.id, s.task_id, s.company_id, s.bot_id, s.engine, s.model
         FROM task_segments s
         JOIN participants p ON p.id = s.bot_id AND p.company_id = s.company_id
        WHERE s.status = 'queued'
          AND s.kind = 'agent'
          AND s.resource_id = 'server:managed'
          AND (
            SELECT COUNT(*) FROM task_segments active
             WHERE active.bot_id = s.bot_id AND active.company_id = s.company_id
               AND active.status IN ('claimed','running')
          ) < p.max_concurrent_segments
        ORDER BY s.created_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED OF s`,
    )
    const segment = rows[0]
    if (!segment) {
      await client.query('ROLLBACK')
      return null
    }
    const { rows: claimed } = await client.query<typeof segment>(
      `UPDATE task_segments
          SET status = 'running', lease_id = $2, lease_expires_at = now() + ($3::text || ' milliseconds')::interval,
              attempt = attempt + 1, started_at = COALESCE(started_at, now()), updated_at = now()
        WHERE id = $1 AND status = 'queued'
        RETURNING id, task_id, company_id, bot_id, engine, model`,
      [segment.id, lease, String(LEASE_MS)],
    )
    await client.query('COMMIT')
    return claimed[0] ? { ...claimed[0], id: claimed[0].id } : null
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

async function finishServerSegment(segment: { id: string; task_id: string; company_id: string }, ok: boolean, error?: unknown): Promise<void> {
  await pool.query(
    `UPDATE task_segments
        SET status = $2, result = CASE WHEN $2 = 'completed' THEN jsonb_build_object('executor','server') ELSE NULL END,
            error = $3, finished_at = now(), lease_expires_at = NULL, updated_at = now()
      WHERE id = $1 AND status = 'running'`,
    [segment.id, ok ? 'completed' : 'failed', ok ? null : String(error instanceof Error ? error.message : error ?? 'Server Segment failed')],
  )
  await pool.query(
    `UPDATE tasks t
        SET status = CASE
          WHEN EXISTS (SELECT 1 FROM task_segments s WHERE s.task_id = t.id AND s.status IN ('queued','claimed','running','waiting')) THEN 'running'
          WHEN EXISTS (SELECT 1 FROM task_segments s WHERE s.task_id = t.id AND s.status = 'failed') THEN 'failed'
          ELSE 'completed'
        END,
            finished_at = CASE WHEN NOT EXISTS (SELECT 1 FROM task_segments s WHERE s.task_id = t.id AND s.status IN ('queued','claimed','running','waiting')) THEN now() ELSE NULL END,
            updated_at = now()
      WHERE t.id = $1 AND t.company_id = $2`,
    [segment.task_id, segment.company_id],
  )
}

async function reclaimStaleSegmentLeases(): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE task_segments
        SET status = 'queued', lease_id = NULL, lease_expires_at = NULL, updated_at = now(),
            error = 'lease expired and was reclaimed; the worker did not report a result'
      WHERE status IN ('claimed','running')
        AND lease_expires_at IS NOT NULL
        AND lease_expires_at < now()`,
  )
  const reclaimed = rowCount ?? 0
  if (reclaimed > 0) {
    await pool.query(
      `UPDATE tasks t
          SET status = CASE
            WHEN EXISTS (SELECT 1 FROM task_segments s WHERE s.task_id = t.id AND s.status IN ('queued','claimed','running','waiting')) THEN 'running'
            WHEN EXISTS (SELECT 1 FROM task_segments s WHERE s.task_id = t.id AND s.status = 'failed') THEN 'failed'
            ELSE 'completed'
          END,
              updated_at = now()
        WHERE EXISTS (SELECT 1 FROM task_segments s WHERE s.task_id = t.id AND s.lease_id IS NULL AND s.status = 'queued' AND s.error IS NOT NULL)`,
    )
  }
  return reclaimed
}

function requirementFor(segment: {
  engine: string | null
  model: string | null
  resource_id: string | null
}): { engine: string | null; model: string | null; resourceId: string | null } {
  return { engine: segment.engine, model: segment.model, resourceId: segment.resource_id }
}

async function resolveUnavailableSegmentResources(): Promise<number> {
  const { rows: segments } = await pool.query<{
    id: string; company_id: string; bot_id: string; resource_id: string | null
    engine: string | null; model: string | null; input_context: unknown
  }>(
    `SELECT id, company_id, bot_id, resource_id, engine, model, input_context
       FROM task_segments
      WHERE status = 'queued' AND resource_id IS NOT NULL AND kind = 'agent'
      ORDER BY created_at
      LIMIT 50`,
  )
  if (segments.length === 0) return 0
  const companyIds = [...new Set(segments.map((segment) => segment.company_id))]
  const { rows: allResources } = await pool.query<FallbackResourceRow & { companyId: string }>(
    `SELECT company_id AS "companyId", id, kind, enabled, priority, health,
            capabilities, owner_user_id AS "ownerUserId"
       FROM execution_resources
      WHERE company_id = ANY($1::text[])`,
    [companyIds],
  )
  let changed = 0
  for (const segment of segments) {
    const catalog = allResources.filter((row) => row.companyId === segment.company_id)
    const current = catalog.find((row) => row.id === segment.resource_id)
    if (current && resourceCanRun(current, requirementFor(segment))) continue
    const choice = chooseFallbackResource(
      requirementFor(segment),
      catalog,
      () => current,
    )
    if (choice.resourceId === segment.resource_id) continue
    const nextContext = choice.resourceId && segment.resource_id
      ? appendFallbackEvent(segment.input_context, {
          from: segment.resource_id,
          to: choice.resourceId,
          at: new Date().toISOString(),
        })
      : segment.input_context
    await pool.query(
      `UPDATE task_segments
          SET resource_id = $2, input_context = $3::jsonb, updated_at = now(),
              error = CASE WHEN $2 IS NULL THEN 'no eligible Resource available; waiting for one to come online' ELSE error END
        WHERE id = $1 AND status = 'queued'`,
      [segment.id, choice.resourceId, JSON.stringify(nextContext)],
    )
    changed += 1
  }
  return changed
}

async function tick(): Promise<void> {
  if (stopped || inFlight) return
  // Reclaim leases from workers that went away before we try to claim new work.
  try {
    const reclaimed = await reclaimStaleSegmentLeases()
    if (reclaimed > 0) {
      console.warn(`[tasks] reclaimed ${reclaimed} expired Segment lease(s)`)
    }
    const resolved = await resolveUnavailableSegmentResources()
    if (resolved > 0) {
      console.log(`[tasks] re-resolved ${resolved} Segment(s) to an available Resource`)
    }
  } catch (error) {
    console.warn('[tasks] Segment lease reclamation failed', error instanceof Error ? error.message : error)
  }
  const segment = await claimServerSegment().catch((error) => {
    console.warn('[tasks] Server Segment claim failed', error instanceof Error ? error.message : error)
    return null
  })
  if (!segment) return
  inFlight = (async () => {
    try {
      await runAgentTurn(segment.bot_id, { trigger: 'message.new', modelOverride: segment.model })
      await finishServerSegment(segment, true)
    } catch (error) {
      console.error(`[tasks] Server Segment ${segment.id} failed`, error)
      await finishServerSegment(segment, false, error).catch((finishError) => {
        console.error(`[tasks] could not finish Server Segment ${segment.id}`, finishError)
      })
    }
  })().finally(() => { inFlight = null })
  await inFlight
}

export function startTaskSegmentWorker(): () => Promise<void> {
  stopped = false
  void tick()
  timer = setInterval(() => { void tick() }, POLL_MS)
  timer.unref()
  console.log(`[tasks] Server Segment worker running every ${POLL_MS}ms`)
  return async () => {
    stopped = true
    if (timer) clearInterval(timer)
    timer = null
    await inFlight?.catch(() => {})
    inFlight = null
  }
}
