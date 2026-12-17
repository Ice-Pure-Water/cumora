/**
 * AuthGate — wraps the entire app and decides whether to show the
 * sign-in screen or the real UI based on the auth store.
 *
 * Two responsibilities:
 *   1. On first mount, consume a `#token=...&companyId=...` fragment if
 *      one is present (the OAuth callback redirected us back with it).
 *      Persist the session, then scrub the URL so a reload doesn't
 *      re-arm the fragment.
 *   2. Probe /auth/me with the persisted token; if the token is valid
 *      the app loads, otherwise we fall through to AuthScreen.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { api, setServerOrigin } from '@/api/client'
import { clearServerSetup, getServerSetup } from '@/lib/server-setup'
import { useAuth } from '@/stores/auth'
import { isElectron } from '@/lib/runtime'
import { AuthScreen } from './AuthScreen'
import { WindowDragStrip } from './WindowDragStrip'
import { CloudLogo } from './Avatar'
import { useT } from '@/lib/i18n'
import { PersonalWorkspaceView } from '@/desktop/PersonalWorkspaceView'

interface AuthGateProps {
  children: ReactNode
  /** Override the "no token" rendering. The invite-accept flow uses this
   *  so an unauthenticated visitor sees the invitation card (with sign-in
   *  buttons embedded) instead of the bare login screen. */
  unauthFallback?: ReactNode
}

interface CarriedSession { token: string; companyId: string | null }

/** Pull a fresh OAuth token out of `location.hash`. Returns null if the
 *  fragment is empty or has no token. On success, scrubs the fragment so
 *  the token never lingers in the browser address bar. */
function consumeOAuthFragment(): CarriedSession | null {
  const hash = location.hash.replace(/^#/, '')
  if (!hash) return null
  const params = new URLSearchParams(hash)
  const token = params.get('token')
  if (!token) return null
  const companyId = params.get('companyId')
  // Replace the URL without ?#... so refresh/reopen doesn't re-process.
  history.replaceState(null, '', location.pathname + location.search)
  return { token, companyId }
}


function LocalServerRecoveryScreen({ error, onUseAnotherServer }: { error: string; onUseAnotherServer: () => void }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [currentError, setCurrentError] = useState(error)

  async function retry() {
    const server = window.cumora?.server
    if (!server || busy) return
    setBusy(true)
    try {
      const result = await server.startSaved(true)
      if (result.ok) { location.reload(); return }
      setCurrentError(result.code || 'server-unreachable')
    } catch {
      setCurrentError('server-unreachable')
    } finally {
      setBusy(false)
    }
  }

  const known = new Set([
    'database-settings-required', 'admin-email-required', 'dependency-must-be-local', 'dependency-unreachable',
    'server-runtime-not-packaged', 'local-server-process-unavailable', 'port-in-use', 'migration-failed',
    'migration-timeout', 'server-start-timeout', 'server-process-failed', 'invalid-port',
    'server-not-configured', 'server-unreachable',
  ])
  const messageKey = known.has(currentError) ? `auth.setupError.${currentError}` : 'auth.setupError.server-unreachable'

  return (
    <main className="fixed inset-0 grid place-items-center px-5" style={{ background: 'var(--paper)' }}>
      <WindowDragStrip />
      <div className="w-full max-w-[380px] flex flex-col items-center text-center">
        <CloudLogo size={54} />
        <h1 className="font-display text-[21px] text-ink-900 mt-5">{t('auth.localServerRecoveryTitle')}</h1>
        <p className="font-display text-[12px] leading-5 text-ink-500 mt-2">{t(messageKey as Parameters<typeof t>[0])}</p>
        <button type="button" onClick={() => void retry()} disabled={busy} className="mt-6 h-10 px-4 rounded-[8px] bg-skype text-white text-[12px] font-semibold disabled:opacity-50">
          {busy ? t('auth.setupChecking') : t('auth.localServerRetry')}
        </button>
        <button type="button" onClick={() => { location.search = '?localSpace=1' }} className="mt-3 text-[11px] text-ink-500 hover:text-skype-deep underline underline-offset-2">
          {t('auth.openLocalSpace')}
        </button>
        <button type="button" onClick={onUseAnotherServer} className="mt-3 text-[11px] text-ink-500 hover:text-skype-deep underline underline-offset-2">
          {t('auth.localServerUseAnother')}
        </button>
      </div>
    </main>
  )
}

export function AuthGate({ children, unauthFallback }: AuthGateProps) {
  const token = useAuth((s) => s.token)
  const ready = useAuth((s) => s.ready)
  const setSession = useAuth((s) => s.setSession)
  const setMe = useAuth((s) => s.setMe)
  const setServerCapabilities = useAuth((s) => s.setServerCapabilities)
  const clear = useAuth((s) => s.clear)
  const markReady = useAuth((s) => s.markReady)
  const [localServerError, setLocalServerError] = useState<string | null>(null)

  // Run-once: consume the OAuth fragment before the probe effect sees
  // `token` and decides what to do. useState init runs synchronously
  // before any effect, so the auth store has the new token in time.
  useState(() => {
    const carried = consumeOAuthFragment()
    if (carried) {
      // setMe runs on the /auth/me probe right below. For now just plant
      // a placeholder user so setSession's WS-reconnect call has a valid
      // token; the probe will fill in the rest.
      setSession(carried.token, { id: '', email: '', name: '' }, carried.companyId)
    }
    return null
  })

  useEffect(() => {
    let cancelled = false
    if (!token) { setLocalServerError(null); markReady(); return }
    void (async () => {
      setLocalServerError(null)
      const setup = getServerSetup()
      const localServer = isElectron && setup?.mode === 'local' ? window.cumora?.server : undefined
      if (localServer && setup) {
        try {
          const status = await localServer.status(setup.origin)
          if (status.mode !== 'running') {
            const started = await localServer.startSaved()
            if (!started.ok) {
              if (!cancelled) {
                setLocalServerError(started.code || 'server-unreachable')
                markReady()
              }
              return
            }
          }
        } catch (error) {
          if (!cancelled) {
            setLocalServerError(error instanceof Error ? error.message : 'server-unreachable')
            markReady()
          }
          return
        }
      }
      try {
        const r = await api.authMe()
        if (cancelled) return
        setMe(r.user, r.companies, r.activeCompanyId)
        setServerCapabilities(r.serverCapabilities)
        markReady()
      } catch {
        // A stopped local Server does not prove the saved session is invalid.
        // Keep the token until the user can restart it or choose another Server.
        if (!cancelled && localServer) {
          setLocalServerError('server-unreachable')
          markReady()
        } else if (!cancelled) clear()
      }
    })()
    return () => { cancelled = true }
  }, [token, setMe, setServerCapabilities, clear, markReady])

  // Electron-only: listen for OAuth tokens forwarded by the main
  // process. The user clicked "Continue with Google" → we opened the
  // system browser → provider redirected through our server to
  // http://127.0.0.1:47823/auth/done → loopback page POSTed the
  // parsed fragment to /auth/token → main IPC'd here. Plant the
  // session and trip the /auth/me probe by setting token.
  useEffect(() => {
    if (!isElectron || !window.cumora?.auth) return
    const off = window.cumora.auth.onToken(({ token: t, companyId }) => {
      if (!t) return
      setSession(t, { id: '', email: '', name: '' }, companyId)
    })
    return off
  }, [setSession])

  // Native (iOS / Android): when the SFSafariViewController flow
  // completes, lib/native.ts plants the token fragment on our location
  // and fires `cumora:oauth-token`. Consume it the same way as the
  // top-of-mount `consumeOAuthFragment` so AuthGate's existing probe
  // logic picks up the new token.
  useEffect(() => {
    const handler = () => {
      const carried = consumeOAuthFragment()
      if (!carried) return
      setSession(carried.token, { id: '', email: '', name: '' }, carried.companyId)
    }
    window.addEventListener('cumora:oauth-token', handler)
    return () => window.removeEventListener('cumora:oauth-token', handler)
  }, [setSession])

  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('localSpace') === '1') {
    return <PersonalWorkspaceView standalone />
  }

  if (localServerError && isElectron) {
    return <LocalServerRecoveryScreen error={localServerError} onUseAnotherServer={async () => {
      clearServerSetup()
      await setServerOrigin(null)
      location.reload()
    }} />
  }

  if (!ready) {
    // Brief loading flash while we probe — keeps the app from flashing
    // login → main on a valid token reload.
    return (
      <div
        className="fixed inset-0 grid place-items-center text-ink-300 font-display italic text-[13px]"
        style={{ background: 'var(--paper)' }}
      ><WindowDragStrip />loading…</div>
    )
  }

  if (!token) return <>{unauthFallback ?? <AuthScreen />}</>
  return <>{children}</>
}
