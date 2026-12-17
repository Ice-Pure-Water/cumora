/**
 * Sign-in screen — email + password for self-hosted deployments.
 *
 * The OAuth buttons (Google / GitHub / GitLab / Apple) were removed from
 * this branch; a successful sign-in stores the session in the auth store
 * and AuthGate's /auth/me probe takes it from there.
 *
 * Server switcher: dev iteration constantly toggles between Local Dev
 * and custom endpoints; we surface that here (not buried in devtools)
 * because picking the server is a sign-in-time decision — the auth token
 * is per-server.
 */
import { useState } from 'react'
import { getDefaultServerOrigin, getServerOrigin, isDevApiProxyTarget, setServerOrigin } from '@/api/client'
import { connectServer, getServerConnections, getServerSetup, inferServerSetupMode, isServerSetupComplete, normalizeServerOrigin, removeServerConnection, type ServerConnection } from '@/lib/server-setup'
import { useT, type MessageKey } from '@/lib/i18n'
import { CloudLogo } from './Avatar'
import { WindowDragStrip } from './WindowDragStrip'
import { PasswordAuthForm } from './PasswordAuthForm'
import { ServerSetupScreen } from './ServerSetupScreen'

interface ServerPreset { label: string; origin: string }
const PRESETS: ServerPreset[] = [
  { label: 'Local Dev',   origin: 'http://localhost:5181' },
]
// i18n: parallel lookup so the PRESETS shape stays upstream-mergeable.
const PRESET_LABEL_KEY: Record<string, MessageKey> = {
  'Local Dev': 'auth.presetLocalDev',
}

export function AuthScreen() {
  const t = useT()
  const [picker, setPicker] = useState(false)

  if (!isServerSetupComplete()) return <ServerSetupScreen />

  return (
    <div
      className="fixed inset-0 grid place-items-center"
      style={{ background: 'var(--paper)' }}
    >
      <WindowDragStrip />
      <div className="w-[320px] flex flex-col items-center gap-8">
        <CloudLogo size={64} />
        <div className="text-center">
          <div className="font-display text-[22px] text-ink-900">{t('auth.welcome')}</div>
          <div className="font-display italic text-[13px] text-ink-400 mt-1">
            {t('auth.signInToContinue')}
          </div>
        </div>
        <div className="w-full">
          <PasswordAuthForm />
        </div>
        <ServerSwitch open={picker} onToggle={() => setPicker((v) => !v)} />
        <button type="button" onClick={() => { location.search = '?localSpace=1' }} className="-mt-6 text-[11px] text-ink-400 hover:text-skype-deep underline underline-offset-2">
          {t('auth.openLocalSpace')}
        </button>
      </div>
    </div>
  )
}

/** Currently-active server origin in human-readable form. Mirrors what
 *  api.client computed at module init. Takes the translator rather than
 *  calling the hook itself — it runs inside a component's render. */
function currentOriginLabel(t: ReturnType<typeof useT>): string {
  const origin = getServerOrigin()
  const setup = getServerSetup()
  if (setup) {
    const saved = getServerConnections().find((connection) => connection.origin === setup.origin)
    if (saved) return saved.name
    if (!origin && setup.mode === 'local') return t('auth.setupLocalTitle')
  }
  if (!origin) return t('auth.sameOrigin')
  const match = PRESETS.find((p) => p.origin === origin)
  return match ? `${match.label} · ${origin}` : origin
}

function ServerSwitch({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT()
  const [custom, setCustom] = useState('')
  const [customName, setCustomName] = useState('')
  const [connections, setConnections] = useState<ServerConnection[]>(() => getServerConnections())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = getServerOrigin()

  async function apply(origin: string | null, name?: string) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const target = origin ?? (getDefaultServerOrigin() || location.origin)
      const normalized = normalizeServerOrigin(target)
      const useDevProxy = isDevApiProxyTarget(normalized)
      const mode = inferServerSetupMode(normalized)
      if (mode === 'local' && window.cumora?.server) {
        const savedStart = await window.cumora.server.startSaved(true)
        if (!savedStart.ok && savedStart.code !== 'server-not-configured') throw new Error(savedStart.code || 'server-unreachable')
      }
      await connectServer({
        mode,
        origin: normalized,
        healthOrigin: useDevProxy ? '' : normalized,
        name: name || (mode === 'local' ? t('auth.setupLocalTitle') : normalized),
      })
      await setServerOrigin(useDevProxy ? null : origin)
      // Hard reload — module-init-time SERVER_ORIGIN is now stale, and any
      // pending fetch against the old origin would race confusingly.
      location.reload()
    } catch (cause) {
      const key = cause instanceof Error ? cause.message : 'server-unreachable'
      setError(key)
    } finally {
      setBusy(false)
    }
  }

  function removeConnection(connection: ServerConnection) {
    try {
      removeServerConnection(connection.origin)
      setConnections(getServerConnections())
      setError(null)
    } catch {
      setError('cannot-remove-active-server')
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={onToggle}
        className="text-[11px] text-ink-300 hover:text-ink-500 transition-colors font-display"
      >
        {t('auth.apiServer')}: <span className="underline decoration-dotted">{currentOriginLabel(t)}</span>
      </button>
    )
  }
  return (
    <div className="w-full border border-ink-100 rounded-[10px] p-3 bg-cloud flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <div className="text-[12px] font-display text-ink-900">{t('auth.apiServer')}</div>
        <button type="button" onClick={onToggle} className="text-[11px] text-ink-500 hover:text-ink-900">{t('common.close')}</button>
      </div>
      {connections.length > 0 && (
        <div className="flex flex-col gap-1 pt-1">
          <div className="text-[10px] text-ink-400 px-2">{t('auth.savedServers')}</div>
          {connections.map((connection) => (
            <div key={connection.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void apply(connection.origin, connection.name)}
                disabled={busy}
                className={`min-w-0 flex-1 text-left h-9 px-2 rounded-[6px] text-[12px] flex items-center justify-between gap-2 hover:bg-paper transition-colors disabled:opacity-50 ${getServerSetup()?.origin === connection.origin ? 'bg-paper' : ''}`}
              >
                <span className="font-display text-ink-900 truncate">{connection.name}</span>
                <span className="text-[10px] text-ink-500 truncate">{connection.origin}</span>
              </button>
              {getServerSetup()?.origin !== connection.origin && (
                <button type="button" onClick={() => removeConnection(connection)} disabled={busy} className="h-8 px-2 text-[10px] text-ink-400 hover:text-red-600 disabled:opacity-50">{t('auth.removeServer')}</button>
              )}
            </div>
          ))}
        </div>
      )}
      {PRESETS.map((p) => (
        <button
          key={p.origin}
          type="button"
          onClick={() => void apply(p.origin)}
          disabled={busy}
          className={`text-left h-9 px-2 rounded-[6px] text-[12px] flex items-center justify-between hover:bg-paper transition-colors disabled:opacity-50 ${current === p.origin ? 'bg-paper' : ''}`}
        >
          <span className="font-display text-ink-900">{PRESET_LABEL_KEY[p.label] ? t(PRESET_LABEL_KEY[p.label]) : p.label}</span>
          <span className="text-[10px] text-ink-500">{p.origin}</span>
        </button>
      ))}
      <div className="flex items-stretch gap-2 pt-1">
        <input
          type="text"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          placeholder={t('auth.connectionName')}
          className="w-[110px] h-9 px-2 rounded-[6px] border border-ink-100 bg-paper text-ink-900 placeholder:text-ink-300 text-[11px] focus:outline-none focus:border-sky2-300"
        />
        <input
          type="url"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder="https://your-server"
          className="flex-1 h-9 px-2 rounded-[6px] border border-ink-100 bg-paper text-ink-900 placeholder:text-ink-300 text-[12px] focus:outline-none focus:border-sky2-300"
        />
        <button
          type="button"
          disabled={busy || !custom.trim()}
          onClick={() => void apply(custom.trim(), customName.trim() || undefined)}
          className="h-9 px-3 rounded-[6px] bg-skype hover:bg-skype-deep text-white text-[12px] disabled:opacity-40"
        >
          {t('common.use')}
        </button>
      </div>
      {error && (
        <div className="text-[11px] text-red-600" role="alert">
          {t(`auth.setupError.${error === 'invalid-url' || error === 'server-unavailable' || error === 'server-timeout' || error === 'cannot-remove-active-server' ? error : 'server-unreachable'}`)}
        </div>
      )}
      {current && (
        <button
          type="button"
          onClick={() => void apply(null)}
          disabled={busy}
          className="text-[11px] text-ink-500 hover:text-ink-900 self-start disabled:opacity-50"
        >
          {t('auth.clearOverride')}
        </button>
      )}
    </div>
  )
}
