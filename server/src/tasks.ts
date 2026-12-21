import { randomUUID } from 'node:crypto'
import { pool } from './db/pool.js'
import { runAgentTurn } from './agents/turn.js'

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
        WHERE s.status = 'queued'
          AND s.resource_id = 'server:managed'
        ORDER BY s.created_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED`,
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

async function tick(): Promise<void> {
  if (stopped || inFlight) return
  // Reclaim leases from workers that went away before we try to claim new work.
  try {
    const reclaimed = await reclaimStaleSegmentLeases()
    if (reclaimed > 0) {
      console.warn(`[tasks] reclaimed ${reclaimed} expired Segment lease(s)`)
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
