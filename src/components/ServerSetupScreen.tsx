import { useEffect, useState } from 'react'
import { isDevApiProxyTarget, setServerOrigin } from '@/api/client'
import type { LocalDependencyState, LocalDependencyProbe } from '@/lib/runtime'
import { useT } from '@/lib/i18n'
import {
  connectServer,
  DEFAULT_LOCAL_SERVER_ORIGIN,
  inferServerSetupMode,
  normalizeServerOrigin,
} from '@/lib/server-setup'
import { CloudLogo } from './Avatar'
import { WindowDragStrip } from './WindowDragStrip'

type SetupChoice = 'create' | 'join'
type CreateMethod = 'oneclick' | 'guided'
type GuidedStep = 'postgres' | 'redis' | 'server'
type CheckState = 'idle' | 'checking' | 'error'

type ServerSetupError =
  | 'invalid-url' | 'server-unavailable' | 'server-timeout' | 'server-unreachable' | 'dependency-auth-failed'
  | 'database-settings-required' | 'database-name-required' | 'database-auth-failed' | 'database-create-failed'
  | 'admin-email-required' | 'dependency-must-be-local' | 'dependency-unreachable' | 'dependency-install-unsupported'
  | 'homebrew-not-found' | 'dependency-install-failed' | 'dependency-start-failed' | 'dependency-start-timeout'
  | 'server-runtime-not-packaged' | 'local-server-process-unavailable' | 'port-in-use' | 'migration-failed' | 'migration-timeout'
  | 'server-start-timeout' | 'server-process-failed' | 'invalid-port' | 'invalid-server-config'

const KNOWN_SETUP_ERRORS = new Set<ServerSetupError>([
  'invalid-url', 'server-unavailable', 'server-timeout', 'server-unreachable', 'dependency-auth-failed',
  'database-settings-required', 'database-name-required', 'database-auth-failed', 'database-create-failed',
  'admin-email-required', 'dependency-must-be-local', 'dependency-unreachable', 'dependency-install-unsupported',
  'homebrew-not-found', 'dependency-install-failed', 'dependency-start-failed', 'dependency-start-timeout',
  'server-runtime-not-packaged', 'local-server-process-unavailable', 'port-in-use', 'migration-failed', 'migration-timeout',
  'server-start-timeout', 'server-process-failed', 'invalid-port', 'invalid-server-config',
])

function statusLabelKey(status: LocalDependencyState['status'] | 'created' | 'installed' | 'error') {
  switch (status) {
    case 'ready': return 'auth.setupProbeReady' as const
    case 'created': return 'auth.setupProbeCreated' as const
    case 'installed': return 'auth.setupProbeInstalled' as const
    case 'database-missing': return 'auth.setupProbeDatabaseMissing' as const
    case 'auth-failed': return 'auth.setupProbeAuthFailed' as const
    case 'not-local': return 'auth.setupProbeNotLocal' as const
    case 'invalid': return 'auth.setupProbeInvalid' as const
    case 'unreachable': return 'auth.setupProbeUnreachable' as const
    default: return 'auth.setupProbeFailed' as const
  }
}

function setupErrorKey(code: string | undefined): ServerSetupError {
  return code && KNOWN_SETUP_ERRORS.has(code as ServerSetupError)
    ? code as ServerSetupError
    : 'server-unreachable'
}

function statusTone(status: LocalDependencyState['status'] | 'created' | 'installed' | 'error'): string {
  if (status === 'ready' || status === 'created' || status === 'installed') return 'text-[#287a4d]'
  if (status === 'database-missing') return 'text-skype-deep'
  return 'text-coral-deep'
}

export function ServerSetupScreen() {
  const t = useT()
  const configured = typeof localStorage !== 'undefined' ? localStorage.getItem('cumora.serverUrl') : null
  const [choice, setChoice] = useState<SetupChoice>(() => {
    return configured && inferServerSetupMode(configured) === 'remote' ? 'join' : 'create'
  })
  const [createMethod, setCreateMethod] = useState<CreateMethod>('oneclick')
  const [origin, setOrigin] = useState(() => configured || DEFAULT_LOCAL_SERVER_ORIGIN)
  const serverBridge = typeof window !== 'undefined' ? window.cumora?.server : undefined
  const [databaseUrl, setDatabaseUrl] = useState('')
  const [redisUrl, setRedisUrl] = useState('redis://localhost:6379')
  const [adminEmail, setAdminEmail] = useState('')
  const [port, setPort] = useState(5181)
  const [autoStart, setAutoStart] = useState(true)
  const [checkState, setCheckState] = useState<CheckState>('idle')
  const [error, setError] = useState<ServerSetupError | null>(null)
  const [busy, setBusy] = useState(false)
  const [guidedStep, setGuidedStep] = useState<GuidedStep>('postgres')
  const [postgres, setPostgres] = useState<LocalDependencyState | null>(null)
  const [redis, setRedis] = useState<LocalDependencyState | null>(null)
  const [serverReady, setServerReady] = useState<{ origin: string; managed: boolean } | null>(null)

  useEffect(() => {
    if (!serverBridge) return
    void serverBridge.defaults().then((defaults) => {
      setDatabaseUrl(defaults.databaseUrl)
      setRedisUrl(defaults.redisUrl)
      setAdminEmail(defaults.adminEmail)
      setPort(defaults.port)
      setAutoStart(defaults.autoStart)
    }).catch(() => { /* input remains editable with documented defaults */ })
  }, [serverBridge])

  function selectChoice(next: SetupChoice) {
    setChoice(next)
    setCreateMethod('oneclick')
    setOrigin(next === 'join' ? '' : DEFAULT_LOCAL_SERVER_ORIGIN)
    setCheckState('idle')
    setError(null)
    setGuidedStep('postgres')
    setPostgres(null)
    setRedis(null)
    setServerReady(null)
  }

  function selectCreateMethod(next: CreateMethod) {
    setCreateMethod(next)
    setError(null)
    setGuidedStep('postgres')
    setPostgres(null)
    setRedis(null)
    setServerReady(null)
  }

  async function finishConnection(mode: 'local' | 'remote', serverOrigin: string, name?: string) {
    const normalized = normalizeServerOrigin(serverOrigin)
    const useDevProxy = mode === 'local' && isDevApiProxyTarget(normalized)
    await connectServer({
      mode,
      origin: normalized,
      healthOrigin: useDevProxy ? '' : normalized,
      name: name || (mode === 'local' ? t('auth.setupLocalTitle') : normalized),
    })
    await setServerOrigin(useDevProxy ? null : normalized)
    location.reload()
  }

  async function connectJoin() {
    if (busy) return
    setBusy(true)
    setCheckState('checking')
    setError(null)
    try {
      const normalized = normalizeServerOrigin(origin)
      await finishConnection('remote', normalized, normalized)
    } catch (cause) {
      setCheckState('error')
      setError(setupErrorKey(cause instanceof Error ? cause.message : undefined))
    } finally {
      setBusy(false)
    }
  }

  async function connectCreateWebFallback() {
    if (busy) return
    setBusy(true)
    setCheckState('checking')
    setError(null)
    try {
      const normalized = normalizeServerOrigin(origin)
      await finishConnection('local', normalized, t('auth.setupLocalTitle'))
    } catch (cause) {
      setCheckState('error')
      setError(setupErrorKey(cause instanceof Error ? cause.message : undefined))
    } finally {
      setBusy(false)
    }
  }

  async function oneClickInstall() {
    if (!serverBridge || busy) return
    setBusy(true)
    setError(null)
    try {
      const started = await serverBridge.start({
        databaseUrl,
        redisUrl,
        adminEmail,
        port,
        autoStart,
        installPostgres: true,
        installRedis: true,
      })
      if (!started.ok) throw new Error(started.code || 'server-unreachable')
      const targetOrigin = started.origin || `http://127.0.0.1:${port}`
      await finishConnection('local', targetOrigin, t('auth.setupLocalTitle'))
    } catch (cause) {
      setError(setupErrorKey(cause instanceof Error ? cause.message : undefined))
    } finally {
      setBusy(false)
    }
  }

  async function probeGuidedDependency(kind: 'postgres' | 'redis') {
    if (!serverBridge || busy) return
    setBusy(true)
    setError(null)
    try {
      const result: LocalDependencyProbe = await serverBridge.probe({ databaseUrl, redisUrl })
      if (kind === 'postgres') setPostgres(result.postgres)
      else setRedis(result.redis)
    } catch (cause) {
      setError(setupErrorKey(cause instanceof Error ? cause.message : undefined))
    } finally {
      setBusy(false)
    }
  }

  async function initializeGuidedDependency(kind: 'postgres' | 'redis', install: boolean) {
    if (!serverBridge || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await serverBridge.ensureDependency({
        kind,
        databaseUrl,
        redisUrl,
        installPostgres: kind === 'postgres' && install,
        installRedis: kind === 'redis' && install,
      })
      const next: LocalDependencyState = {
        ok: result.ok,
        status: result.status === 'created' || result.status === 'installed' ? 'ready' : result.status,
        ...(result.code ? { code: result.code } : {}),
      }
      if (kind === 'postgres') setPostgres(next)
      else setRedis(next)
      if (!result.ok) setError(setupErrorKey(result.code))
    } catch (cause) {
      setError(setupErrorKey(cause instanceof Error ? cause.message : undefined))
    } finally {
      setBusy(false)
    }
  }

  async function startGuidedServer() {
    if (!serverBridge || busy) return
    setBusy(true)
    setError(null)
    try {
      const started = await serverBridge.start({
        databaseUrl,
        redisUrl,
        adminEmail,
        port,
        autoStart,
        installPostgres: false,
        installRedis: false,
      })
      if (!started.ok) throw new Error(started.code || 'server-unreachable')
      const targetOrigin = started.origin || `http://127.0.0.1:${port}`
      await finishConnection('local', targetOrigin, t('auth.setupLocalTitle'))
    } catch (cause) {
      setError(setupErrorKey(cause instanceof Error ? cause.message : undefined))
    } finally {
      setBusy(false)
    }
  }

  function detectGuidedDependency(kind: 'postgres' | 'redis') {
    return kind === 'postgres' ? postgres : redis
  }

  function guidedDependencyDone(kind: 'postgres' | 'redis'): boolean {
    return Boolean(detectGuidedDependency(kind)?.ok)
  }

  const isLocalDependency = (value: string) => {
    try {
      const hostname = new URL(value).hostname
      return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
    } catch {
      return false
    }
  }

  const guided = (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-[11px] text-ink-400">
        {(['postgres', 'redis', 'server'] as GuidedStep[]).map((step, index) => {
          const done = step === 'postgres' ? guidedDependencyDone('postgres')
            : step === 'redis' ? guidedDependencyDone('redis')
              : Boolean(serverReady)
          const active = guidedStep === step
          return (
            <div key={step} className="flex items-center gap-2">
              {index > 0 && <span className="text-ink-200">/</span>}
              <span className={`inline-flex items-center gap-1.5 ${active ? 'text-skype-deep font-semibold' : done ? 'text-[#287a4d]' : ''}`}>
                <span className={`grid h-5 w-5 place-items-center rounded-full text-[10px] ${active ? 'bg-skype text-white' : done ? 'bg-[#e8f6ee] text-[#287a4d]' : 'bg-ink-100 text-ink-500'}`}>
                  {done && !active ? '✓' : index + 1}
                </span>
                {t(step === 'postgres' ? 'auth.setupStepPostgresShort' : step === 'redis' ? 'auth.setupStepRedisShort' : 'auth.setupStepServerShort')}
              </span>
            </div>
          )
        })}
      </div>

      {guidedStep === 'postgres' && (
        <div className="rounded-[11px] border border-ink-100 bg-cloud p-4">
          <div className="font-display text-[14px] font-semibold text-ink-900">{t('auth.setupStepPostgresTitle')}</div>
          <p className="mt-1 text-[11.5px] leading-5 text-ink-500">{t('auth.setupStepPostgresDescription')}</p>
          <label className="mt-4 block font-display text-[11px] text-ink-500">
            {t('auth.setupDatabaseUrl')}
            <input
              type="password"
              autoComplete="new-password"
              value={databaseUrl}
              onChange={(event) => { setDatabaseUrl(event.target.value); setPostgres(null); setError(null) }}
              className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
            />
          </label>
          {postgres && (
            <div className={`mt-3 text-[12px] ${statusTone(postgres.status)}`}>
              {t('auth.setupStepResult', { status: t(statusLabelKey(postgres.status)) })}
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void probeGuidedDependency('postgres')} className="h-8 rounded-[7px] border border-ink-100 bg-cloud px-3 text-[11px] font-semibold text-skype-deep disabled:opacity-50">
              {busy ? t('auth.setupProbing') : t('auth.setupStepDetect')}
            </button>
            {postgres?.status === 'database-missing' && (
              <button type="button" disabled={busy} onClick={() => void initializeGuidedDependency('postgres', false)} className="h-8 rounded-[7px] bg-skype px-3 text-[11px] font-semibold text-white disabled:opacity-50">
                {t('auth.setupStepCreateDatabase')}
              </button>
            )}
            {postgres?.status === 'unreachable' && isLocalDependency(databaseUrl) && (
              <button type="button" disabled={busy} onClick={() => void initializeGuidedDependency('postgres', true)} className="h-8 rounded-[7px] bg-skype px-3 text-[11px] font-semibold text-white disabled:opacity-50">
                {t('auth.setupStepInstallPostgres')}
              </button>
            )}
            {guidedDependencyDone('postgres') && (
              <button type="button" onClick={() => setGuidedStep('redis')} className="ml-auto h-8 rounded-[7px] border border-ink-100 bg-cloud px-3 text-[11px] font-semibold text-ink-700">
                {t('auth.setupStepNextRedis')}
              </button>
            )}
          </div>
        </div>
      )}

      {guidedStep === 'redis' && (
        <div className="rounded-[11px] border border-ink-100 bg-cloud p-4">
          <div className="font-display text-[14px] font-semibold text-ink-900">{t('auth.setupStepRedisTitle')}</div>
          <p className="mt-1 text-[11.5px] leading-5 text-ink-500">{t('auth.setupStepRedisDescription')}</p>
          <label className="mt-4 block font-display text-[11px] text-ink-500">
            {t('auth.setupRedisUrl')}
            <input
              type="password"
              autoComplete="new-password"
              value={redisUrl}
              onChange={(event) => { setRedisUrl(event.target.value); setRedis(null); setError(null) }}
              className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
            />
          </label>
          {redis && (
            <div className={`mt-3 text-[12px] ${statusTone(redis.status)}`}>
              {t('auth.setupStepResult', { status: t(statusLabelKey(redis.status)) })}
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void probeGuidedDependency('redis')} className="h-8 rounded-[7px] border border-ink-100 bg-cloud px-3 text-[11px] font-semibold text-skype-deep disabled:opacity-50">
              {busy ? t('auth.setupProbing') : t('auth.setupStepDetect')}
            </button>
            {redis?.status === 'unreachable' && isLocalDependency(redisUrl) && (
              <button type="button" disabled={busy} onClick={() => void initializeGuidedDependency('redis', true)} className="h-8 rounded-[7px] bg-skype px-3 text-[11px] font-semibold text-white disabled:opacity-50">
                {t('auth.setupStepInstallRedis')}
              </button>
            )}
            {guidedDependencyDone('redis') && (
              <button type="button" onClick={() => setGuidedStep('server')} className="ml-auto h-8 rounded-[7px] border border-ink-100 bg-cloud px-3 text-[11px] font-semibold text-ink-700">
                {t('auth.setupStepNextServer')}
              </button>
            )}
          </div>
        </div>
      )}

      {guidedStep === 'server' && (
        <div className="rounded-[11px] border border-ink-100 bg-cloud p-4">
          <div className="font-display text-[14px] font-semibold text-ink-900">{t('auth.setupStepServerTitle')}</div>
          <p className="mt-1 text-[11.5px] leading-5 text-ink-500">{t('auth.setupStepServerDescription')}</p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="font-display text-[11px] text-ink-500">
              {t('auth.setupLocalAddress')}
              <div className="mt-1 flex h-9 items-center rounded-[7px] border border-ink-100 bg-cloud px-2 font-mono text-[11px] text-ink-700">
                http://127.0.0.1:{port}
              </div>
            </label>
            <label className="font-display text-[11px] text-ink-500">
              {t('auth.setupPort')}
              <input
                type="number"
                min={1024}
                max={65535}
                value={port}
                onChange={(event) => setPort(Number(event.target.value))}
                className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
              />
            </label>
            <label className="font-display text-[11px] text-ink-500 sm:col-span-2">
              {t('auth.setupAdminEmail')}
              <input
                type="email"
                autoComplete="email"
                value={adminEmail}
                onChange={(event) => setAdminEmail(event.target.value)}
                className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
              />
            </label>
            <label className="sm:col-span-2 flex items-center gap-2 text-[11px] text-ink-500 cursor-pointer">
              <input type="checkbox" checked={autoStart} onChange={(event) => setAutoStart(event.target.checked)} />
              {t('auth.setupAutoStart')}
            </label>
          </div>
          {serverReady && (
            <div className="mt-3 text-[12px] text-[#287a4d]">
              {t('auth.setupStepResult', { status: t('auth.setupProbeReady') })}
            </div>
          )}
          <div className="mt-4 flex items-center gap-2">
            <button type="button" disabled={busy || !adminEmail.trim()} onClick={() => void startGuidedServer()} className="h-9 rounded-[8px] bg-skype px-4 text-[12px] font-semibold text-white disabled:opacity-50">
              {busy ? t('auth.setupChecking') : t('auth.setupStepStartServer')}
            </button>
            <button type="button" onClick={() => { setGuidedStep('redis'); setError(null) }} className="h-9 rounded-[8px] border border-ink-100 bg-cloud px-3 text-[11px] font-semibold text-ink-600">
              {t('auth.setupStepBack')}
            </button>
          </div>
        </div>
      )}
    </div>
  )

  return (
    <main className="fixed inset-0 overflow-y-auto" style={{ background: 'var(--paper)' }}>
      <WindowDragStrip />
      <div className="min-h-full flex flex-col items-center justify-center px-5 py-12">
        <div className="w-full max-w-[760px]">
          <header className="flex flex-col items-center text-center mb-9">
            <CloudLogo size={54} />
            <h1 className="font-display text-[24px] text-ink-900 mt-5">{t('auth.setupTitle')}</h1>
            <p className="font-display text-[13px] leading-6 text-ink-500 mt-2 max-w-[480px]">{t('auth.setupIntro')}</p>
          </header>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('auth.setupTitle')}>
            <button
              type="button"
              role="radio"
              aria-checked={choice === 'create'}
              onClick={() => selectChoice('create')}
              className={`text-left p-5 rounded-[12px] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skype ${choice === 'create' ? 'border-skype bg-white' : 'border-ink-100 bg-cloud hover:border-ink-200'}`}
            >
              <span className="block font-display text-[16px] text-ink-900">{t('auth.setupLocalTitle')}</span>
              <span className="block font-display text-[12px] leading-5 text-ink-500 mt-2">{t('auth.setupLocalDescription')}</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={choice === 'join'}
              onClick={() => selectChoice('join')}
              className={`text-left p-5 rounded-[12px] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skype ${choice === 'join' ? 'border-skype bg-white' : 'border-ink-100 bg-cloud hover:border-ink-200'}`}
            >
              <span className="block font-display text-[16px] text-ink-900">{t('auth.setupRemoteTitle')}</span>
              <span className="block font-display text-[12px] leading-5 text-ink-500 mt-2">{t('auth.setupRemoteDescription')}</span>
            </button>
          </div>

          <section className="mt-5 rounded-[12px] border border-ink-100 bg-white p-5">
            {error && (
              <p className="mb-4 rounded-[8px] bg-coral-soft px-3 py-2 font-display text-[12px] leading-5 text-coral-deep" role="alert">
                {t(`auth.setupError.${error}`)}
              </p>
            )}

            {choice === 'join' && (
              <>
                <label htmlFor="cumora-server-origin" className="block font-display text-[12px] text-ink-600 mb-2">
                  {t('auth.setupRemoteAddress')}
                </label>
                <input
                  id="cumora-server-origin"
                  type="url"
                  autoComplete="url"
                  value={origin}
                  onChange={(event) => { setOrigin(event.target.value); setCheckState('idle'); setError(null) }}
                  placeholder="https://cumora.example.com"
                  className="h-11 w-full rounded-[8px] border border-ink-100 bg-cloud px-3 text-[13px] text-ink-900 placeholder:text-ink-300 focus:border-sky2-300 focus:outline-none"
                />
                <p className="mt-2 font-display text-[11px] leading-5 text-ink-400">{t('auth.setupRemoteNote')}</p>
                <div className="mt-5 flex items-center justify-between gap-3">
                  <span className="font-display text-[11px] text-ink-400" aria-live="polite">
                    {checkState === 'checking' ? t('auth.setupChecking') : checkState === 'error' ? t('auth.setupCheckFailed') : t('auth.setupPrivacyNote')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void connectJoin()}
                    disabled={busy || !origin.trim()}
                    className="shrink-0 h-10 rounded-[8px] bg-skype px-4 font-display text-[13px] text-white hover:bg-skype-deep disabled:opacity-50"
                  >
                    {busy ? t('auth.setupChecking') : t('auth.setupConnect')}
                  </button>
                </div>
              </>
            )}

            {choice === 'create' && !serverBridge && (
              <>
                <label htmlFor="cumora-server-local-origin" className="block font-display text-[12px] text-ink-600 mb-2">
                  {t('auth.setupLocalAddress')}
                </label>
                <input
                  id="cumora-server-local-origin"
                  type="url"
                  autoComplete="url"
                  value={origin}
                  onChange={(event) => { setOrigin(event.target.value); setCheckState('idle'); setError(null) }}
                  placeholder={DEFAULT_LOCAL_SERVER_ORIGIN}
                  className="h-11 w-full rounded-[8px] border border-ink-100 bg-cloud px-3 text-[13px] text-ink-900 placeholder:text-ink-300 focus:border-sky2-300 focus:outline-none"
                />
                <p className="mt-2 font-display text-[11px] leading-5 text-ink-400">{t('auth.setupLocalNote')}</p>
                <div className="mt-5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => void connectCreateWebFallback()}
                    disabled={busy || !origin.trim()}
                    className="h-10 rounded-[8px] bg-skype px-4 font-display text-[13px] text-white hover:bg-skype-deep disabled:opacity-50"
                  >
                    {busy ? t('auth.setupChecking') : t('auth.setupConnect')}
                  </button>
                </div>
              </>
            )}

            {choice === 'create' && serverBridge && (
              <>
                <div className="inline-flex rounded-[9px] border border-ink-100 bg-cloud p-1" role="tablist" aria-label={t('auth.setupCreateMethodLabel')}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={createMethod === 'oneclick'}
                    onClick={() => selectCreateMethod('oneclick')}
                    className={`h-8 rounded-[7px] px-3 text-[11px] font-semibold transition ${createMethod === 'oneclick' ? 'bg-white text-skype-deep shadow-soft' : 'text-ink-500 hover:text-ink-800'}`}
                  >
                    {t('auth.setupCreateOneClick')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={createMethod === 'guided'}
                    onClick={() => selectCreateMethod('guided')}
                    className={`h-8 rounded-[7px] px-3 text-[11px] font-semibold transition ${createMethod === 'guided' ? 'bg-white text-skype-deep shadow-soft' : 'text-ink-500 hover:text-ink-800'}`}
                  >
                    {t('auth.setupCreateGuided')}
                  </button>
                </div>

                {createMethod === 'oneclick' && (
                  <div className="mt-4 rounded-[11px] border border-ink-100 bg-cloud p-4">
                      <div className="font-display text-[14px] font-semibold text-ink-900">{t('auth.setupOneClickTitle')}</div>
                      <p className="mt-1 text-[11.5px] leading-5 text-ink-500">{t('auth.setupOneClickDescription')}</p>
                      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="font-display text-[11px] text-ink-500">
                          {t('auth.setupDatabaseUrl')}
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={databaseUrl}
                            onChange={(event) => setDatabaseUrl(event.target.value)}
                            className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
                          />
                        </label>
                        <label className="font-display text-[11px] text-ink-500">
                          {t('auth.setupRedisUrl')}
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={redisUrl}
                            onChange={(event) => setRedisUrl(event.target.value)}
                            className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
                          />
                        </label>
                        <label className="font-display text-[11px] text-ink-500">
                          {t('auth.setupAdminEmail')}
                          <input
                            type="email"
                            autoComplete="email"
                            value={adminEmail}
                            onChange={(event) => setAdminEmail(event.target.value)}
                            className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
                          />
                        </label>
                        <label className="font-display text-[11px] text-ink-500">
                          {t('auth.setupPort')}
                          <input
                            type="number"
                            min={1024}
                            max={65535}
                            value={port}
                            onChange={(event) => setPort(Number(event.target.value))}
                            className="mt-1 h-9 w-full rounded-[7px] border border-ink-100 bg-cloud px-2 text-[11px] text-ink-900 focus:border-sky2-300 focus:outline-none"
                          />
                        </label>
                        <label className="sm:col-span-2 flex items-center gap-2 text-[11px] text-ink-500 cursor-pointer">
                          <input type="checkbox" checked={autoStart} onChange={(event) => setAutoStart(event.target.checked)} />
                          {t('auth.setupAutoStart')}
                        </label>
                      </div>
                      <p className="mt-3 text-[11px] leading-5 text-ink-400">{t('auth.setupOneClickReuseHint')}</p>
                      <div className="mt-4 flex justify-end">
                        <button
                          type="button"
                          disabled={busy || !adminEmail.trim()}
                          onClick={() => void oneClickInstall()}
                          className="h-10 rounded-[8px] bg-skype px-4 font-display text-[13px] text-white hover:bg-skype-deep disabled:opacity-50"
                        >
                          {busy ? t('auth.setupOneClickBusy') : t('auth.setupOneClickAction')}
                        </button>
                      </div>
                  </div>
                )}

                {createMethod === 'guided' && (
                  <div className="mt-4">{guided}</div>
                )}
              </>
            )}
          </section>

          <div className="mt-5 text-center">
            <button type="button" onClick={() => { location.search = '?localSpace=1' }} className="text-[11px] text-ink-400 underline underline-offset-2 hover:text-skype-deep">
              {t('auth.openLocalSpace')}
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
