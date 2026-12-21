export interface TaskExecutionProfile {
  botId: string
  resourceId?: string
  engine?: string
  model?: string
}

export interface TaskExecutionPlan {
  profiles: TaskExecutionProfile[]
  rememberForConversation?: boolean
}

export function normalizeTaskExecutionPlan(value: unknown): TaskExecutionPlan | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as { profiles?: unknown; rememberForConversation?: unknown }
  if (!Array.isArray(raw.profiles) || raw.profiles.length > 20) return null
  const profiles = raw.profiles.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const row = entry as Record<string, unknown>
    if (typeof row.botId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(row.botId)) return []
    const profile: TaskExecutionProfile = { botId: row.botId }
    for (const key of ['resourceId', 'engine', 'model'] as const) {
      if (row[key] !== undefined) {
        if (typeof row[key] !== 'string' || row[key].length === 0 || row[key].length > 256 || /[\x00-\x1f\x7f]/.test(row[key])) return []
        profile[key] = row[key]
      }
    }
    return [profile]
  })
  if (profiles.length !== raw.profiles.length || profiles.length === 0) return null
  return {
    profiles,
    ...(raw.rememberForConversation === true ? { rememberForConversation: true } : {}),
  }
}
