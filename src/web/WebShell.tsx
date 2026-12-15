/**
 * WebShell — the entire UI surface that ships on `app.*` hostnames. Cumora
 * is a desktop-first product, so the web client is intentionally minimal:
 * it signs a user in with email + password and hands the session off to the
 * desktop app via the `cumora://` deep link. Nothing else — no chat, no
 * admin, no in-browser fallback.
 *
 * App.tsx routes here when `isWebAppHost` is true. Authenticated visitors
 * see <WebHandoff> (auto-fires the deep link); unauthenticated visitors
 * see <WebLanding> (password sign-in + an "I already have the app" CTA).
 */
import { useEffect } from 'react'
import { api } from '@/api/client'
import { useAuth } from '@/stores/auth'
import { AuthGate } from '@/components/AuthGate'
import { useT } from '@/lib/i18n'
import { CloudLogo } from '@/components/Avatar'
import { GetDesktopAppLink } from '@/components/GetDesktopAppLink'
import { PasswordAuthForm } from '@/components/PasswordAuthForm'

function tryDeepLink(url: string) {
  // Same-tab nav triggers the OS protocol handler when registered. If the
  // scheme isn't registered the browser silently does nothing (no "site
  // can't be reached" page), which is the desired UX — the user just
  // stays on this page and clicks Download.
  try { location.href = url } catch { /* swallow */ }
}

function buildAuthDeepLink(token: string, companyId: string | null): string {
  const frag = new URLSearchParams()
  frag.set('token', token)
  if (companyId) frag.set('companyId', companyId)
  return `cumora://auth#${frag.toString()}`
}

export function WebShell() {
  return (
    <AuthGate unauthFallback={<WebLanding />}>
      <WebHandoff />
    </AuthGate>
  )
}

/** Signed-in handoff screen. Auto-fires the cumora:// deep link once on
 *  mount; the manual button is a re-arm in case the browser swallowed
 *  the first attempt (e.g. user was tabbed away). */
function WebHandoff() {
  const t = useT()
  const token = useAuth((s) => s.token)
  const companyId = useAuth((s) => s.activeCompanyId)
  const clear = useAuth((s) => s.clear)

  useEffect(() => {
    if (!token) return
    tryDeepLink(buildAuthDeepLink(token, companyId))
  }, [token, companyId])

  const openApp = () => {
    if (!token) return
    tryDeepLink(buildAuthDeepLink(token, companyId))
  }

  const signOut = async () => {
    try { await api.authLogout() } catch { /* swallow */ }
    clear()
  }

  return (
    <div
      className="fixed inset-0 grid place-items-center"
      style={{ background: 'var(--paper)' }}
    >
      <div className="w-[360px] flex flex-col items-center gap-7 text-center">
        <CloudLogo size={64} />
        <div className="space-y-1">
          <div className="font-display text-[22px] text-ink-900">{t('web.signedIn')}</div>
          <div className="font-display italic text-[13px] text-ink-400">
            {t('web.openingDesktop')}
          </div>
        </div>
        <div className="w-full flex flex-col gap-2.5">
          <button
            type="button"
            onClick={openApp}
            className="w-full py-3 rounded-[12px] text-[14px] font-semibold text-white transition"
            style={{
              background: 'var(--skype)',
              boxShadow: '0 6px 16px -4px rgba(0, 168, 240, 0.5)',
            }}
          >{t('web.openDesktop')}</button>
          <GetDesktopAppLink variant="button-secondary" />
          <button
            type="button"
            onClick={() => void signOut()}
            className="text-[12px] text-ink-400 hover:text-ink-700 transition font-display italic mt-1"
          >{t('web.signOut')}</button>
        </div>
        <div className="text-[11px] text-ink-300 font-display italic">
          {t('web.onlyDesktopNote')}
        </div>
      </div>
    </div>
  )
}

/** Unauthenticated landing — email + password form followed by the
 *  desktop hand-off call to action. */
function WebLanding() {
  const t = useT()
  const approvedEntry = new URLSearchParams(location.search).has('approved')

  return (
    <div
      className="fixed inset-0 grid place-items-center"
      style={{ background: 'var(--paper)' }}
    >
      <div className="w-[360px] flex flex-col items-center gap-7">
        <CloudLogo size={64} />
        <div className="text-center space-y-1">
          <div className="font-display text-[22px] text-ink-900">{t('web.desktopApp')}</div>
          <div className="font-display italic text-[13px] text-ink-400">
            {t('web.desktopAppSub')}
          </div>
        </div>
        <div className="w-full">
          <PasswordAuthForm />
        </div>
        <div className="w-full flex items-center gap-3 text-[11px] text-ink-300 font-display italic">
          <div className="flex-1 h-px bg-ink-100" />
          {t('web.or')}
          <div className="flex-1 h-px bg-ink-100" />
        </div>
        <div className="w-full flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => tryDeepLink('cumora://open')}
            className="w-full py-3 rounded-[12px] text-[14px] font-semibold text-ink-700 transition"
            style={{ background: 'var(--cloud)', border: '1px solid var(--ink-100)' }}
          >{t('web.openDesktop')}</button>
          <GetDesktopAppLink
            variant="button-secondary"
            gateBypass={approvedEntry}
            className="w-full py-2.5 rounded-[12px] text-[12.5px] font-semibold text-ink-500 transition text-center hover:text-ink-700"
            style={{}}
          />
        </div>
      </div>
    </div>
  )
}
