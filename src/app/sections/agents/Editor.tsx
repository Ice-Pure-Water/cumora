import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { api, type ApiModelDirectory } from '@/api/client'
import { fastModeAvailable } from '@/lib/agent-fast-mode'
import { catalogTrust, engineModelChoices, resolveModelLabel, resolveUnlistedModelOption } from '@/lib/engine-model-choices'
import { engineLabel } from '@/lib/engines'
import { useT } from '@/lib/i18n'
import { useAuth } from '@/stores/auth'
import { useComputers } from '@/stores/computers'
import { useParticipants } from '@/stores/participants'
import type { EngineId, Participant } from '@/types'
import { claimHardwareBack } from '../../hardwareBack'
import { haptic } from '../../haptics'
import { Avatar } from '../../ui/Avatar'
import { Combobox } from '../../ui/Combobox'
import { Menu, Spinner, useMenu } from '../../ui/primitives'
import { ICheck, IChevronDown, IExit, IFullscreen, IFullscreenExit, ISpark } from '../../ui/icons'
import { errorText } from '../me/parts'
import { INHERIT_ENGINE, initialEngineChoice, isFormDirty, savePlan, type LeaveGuard } from './model'
import './agents.css'

const PALETTE = [
  '#FFB088', '#FFD9D2', '#FFB7AF', '#F4B740',
  '#7C5CFF', '#A593FF', '#4FC2F4', '#41B5DC',
  '#4FC2A1', '#6EC56A', '#E9A0E9', '#FF7AB6',
]

function newRequestId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function Field({ label, action, hint, error, children }: {
  label: string
  action?: ReactNode
  hint?: ReactNode
  error?: string | null
  children: ReactNode
}) {
  return (
    <div className="nx-field">
      <div className="nx-agents-field-head">
        <span className="nx-field__label">{label}</span>
        {action}
      </div>
      {children}
      {error && <span className="nx-agents-error" role="alert">{error}</span>}
      {hint && <span className="nx-agents-hint">{hint}</span>}
    </div>
  )
}

interface Choice { key: string; label: string; icon?: ReactNode; disabled?: boolean }

function Pick({ label, value, choices, onChange }: { label: string; value: string; choices: Choice[]; onChange: (key: string) => void }) {
  const menu = useMenu()
  const current = choices.find((c) => c.key === value)
  return (
    <>
      <button
        type="button"
        className="nx-input nx-agents-pick"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={(e) => menu.toggleFrom(e.currentTarget)}
      >
        {current?.icon}
        <span className="nx-agents-pick__value">{current?.label ?? ''}</span>
        <IChevronDown />
      </button>
      <Menu
        open={menu.open}
        anchor={menu.anchor}
        onClose={menu.close}
        entries={choices.map((c) => ({
          key: c.key,
          label: c.label,
          icon: c.icon,
          disabled: c.disabled,
          detail: c.key === value ? <ICheck className="nx-agents-pick__check" /> : undefined,
          onSelect: () => { if (c.key !== value) onChange(c.key) },
        }))}
      />
    </>
  )
}

/**
 * Create (`agent` null, inside the hire dialog) or edit an agent inline inside
 * the profile sidebar's Edit tab (`inline` true). `onSaved` runs inside the
 * save, so the button spins until the roster shows the result. `guard`
 * intercepts leaving when edits are unsaved and asks inline in the footer
 * instead of opening a dialog.
 */
export function AgentEditor({ agent, inline = false, onCancel, onSaved, onOffboarded, guard }: {
  agent: Participant | null
  inline?: boolean
  onCancel: () => void
  onSaved: (id: string) => Promise<void>
  onOffboarded?: () => Promise<void>
  guard?: MutableRefObject<LeaveGuard | null>
}) {
  const t = useT()
  const editing = agent !== null
  const [name, setName] = useState(agent?.name ?? '')
  const [role, setRole] = useState(agent?.role ?? '')
  const [systemPrompt, setSystemPrompt] = useState(agent?.systemPrompt ?? '')
  const [bio, setBio] = useState(agent?.bio ?? '')
  const [tools, setTools] = useState(agent?.tools?.join(', ') || 'bash')
  const [skills, setSkills] = useState(agent?.skills?.join(', ') || '')
  const [whoCanAsk, setWhoCanAsk] = useState(agent?.whoCanAsk ?? 'everyone')
  const [maxConcurrentSegments, setMaxConcurrentSegments] = useState(String(agent?.maxConcurrentSegments ?? 4))
  const [quietPolicy, setQuietPolicy] = useState(agent?.quietPolicy ?? 'normal')
  const [mcpServers, setMcpServers] = useState<NonNullable<import("@/api/client").AgentInput["mcpServers"]>>(agent?.mcpServers ?? [])
  const [avatarBg, setAvatarBg] = useState(agent?.avatarBg ?? PALETTE[0])
  const [avatarUrl, setAvatarUrl] = useState<string | null>(agent?.avatarUrl ?? null)
  const [providerProfile, setProviderProfile] = useState(agent?.providerProfile ?? '')
  const [model, setModel] = useState(agent?.model ?? '')
  const [fastModel, setFastModel] = useState(agent?.fastModel ?? '')
  const [serverDirectory, setServerDirectory] = useState<ApiModelDirectory | null>(null)
  const [nativeFastMode, setNativeFastMode] = useState(agent?.nativeFastMode ?? false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [painting, setPainting] = useState(false)
  const [paintErr, setPaintErr] = useState<string | null>(null)
  const [expandedStyle, setExpandedStyle] = useState(false)
  const [touchedName, setTouchedName] = useState(false)
  const [touchedStyle, setTouchedStyle] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null)
  const [firingConfirm, setFiringConfirm] = useState(false)
  const [firing, setFiring] = useState(false)
  const [fireError, setFireError] = useState<string | null>(null)
  const [requestId] = useState(newRequestId)
  const fireRef = useRef<HTMLDivElement>(null)
  const edit = <V,>(set: (v: V) => void) => (v: V) => {
    setPendingLeave(null)
    set(v)
  }

  const computersById = useComputers((s) => s.byId)
  const computers = useMemo(() => Object.values(computersById)
    .sort((a, b) => (a.kind === 'server' ? 0 : 1) - (b.kind === 'server' ? 0 : 1) || a.name.localeCompare(b.name)), [computersById])
  const defaultComputerId = undefined
  const [computerId, setComputerId] = useState(agent?.computerId ?? defaultComputerId ?? '')
  const [engineChoice, setEngineChoice] = useState(() => initialEngineChoice(agent, agent?.computerId ? computersById[agent.computerId] : undefined))
  const engineTouched = useRef(false)
  // Legacy Computer assignment stays read-only during the migration. A Bot's
  // execution preference comes from the Resource Catalog: the user's own
  // online local Computer first, then any online local/VPS Computer, then the
  // Server Resource. The editor never changes where a Bot is placed.
  const legacySelected = computerId ? computersById[computerId] : undefined
  const localCandidates = computers.filter((c) => c.kind !== 'server' && c.status === 'online')
  const serverComputer = computers.find((c) => c.kind === 'server')
  const preferenceHost = legacySelected ?? localCandidates[0] ?? serverComputer
  const engineChoicesList = [...new Set(['managed', ...localCandidates.flatMap((c) => c.availableEngines)])] as EngineId[]
  const advertised: EngineId[] = preferenceHost?.availableEngines.length
    ? preferenceHost.availableEngines
    : (engineChoicesList.includes('codex') ? ['codex'] : engineChoicesList)
  const engineId = (engineChoice !== INHERIT_ENGINE ? engineChoice : (engineChoicesList.includes('managed') && !localCandidates.length ? 'managed' : advertised[0] ?? 'claude')) as EngineId
  // The model catalog follows the selected engine, not the legacy placement:
  // Server models for the managed engine, a detected local catalog otherwise.
  const isByoa = engineId !== 'managed'
  const catalogHost = engineId === 'managed' ? serverComputer : (localCandidates.find((c) => c.availableEngines.includes(engineId)) ?? localCandidates[0])
  const detected = catalogHost?.detectedEngines?.find((e) => e.id === engineId)
  const profiles = detected?.providerProfiles ?? []
  const profile = profiles.find((p) => p.id === providerProfile)
  const catalog = providerProfile ? {
    models: [], defaultModel: profile?.model, defaultFastModel: profile?.fastModel,
    supportsCustom: true, fastModelScope: 'agent' as const, stale: false,
  } : detected?.modelCatalog
  const engineDefaults = providerProfile ? undefined : catalogHost?.engineDefaults?.[engineId]
  const trust = isByoa ? catalogTrust(catalog) : 'missing'
  const showFastMode = isByoa && (engineId === 'codex' || engineId === 'claude')
  const fastModeSupported = fastModeAvailable({ engine: engineId, model, engineDefault: engineDefaults?.model, catalog })
  const custom = catalog?.supportsCustom !== false
  const choices = (tier: 'big' | 'small') => {
    const options = engineModelChoices(catalog, tier, {
      follow: t(tier === 'big' ? 'agent.followEngineDefault' : 'agent.followSmallBrainDefault'),
      recommended: t('agent.recommended'),
      localDefault: (m) => t('agent.modelLocalDefault', { model: m }),
    })
    const pinned = tier === 'big' ? engineDefaults?.model : engineDefaults?.fastModel
    const pinnedLabel = pinned ? resolveModelLabel(catalog, pinned) : null
    return pinnedLabel ? [{ ...options[0], hint: pinnedLabel }, ...options.slice(1)] : options
  }
  const serverModelOptions = serverDirectory ? [
    ...(serverDirectory.models.agent ? [{ value: serverDirectory.models.agent, label: serverDirectory.models.agent, hint: t('agent.serverDefaultModel') }] : []),
    ...serverDirectory.catalogModels.map((id) => ({ value: id, label: id })),
    ...serverDirectory.combinations.map((entry) => ({
      value: `combo:${entry.id}`,
      label: t('agent.modelCombinationOption', { name: entry.name }),
      hint: entry.models.agent,
    })),
  ].filter((option, index, all) => all.findIndex((item) => item.value === option.value) === index) : []
  const catalogNotice = engineId === 'managed'
    ? serverDirectory?.configured ? t('agent.modelHintServerDirectory') : t('agent.modelHintServerUnconfigured')
    : !isByoa ? null
    : catalog?.stale ? t('agent.modelCatalogStale')
      : trust === 'guessed' ? t('agent.modelCatalogGuessed')
        : trust === 'unverified' ? t('agent.modelCatalogUnverified')
          : null

  const dirty = useMemo(() => isFormDirty(agent, {
    name, role, systemPrompt, bio, tools, skills, whoCanAsk, maxConcurrentSegments, quietPolicy, mcpServers, avatarBg, avatarUrl, model, fastModel, providerProfile, engineChoice, computerId,
    nativeFastMode,
  }, computersById, defaultComputerId), [
    agent, name, role, systemPrompt, bio, tools, skills, whoCanAsk, maxConcurrentSegments, quietPolicy, mcpServers, avatarBg, avatarUrl, model, fastModel, providerProfile, engineChoice, computerId,
    nativeFastMode, computersById, defaultComputerId,
  ])

  const requestLeave = useCallback<LeaveGuard>((proceed) => {
    if (busy || firing) return
    if (!dirty) {
      setPendingLeave(null)
      proceed()
      return
    }
    setPendingLeave(() => proceed)
  }, [busy, firing, dirty])

  useEffect(() => { void useComputers.getState().refresh() }, [])
  useEffect(() => {
    if (!serverComputer) {
      setServerDirectory(null)
      return
    }
    let live = true
    void api.getModelDirectory().then((directory) => { if (live) setServerDirectory(directory) }).catch(() => { if (live) setServerDirectory(null) })
    return () => { live = false }
  }, [serverComputer?.id])
  useEffect(() => {
    if (!agent || engineTouched.current) return
    const host = agent.computerId ? computersById[agent.computerId] : undefined
    if (host) setEngineChoice(initialEngineChoice(agent, host))
  }, [agent, computersById])
  useEffect(() => {
    if (computerId || !defaultComputerId) return
    setComputerId(defaultComputerId)
    setEngineChoice(INHERIT_ENGINE)
  }, [defaultComputerId, computerId])
  useEffect(() => {
    if (!guard) return
    guard.current = requestLeave
    return () => { guard.current = null }
  }, [guard, requestLeave])
  useEffect(() => {
    if (!dirty) setPendingLeave(null)
  }, [dirty])
  useEffect(() => {
    if (!inline) return
    return claimHardwareBack(() => {
      if (busy || firing) return true
      if (firingConfirm) {
        setFiringConfirm(false)
        setFireError(null)
        return true
      }
      if (!dirty) return false
      setPendingLeave(() => onCancel)
      return true
    })
  }, [inline, busy, firing, firingConfirm, dirty, onCancel])
  useEffect(() => {
    if (firingConfirm) fireRef.current?.scrollIntoView({ block: 'nearest' })
  }, [firingConfirm])

  const clearModelPins = () => {
    setModel('')
    setFastModel('')
    setNativeFastMode(false)
  }
  const changeEngine = (choice: string) => {
    if (choice === engineChoice) return
    setPendingLeave(null)
    engineTouched.current = true
    setEngineChoice(choice)
    setProviderProfile('')
    clearModelPins()
  }
  const changeProvider = (id: string) => {
    setPendingLeave(null)
    setProviderProfile(id)
    if (id) { engineTouched.current = true; setEngineChoice('claude') }
    clearModelPins()
  }

  const nameValid = name.trim().length > 0
  const styleValid = systemPrompt.trim().length > 0
  const nameError = (touchedName || attempted) && !nameValid ? t('agent.nameRequired') : null
  const styleError = (touchedStyle || attempted) && !styleValid ? t('agent.styleRequired') : null
  const canSubmit = nameValid && styleValid && (!editing || dirty)

  const submit = async () => {
    setAttempted(true)
    if (!nameValid || !styleValid) return
    if (editing && !dirty) return
    setErr(null)
    setPendingLeave(null)
    setBusy(true)
    try {
      const plan = savePlan(agent, {
        name, role, systemPrompt, bio, tools, skills, whoCanAsk, maxConcurrentSegments, quietPolicy, mcpServers, avatarBg, avatarUrl, model, fastModel, providerProfile, engineChoice, computerId,
        nativeFastMode: showFastMode && fastModeSupported && nativeFastMode,
      }, computersById, undefined, requestId)
      const rejected = (engine: EngineId) => new Error(t('agent.enginePinRejected', { engine: engineLabel(engine) }))
      let id: string
      if (plan.kind === 'create') {
        const created = await api.createAgent(plan.input)
        id = created.id
        if (plan.pin && created.engine !== plan.pin) throw rejected(plan.pin)
      } else {
        id = plan.id
        await api.updateAgent(id, plan.update)
        // A Bot is not bound to a Computer. Engine/Model preferences are stored
        // with the profile; Task execution selects a Resource at runtime from
        // the preconfigured Resource Catalog, never a fixed host.
      }
      haptic('success')
      await onSaved(id)
    } catch (e) {
      haptic('error')
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const paint = async () => {
    if (!agent || !nameValid || !styleValid) return
    setPaintErr(null)
    setPainting(true)
    try {
      await api.updateAgent(agent.id, { name, role, systemPrompt, bio, avatarBg })
      const r = await api.generateAgentAvatar(agent.id)
      setAvatarUrl(r.url)
      await useParticipants.getState().refresh()
      haptic('success')
    } catch (e) {
      haptic('error')
      setPaintErr(errorText(e))
    } finally {
      setPainting(false)
    }
  }

  const confirmFire = async () => {
    if (!agent) return
    setFiring(true)
    setFireError(null)
    try {
      await api.offboardAgent(agent.id)
      haptic('success')
      await onOffboarded?.()
    } catch (e) {
      haptic('error')
      setFireError(errorText(e))
    } finally {
      setFiring(false)
    }
  }

  const draft = {
    ...agent,
    id: agent?.id ?? 'new',
    kind: 'agent',
    name,
    initial: (name || agent?.id || '?').charAt(0).toUpperCase(),
    avatarBg,
    avatarUrl,
    status: 'avail',
  } as Participant

  return (
    <form
      className={inline ? 'nx-agents-editor nx-agents-editor--inline' : 'nx-agents-editor'}
      onSubmit={(e) => { e.preventDefault(); void submit() }}
    >
      <div className="nx-agents-editor__body nx-scroll">
        <div className="nx-agents-look">
          <Avatar p={draft} size={56} />
          <span className="nx-agents-look__text">
            <b>{t('agent.aiPortraitLabel')}</b>
            <span className="nx-agents-hint">
              {painting
                ? t('agent.composingPortrait', { name: name || t('agent.composingPortraitFallback') })
                : editing ? t('agent.aiPortraitHintEdit') : t('agent.aiPortraitHintNew')}
            </span>
            {editing && (
              <span className="nx-agents-look__acts">
                <button
                  type="button"
                  className="nx-btn nx-btn--outline nx-btn--sm"
                  disabled={painting || busy || firing || !nameValid || !styleValid}
                  aria-busy={painting || undefined}
                  onClick={() => void paint()}
                >
                  {painting ? <Spinner /> : <ISpark />}
                  {avatarUrl ? t('agent.regenerate') : t('agent.generateAi')}
                </button>
                {avatarUrl && !painting && (
                  <button type="button" className="nx-btn nx-btn--sm" disabled={busy || firing} onClick={() => edit(setAvatarUrl)(null)}>
                    {t('agent.clearPortrait')}
                  </button>
                )}
              </span>
            )}
            {paintErr && <span className="nx-agents-error" role="alert">{paintErr}</span>}
          </span>
        </div>
        <Field label={t('agent.avatarColorLabel')} hint={t('agent.avatarColorHint')}>
          <div className="nx-agents-swatches">
            {PALETTE.map((c) => (
              <button key={c} type="button" className="nx-agents-swatch" aria-label={c} aria-pressed={avatarBg === c} onClick={() => edit(setAvatarBg)(c)}>
                <span style={{ background: c }} />
              </button>
            ))}
          </div>
        </Field>
        <div className="nx-agents-two">
          <Field label={t('agent.nameLabel')} hint={t('agent.nameHint')} error={nameError}>
            <input
              className="nx-input"
              aria-label={t('agent.nameLabel')}
              aria-invalid={nameError ? true : undefined}
              value={name}
              placeholder={t('agent.namePh')}
              onBlur={() => setTouchedName(true)}
              onChange={(e) => { setTouchedName(true); edit(setName)(e.target.value) }}
            />
          </Field>
          <Field label={t('agent.roleLabel')} hint={t('agent.roleHint')}>
            <input
              className="nx-input"
              aria-label={t('agent.roleLabel')}
              value={role}
              placeholder={t('agent.rolePh')}
              onChange={(e) => edit(setRole)(e.target.value)}
            />
          </Field>
        </div>
        <Field
          label={t('agent.styleLabel')}
          hint={t('agent.styleHint')}
          error={styleError}
          action={inline ? (
            <button
              type="button"
              className="nx-agents-expand"
              aria-pressed={expandedStyle}
              onClick={() => setExpandedStyle((v) => !v)}
            >
              {expandedStyle ? <IFullscreenExit /> : <IFullscreen />}
              {t(expandedStyle ? 'agent.compactPrompt' : 'agent.expandPrompt')}
            </button>
          ) : undefined}
        >
          <textarea
            className="nx-input nx-agents-style nx-scroll"
            data-expanded={expandedStyle || undefined}
            aria-label={t('agent.styleLabel')}
            aria-invalid={styleError ? true : undefined}
            rows={inline ? 7 : 5}
            value={systemPrompt}
            placeholder={t('agent.stylePh')}
            onBlur={() => setTouchedStyle(true)}
            onChange={(e) => { setTouchedStyle(true); edit(setSystemPrompt)(e.target.value) }}
          />
        </Field>
        <Field label={t('agent.bioLabel')} hint={t('agent.bioHint')}>
          <textarea
            className="nx-input nx-agents-bio nx-scroll"
            aria-label={t('agent.bioLabel')}
            rows={2}
            value={bio}
            placeholder={t('agent.bioPh')}
            onChange={(e) => edit(setBio)(e.target.value)}
          />
        </Field>
        <Field label={t('agent.toolsLabel')} hint={t('agent.toolsHint')}>
          <input
            className="nx-input nx-mono"
            aria-label={t('agent.toolsLabel')}
            value={tools}
            placeholder="bash, files, browser"
            onChange={(e) => edit(setTools)(e.target.value)}
          />
        </Field>
        <Field label={t('agent.skillsLabel')} hint={t('agent.skillsHint')}>
          <input
            className="nx-input nx-mono"
            aria-label={t('agent.skillsLabel')}
            value={skills}
            placeholder="review, testing, data-analysis"
            onChange={(e) => edit(setSkills)(e.target.value)}
          />
        </Field>
        <Field label={t('agent.whoCanAskLabel')} hint={t('agent.whoCanAskHint')}>
          <Pick
            label={t('agent.whoCanAskLabel')}
            value={whoCanAsk}
            onChange={edit(setWhoCanAsk)}
            choices={[
              { key: 'everyone', label: t('agent.whoCanAskEveryone') },
              { key: 'admins', label: t('agent.whoCanAskAdmins') },
              { key: 'owner', label: t('agent.whoCanAskOwner') },
            ]}
          />
        </Field>
        <Field label={t('agent.maxConcurrentSegmentsLabel')} hint={t('agent.maxConcurrentSegmentsHint')}>
          <input
            className="nx-input nx-mono"
            type="number"
            min={1}
            max={16}
            aria-label={t('agent.maxConcurrentSegmentsLabel')}
            value={maxConcurrentSegments}
            onChange={(e) => edit(setMaxConcurrentSegments)(e.target.value)}
          />
        </Field>
        <Field label={t('agent.quietPolicyLabel')} hint={t('agent.quietPolicyHint')}>
          <Pick
            label={t('agent.quietPolicyLabel')}
            value={quietPolicy}
            onChange={edit(setQuietPolicy)}
            choices={[
              { key: 'normal', label: t('agent.quietPolicyNormal') },
              { key: 'quiet', label: t('agent.quietPolicyQuiet') },
              { key: 'paused', label: t('agent.quietPolicyPaused') },
            ]}
          />
        </Field>
        <Field label={t('agent.mcpServersLabel')} hint={t('agent.mcpServersHint')}>
          <div className="nx-agents-mcp">
            {mcpServers.map((server, index) => {
              const transport = server.transport === 'stdio' ? 'stdio' : 'http'
              const setName = (value: string) => {
                const next = [...mcpServers]
                next[index] = { ...server, name: value }
                setMcpServers(next)
              }
              const setUrl = (value: string) => {
                const next = [...mcpServers]
                next[index] = { ...server, url: value }
                setMcpServers(next)
              }
              const setCommand = (value: string) => {
                const next = [...mcpServers]
                next[index] = { ...server, command: value }
                setMcpServers(next)
              }
              const setArgs = (value: string) => {
                const next = [...mcpServers]
                next[index] = { ...server, args: value.split(/\s+/).filter(Boolean) }
                setMcpServers(next)
              }
              const toggle = () => {
                const next = [...mcpServers]
                next[index] = { ...server, enabled: server.enabled === false }
                setMcpServers(next)
              }
              const remove = () => setMcpServers(mcpServers.filter((_, i) => i !== index))
              const secrets = transport === 'http' ? (server.headerNames as string[] | undefined) : (server.envNames as string[] | undefined)
              return (
                <div key={String(server.id)} className="nx-agents-mcp__row">
                  <div className="nx-agents-two">
                    <input
                      className="nx-input"
                      aria-label={t('agent.mcpServersName')}
                      placeholder={t('agent.mcpServersName')}
                      value={typeof server.name === 'string' ? server.name : ''}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <select
                      className="nx-input"
                      aria-label={t('agent.mcpServersTransport')}
                      value={transport}
                      onChange={(e) => setMcpServers(mcpServers.map((entry, i) => i === index
                        ? { ...entry, transport: e.target.value as 'http' | 'stdio', ...(e.target.value === 'http' ? { url: '', command: undefined, args: undefined } : { command: '', args: [], url: undefined }) }
                        : entry))}
                    >
                      <option value="http">HTTP</option>
                      <option value="stdio">stdio</option>
                    </select>
                  </div>
                  {transport === 'http' ? (
                    <input
                      className="nx-input nx-mono"
                      aria-label={t('agent.mcpServersUrl')}
                      placeholder="https://mcp.example.com"
                      value={typeof server.url === 'string' ? server.url : ''}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  ) : (
                    <>
                      <input
                        className="nx-input nx-mono"
                        aria-label={t('agent.mcpServersCommand')}
                        placeholder="/usr/local/bin/mcp-server"
                        value={typeof server.command === 'string' ? server.command : ''}
                        onChange={(e) => setCommand(e.target.value)}
                      />
                      <input
                        className="nx-input nx-mono"
                        aria-label={t('agent.mcpServersArgs')}
                        placeholder="--config /etc/mcp.json"
                        value={Array.isArray(server.args) ? server.args.join(' ') : ''}
                        onChange={(e) => setArgs(e.target.value)}
                      />
                    </>
                  )}
                  <div className="nx-agents-mcp__row-foot">
                    <label className="nx-agents-check">
                      <input type="checkbox" checked={server.enabled !== false} onChange={toggle} />
                      <span className="nx-agents-check__text">{t('agent.mcpServersEnabled')}</span>
                    </label>
                    {secrets && secrets.length > 0 && <span className="nx-agents-hint nx-mono">{secrets.join(', ')}</span>}
                    <button type="button" className="nx-btn nx-btn--sm nx-btn--outline" onClick={remove}>
                      {t('agent.mcpServersRemove')}
                    </button>
                  </div>
                </div>
              )
            })}
            <div className="nx-agents-mcp__add">
              <button
                type="button"
                className="nx-btn nx-btn--sm"
                onClick={() => setMcpServers([...mcpServers, {
                  id: `mcp-${Date.now().toString(36)}`, name: '', transport: 'http', url: '', enabled: true,
                }])}
              >
                + HTTP
              </button>
              <button
                type="button"
                className="nx-btn nx-btn--sm"
                onClick={() => setMcpServers([...mcpServers, {
                  id: `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: '', transport: 'stdio', command: '', args: [], enabled: true,
                }])}
              >
                + stdio
              </button>
            </div>
          </div>
        </Field>
        <Field label={t('agent.engineLabel')} hint={t('agent.enginePreferenceHint')}>
          <Pick
            label={t('agent.engineLabel')}
            value={engineChoice !== INHERIT_ENGINE ? engineChoice : (isByoa ? advertised[0] ?? '' : 'managed')}
            onChange={changeEngine}
            choices={[
              ...(isByoa ? [{ key: INHERIT_ENGINE, label: t('agent.engineInherit', { engine: engineLabel(advertised[0]) }) }] : []),
              ...engineChoicesList.map((id) => ({ key: id, label: engineLabel(id) })),
            ]}
          />
        </Field>
        {isByoa && engineId === 'claude' && (profiles.length > 0 || providerProfile) && (
          <Field label={t('agent.providerLabel')} hint={t('agent.providerHint')}>
            <Pick
              label={t('agent.providerLabel')}
              value={providerProfile}
              onChange={changeProvider}
              choices={[
                { key: '', label: t('agent.providerDefault') },
                ...profiles.map((p) => ({ key: p.id, label: p.label })),
                ...(providerProfile && !profile ? [{ key: providerProfile, label: t('agent.providerMissing', { id: providerProfile }), disabled: true }] : []),
              ]}
            />
          </Field>
        )}
        <Field
          label={isByoa ? t('agent.modelLabelByoa') : t('agent.modelLabel')}
          hint={isByoa ? [t('agent.modelHintByoaCatalog'), catalogNotice].filter(Boolean).join(' ') : t('agent.modelHintCloud')}
        >
          {isByoa || engineId === 'managed' ? (
            <Combobox
              label={t(isByoa ? 'agent.modelLabelByoa' : 'agent.modelLabel')}
              value={model}
              onChange={edit(setModel)}
              options={isByoa ? choices('big') : serverModelOptions}
              searchPlaceholder={t('agent.searchModels')}
              allowCustom
              customLabel={(m) => t('agent.useCustomModel', { model: m })}
              unlistedOption={(m) => resolveUnlistedModelOption(catalog, m)}
            />
          ) : (
            <input className="nx-input nx-mono" aria-label={t('agent.modelLabel')} value={model} placeholder={t('agent.defaultPh')} spellCheck={false} onChange={(e) => edit(setModel)(e.target.value)} />
          )}
        </Field>
        {showFastMode && (
          <label className="nx-agents-check">
            <input
              type="checkbox"
              checked={fastModeSupported && nativeFastMode}
              disabled={!fastModeSupported}
              onChange={(e) => edit(setNativeFastMode)(e.target.checked)}
            />
            <span className="nx-agents-check__text">
              <span>{t('agent.nativeFastModeLabel')}</span>
              <span className="nx-agents-hint">
                {fastModeSupported
                  ? t(engineId === 'claude' ? 'agent.nativeFastModeClaudeHint' : 'agent.nativeFastModeCodexHint')
                  : t(engineId === 'claude' ? 'agent.nativeFastModeClaudeUnsupported' : 'agent.nativeFastModeUnsupported')}
              </span>
            </span>
          </label>
        )}
        {isByoa && (!catalog || catalog.fastModelScope === 'agent') && (
          <Field label={t('agent.fastLabelByoa')} hint={[t('agent.fastHintByoaCatalog'), catalogNotice].filter(Boolean).join(' ')}>
            <Combobox
              label={t('agent.fastLabelByoa')}
              value={fastModel}
              onChange={edit(setFastModel)}
              options={choices('small')}
              searchPlaceholder={t('agent.searchModels')}
              allowCustom={custom}
              customLabel={(m) => t('agent.useCustomModel', { model: m })}
              unlistedOption={(m) => resolveUnlistedModelOption(catalog, m)}
            />
          </Field>
        )}
        {err && <p className="nx-agents-error" role="alert">{err}</p>}
        {editing && inline && (
          <div className="nx-agents-danger">
            {firingConfirm ? (
              <div ref={fireRef} className="nx-agents-danger-confirm" role="region" aria-label={t('agents.offboardTitle', { name: agent.name })}>
                <b className="nx-agents-danger-confirm__title">{t('agents.offboardTitle', { name: agent.name })}</b>
                <p className="nx-agents-danger-confirm__body">{t('agents.offboardBody1', { name: agent.name })}</p>
                <p className="nx-agents-danger-confirm__body nx-agents-quiet">{t('agents.offboardBody2')}</p>
                {fireError && <p className="nx-agents-error" role="alert">{fireError}</p>}
                <div className="nx-agents-danger-confirm__actions">
                  <button
                    type="button"
                    className="nx-btn nx-btn--outline nx-btn--sm"
                    disabled={firing}
                    onClick={() => { setFiringConfirm(false); setFireError(null) }}
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="nx-btn nx-confirm__go nx-btn--sm"
                    disabled={firing}
                    aria-busy={firing || undefined}
                    onClick={() => void confirmFire()}
                  >
                    {firing && <Spinner />}
                    {t('agents.offboard', { name: agent.name })}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="nx-btn nx-btn--danger nx-btn--block nx-agents-offboard"
                disabled={busy}
                onClick={() => { setFireError(null); setFiringConfirm(true) }}
              >
                <IExit />
                {t('agents.offboard', { name: agent.name })}
              </button>
            )}
          </div>
        )}
      </div>
      {pendingLeave ? (
        <div className="nx-agents-editor__foot nx-agents-editor__foot--discard" role="alert">
          <span className="nx-agents-editor__discard-text">{t('agents.discard')}</span>
          <div className="nx-agents-editor__discard-acts">
            <button type="button" className="nx-btn nx-btn--outline nx-btn--sm" onClick={() => setPendingLeave(null)}>
              {t('agents.keepEditing')}
            </button>
            <button
              type="button"
              className="nx-btn nx-confirm__go nx-btn--sm"
              onClick={() => {
                const proceed = pendingLeave
                setPendingLeave(null)
                proceed()
              }}
            >
              {t('agents.discardAction')}
            </button>
          </div>
        </div>
      ) : (
        <div className="nx-agents-editor__foot">
          <button type="button" className="nx-btn nx-btn--outline" disabled={busy || firing} onClick={() => requestLeave(onCancel)}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="nx-btn nx-btn--primary" disabled={busy || firing || !canSubmit} aria-busy={busy || undefined}>
            {busy && <Spinner />}
            {editing ? t('agent.saveChanges') : t('agent.createAgent')}
          </button>
        </div>
      )}
    </form>
  )
}
