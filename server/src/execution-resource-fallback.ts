/**
 * Execution Resource fallback selection.
 *
 * A Task Segment can name a Resource (for example the user's own local
 * Computer). When that Resource is unavailable, disabled, or no longer
 * advertises the Segment's Engine, the Server must re-resolve the Segment
 * against the preconfigured Resource Catalog rather than leaving it stuck.
 *
 * The selector is a pure function so the rule is unit-testable without a
 * database: callers pass the Segment requirements and the catalog rows.
 */
export interface FallbackResourceRow {
  id: string
  kind: 'server' | 'local' | 'vps'
  enabled: boolean
  priority: number
  health: string
  capabilities: unknown
  ownerUserId?: string | null
}

export interface FallbackSegmentRequirement {
  engine: string | null
  model: string | null
  resourceId: string | null
  ownerUserId?: string | null
}

export interface FallbackChoice {
  resourceId: string | null
  fallbackFrom: string | null
}

function resourceEngines(row: FallbackResourceRow): string[] {
  const caps = row.capabilities
  if (!caps || typeof caps !== 'object' || Array.isArray(caps)) return []
  const engines = (caps as { engines?: unknown }).engines
  return Array.isArray(engines) ? engines.filter((value): value is string => typeof value === 'string') : []
}

function resourceModels(row: FallbackResourceRow): string[] {
  const caps = row.capabilities
  if (!caps || typeof caps !== 'object' || Array.isArray(caps)) return []
  const models = (caps as { models?: unknown }).models
  return Array.isArray(models) ? models.filter((value): value is string => typeof value === 'string') : []
}

/** True when `row` is healthy, enabled, and advertises the requested Engine/Model. */
export function resourceCanRun(row: FallbackResourceRow, requirement: FallbackSegmentRequirement): boolean {
  if (!row.enabled) return false
  if (row.health !== 'online' && row.health !== 'busy') return false
  const engines = resourceEngines(row)
  const models = resourceModels(row)
  // A Server Resource with no declared engines is the managed runtime default.
  const engineOk = !requirement.engine
    ? true
    : engines.includes(requirement.engine) || (row.kind === 'server' && engines.includes('managed'))
  if (!engineOk) return false
  if (requirement.model && models.length > 0 && !models.includes(requirement.model)) {
    // A local Resource may allow custom model IDs (custom models are supported);
    // Server Resources must advertise the model in their catalog. Keep the
    // strict check for Server Resources and allow custom local IDs.
    if (row.kind === 'server') return false
  }
  return true
}

/**
 * Choose the next Resource for a Segment whose named Resource is unavailable.
 *
 * Order:
 *  1. the user's own online Local Resource matching the requirement,
 *  2. other available Local/VPS Resources by priority, then name order,
 *  3. the Server Resource when its managed runtime satisfies the requirement.
 *
 * Returns { resourceId: null, fallbackFrom: null } when the currently named
 * Resource is still valid; returns fallbackFrom when a different Resource was
 * picked; returns { resourceId: null, fallbackFrom } to leave the Segment
 * queued for explicit resolution when nothing matches.
 */
export function chooseFallbackResource(
  requirement: FallbackSegmentRequirement,
  resources: readonly FallbackResourceRow[],
  currentHealth: (resourceId: string) => FallbackResourceRow | undefined,
): FallbackChoice {
  if (requirement.resourceId) {
    const current = currentHealth(requirement.resourceId)
    if (current && resourceCanRun(current, requirement)) {
      return { resourceId: requirement.resourceId, fallbackFrom: null }
    }
  }
  const candidates = resources
    .filter((row) => row.id !== requirement.resourceId && resourceCanRun(row, requirement))
    .sort((left, right) => {
      const rank = (row: FallbackResourceRow): number => {
        if (requirement.ownerUserId && row.ownerUserId === requirement.ownerUserId && row.kind === 'local') return 0
        if (row.kind === 'local') return 1
        if (row.kind === 'vps') return 2
        return 3
      }
      return rank(left) - rank(right) || left.priority - right.priority || left.id.localeCompare(right.id)
    })
  const picked = candidates[0]
  return {
    resourceId: picked?.id ?? null,
    fallbackFrom: requirement.resourceId ?? null,
  }
}

export interface SegmentFallbackEntry {
  from: string
  to: string
  at: string
}

/** Append a fallback event to the Segment's input context without mutating it. */
export function appendFallbackEvent(
  inputContext: unknown,
  entry: SegmentFallbackEntry,
): Record<string, unknown> {
  const base = inputContext && typeof inputContext === 'object' && !Array.isArray(inputContext)
    ? { ...(inputContext as Record<string, unknown>) }
    : {}
  const existing = Array.isArray(base.fallbacks)
    ? (base.fallbacks as unknown[]).filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
    : []
  base.fallbacks = [...existing, entry]
  return base
}
