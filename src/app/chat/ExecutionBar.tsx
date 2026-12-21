import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { api } from '@/api/client'
import { useT } from '@/lib/i18n'
import type { Conversation } from '@/types'
import { useParticipants } from '@/stores/participants'
import type { TaskExecutionPlan, TaskExecutionProfile } from '../../../shared/task-execution'

interface ExecutionEngine {
  id: string
  label: string
  resource: 'server' | 'local'
  computerId?: string
  serverId?: string
  models: Array<{ id: string; label: string }>
}

function firstProfile(agentId: string, engines: ExecutionEngine[]): TaskExecutionProfile {
  const engine = engines[0]
  return { botId: agentId, resourceId: engine?.computerId ? `computer:${engine.computerId}` : engine?.serverId ? `server:${engine.serverId}` : undefined, engine: engine?.id, model: engine?.models[0]?.id }
}

export function ExecutionBar({
  conversation,
  onChange,
}: {
  conversation: Conversation
  onChange: (plan: TaskExecutionPlan | null) => void
}) {
  const t = useT()
  const [engines, setEngines] = useState<ExecutionEngine[]>([])
  const [profiles, setProfiles] = useState<TaskExecutionProfile[]>([])
  const [activeBot, setActiveBot] = useState<string>('')
  const lastPlan = useRef('')
  const agents = useParticipants(useShallow((state) => conversation.members
    .map((id) => state.byId[id])
    .filter((participant) => participant?.kind === 'agent' && !participant.departedAt)
    .map((participant) => participant!.id)))
  const agentKey = agents.join(',')

  useEffect(() => {
    let live = true
    void api.listExecutionResources(conversation.id).then((data) => {
      if (!live) return
      setEngines(data.engines)
      setProfiles((current) => current.length > 0 ? current : agents.map((id) => firstProfile(id, data.engines)))
      setActiveBot((current) => current || agents[0] || '')
    }).catch(() => {
      if (live) { setEngines([]); setProfiles([]) }
    })
    return () => { live = false }
  }, [conversation.id, agentKey])

  useEffect(() => {
    const next = profiles.length > 0 ? { profiles } : null
    const serialized = next ? JSON.stringify(next) : ''
    if (serialized === lastPlan.current) return
    lastPlan.current = serialized
    onChange(next)
  }, [profiles, onChange])

  const active = profiles.find((profile) => profile.botId === activeBot) ?? profiles[0]
  const selectedEngine = engines.find((engine) => engine.id === active?.engine)
  const updateProfile = (botId: string, update: Partial<TaskExecutionProfile>) => {
    setProfiles((current) => current.map((profile) => profile.botId === botId ? { ...profile, ...update } : profile))
  }
  const selectEngine = (botId: string, engineId: string) => {
    const engine = engines.find((entry) => entry.id === engineId)
    updateProfile(botId, { engine: engineId, resourceId: engine?.computerId ? `computer:${engine.computerId}` : engine?.serverId ? `server:${engine.serverId}` : undefined, model: engine?.models[0]?.id })
  }

  if (engines.length === 0 || profiles.length === 0) return null

  return (
    <div className="nx-execution-bar" aria-label={t('execution.title')}>
      {profiles.length > 1 && (
        <div className="nx-execution-bar__bots" role="tablist" aria-label={t('execution.bots')}>
          {profiles.map((profile) => (
            <button
              key={profile.botId}
              type="button"
              role="tab"
              aria-selected={profile.botId === active?.botId}
              onClick={() => setActiveBot(profile.botId)}
            >
              @{profile.botId}
            </button>
          ))}
        </div>
      )}
      <div className="nx-execution-bar__controls">
        <span className="nx-execution-bar__label">{t('execution.label')}</span>
        <select
          className="nx-input nx-execution-bar__select"
          value={active?.engine ?? ''}
          aria-label={t('execution.engine')}
          onChange={(event) => active && selectEngine(active.botId, event.target.value)}
        >
          {engines.map((engine) => <option key={engine.id} value={engine.id}>{engine.label}</option>)}
        </select>
        <select
          className="nx-input nx-execution-bar__select nx-mono"
          value={active?.model ?? ''}
          aria-label={t('execution.model')}
          onChange={(event) => active && updateProfile(active.botId, { model: event.target.value })}
        >
          {(selectedEngine?.models ?? []).map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
        </select>
      </div>
      {profiles.length > 1 && (
        <span className="nx-execution-bar__hint">{t('execution.groupHint')}</span>
      )}
    </div>
  )
}
