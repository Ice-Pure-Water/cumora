/**
 * InviteAcceptScreen — the invite landing page. In self-hosted single-server
 * mode the invitation joins a Server; in hosted mode it joins a workspace.
 * Renders when the URL carries an invite token via either:
 *   • path:   /invite/<token>           (web)
 *   • hash:   #invite=<token>           (electron deep link)
 *   • query:  ?invite=<token>           (legacy fallback)
 *
 * Flow:
 *   1. On mount, parse the token from the URL and call previewInvitation —
 *      unauthenticated callers learn the Server/workspace name + inviter before they sign in.
 *   2. If not signed in: show the email + password form (the same one
 *      AuthScreen uses). Registering through it with this invite token
 *      skips creating a personal workspace; once the session is stored the
 *      preview reloads and the invite auto-accepts.
 *   3. Once signed in, show a Server/workspace join CTA. On click, POST the
 *      accept endpoint, append the internal tenant to the auth store, and
 *      refresh the conversation shell for the newly joined Server/workspace.
 *
 * Edge cases the preview surface:
 *   • revoked / expired / consumed — terminal, show explainer.
 *   • wrong_email — the signed-in account's email doesn't match the
 *     locked-to email. Tell the user to sign out and sign in with the
 *     right account.
 *   • already_member — they already belong; just route them in.
 *   • not_found — bad link.
 */
import { useCallback, useEffect, useState, useRef } from 'react'
import { api, type ApiInvitationPreview } from '@/api/client'
import { useAuth } from '@/stores/auth'
import { isElectron, isWebAppHost } from '@/lib/runtime'
import { useT } from '@/lib/i18n'
import { CloudLogo } from './Avatar'
import { GetDesktopAppLink } from './GetDesktopAppLink'
import { WindowDragStrip } from './WindowDragStrip'
import { PasswordAuthForm } from './PasswordAuthForm'

const INVITE_TOKEN_KEY = 'cumora.pending-invite'

/** Look at the URL (path / hash / query) for an invite token. Returns
 *  the token + a no-op cleanup that scrubs it from the URL so a refresh
 *  doesn't trip the same handler again. The token is stashed in
 *  localStorage before scrubbing so the OAuth round-trip can pick it
 *  back up on return. */
export function consumeInviteFromUrl(): { token: string; clear: () => void } | null {
  const url = new URL(window.location.href)
  const pathMatch = url.pathname.match(/^\/invite\/([^/?#]+)\/?$/)
  if (pathMatch) {
    const token = decodeURIComponent(pathMatch[1])
    const clear = () => {
      // Drop the /invite/<token> prefix while preserving any query / hash
      // that was on the URL.
      const nextUrl = `${url.origin}/${url.search}${url.hash}`
      try { history.replaceState(null, '', nextUrl) } catch { /* swallow */ }
    }
    return { token, clear }
  }
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''))
  const fromHash = hashParams.get('invite')
  if (fromHash) {
    const token = decodeURIComponent(fromHash)
    const clear = () => {
      hashParams.delete('invite')
      const remaining = hashParams.toString()
      const nextUrl = `${url.origin}${url.pathname}${url.search}${remaining ? '#' + remaining : ''}`
      try { history.replaceState(null, '', nextUrl) } catch { /* swallow */ }
    }
    return { token, clear }
  }
  const fromQuery = url.searchParams.get('invite')
  if (fromQuery) {
    const token = decodeURIComponent(fromQuery)
    const clear = () => {
      url.searchParams.delete('invite')
      const nextUrl = `${url.origin}${url.pathname}${url.searchParams.toString() ? '?' + url.searchParams.toString() : ''}${url.hash}`
      try { history.replaceState(null, '', nextUrl) } catch { /* swallow */ }
    }
    return { token, clear }
  }
  return null
}

/** Persist a pending invite token across sign-in / reloads. Kept for the
 *  desktop deep-link flow where the app reopens straight on /invite/<token>. */
export function stashPendingInvite(token: string): void {
  try { localStorage.setItem(INVITE_TOKEN_KEY, token) } catch { /* swallow */ }
}

export function getPendingInvite(): string | null {
  try { return localStorage.getItem(INVITE_TOKEN_KEY) } catch { return null }
}

export function clearPendingInvite(): void {
  try { localStorage.removeItem(INVITE_TOKEN_KEY) } catch { /* swallow */ }
}

interface Props {
  token: string
  onDone: () => void
}

export function InviteAcceptScreen({ token, onDone }: Props) {
  const t = useT()
  const token_ = token
  const tokenUserId = useAuth((s) => s.user?.id ?? null)
  const tokenStr = useAuth((s) => s.token)
  const setMe = useAuth((s) => s.setMe)
  const setServerCapabilities = useAuth((s) => s.setServerCapabilities)
  const setActive = useAuth((s) => s.setActiveCompany)
  const companies = useAuth((s) => s.companies)
  const user = useAuth((s) => s.user)

  const [preview, setPreview] = useState<ApiInvitationPreview | null>(null)
  const [previewErr, setPreviewErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [acceptErr, setAcceptErr] = useState<string | null>(null)
  // After a successful accept in the WEB build, we stop on a success
  // screen with "Open in Cumora app" + "Download" CTAs instead of
  // dropping the user straight into the SPA. The desktop app skips
  // this — they're already in the app, so we route them in.
  const [joinedCompany, setJoinedCompany] = useState<{ id: string; name: string; slug: string } | null>(null)

  const loadPreview = useCallback(async () => {
    setPreviewErr(null)
    try {
      const r = await api.previewInvitation(token_)
      setPreview(r)
    } catch (e) {
      setPreviewErr(e instanceof Error ? e.message : String(e))
    }
  }, [token_])

  useEffect(() => { void loadPreview() }, [loadPreview, tokenStr])

  const accept = useCallback(async () => {
    setBusy(true); setAcceptErr(null)
    try {
      const r = await api.acceptInvitation(token_)
      // Refresh /auth/me so the companies list (used by the switcher) gets
      // the freshly-joined workspace without a manual reload.
      try {
        const me = await api.authMe()
        setMe(me.user, me.companies, r.company.id)
        setServerCapabilities(me.serverCapabilities)
      } catch {
        // Fallback — surgically append + switch with what we already have.
        const existing = companies.find((c) => c.id === r.company.id)
        if (!existing) {
          // Minimal augmentation — re-fetching authMe is the normal path,
          // but if THAT fails we still want the user to land in the new
          // company. Mutate via setActiveCompany after a manual reload of
          // companies via listCompanies as a last resort.
          const list = await api.listCompanies().catch(() => null)
          if (list && user) setMe(user, list.map((c) => ({
            id: c.id, name: c.name, slug: c.slug, role: c.role,
          })), r.company.id)
        } else {
          setActive(r.company.id)
        }
      }
      clearPendingInvite()
      if (isElectron) {
        // Already in the app — drop straight into the workspace, no
        // success interstitial needed.
        onDone()
      } else {
        // Web flow: park on the success screen so the user can choose
        // between continuing in the browser, opening the desktop app via
        // deep link, or downloading it. Auto-routing into the SPA was
        // the wrong default — most invitees probably want the native app.
        setJoinedCompany({ id: r.company.id, name: r.company.name, slug: r.company.slug })
      }
    } catch (e) {
      setAcceptErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [token_, setMe, setServerCapabilities, setActive, companies, user, onDone])

  // Auto-accept the moment we have a session AND the preview is `valid`.
  // Saves a redundant click when the user just signed in to redeem the
  // invite — the page goes preview → busy → into the workspace fluidly.
  //
  // Fires at most ONCE per token. The only guard used to be `joinedCompany`,
  // which is set on success — so a REFUSED accept re-fired forever: the catch
  // sets acceptErr, `finally` puts `busy` back to false, `preview.status` is
  // still 'valid' and `joinedCompany` is still null, which is exactly the
  // condition to run again. The refusals are not hypothetical; the free-plan
  // seat and agent caps return 403 here and loadInvitation does not pre-check
  // them, so the first invite past the cap hammered the endpoint and the user
  // only ever saw "Joining…" — the error text below never got a frame to
  // itself. The manual button stays available for a deliberate retry.
  const autoAcceptedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!tokenStr) return
    if (preview?.status !== 'valid') return
    if (busy) return
    if (joinedCompany) return  // already redeemed — don't re-POST in a loop
    if (autoAcceptedFor.current === tokenStr) return  // tried once; the rest is the user's call
    autoAcceptedFor.current = tokenStr
    void accept()
  }, [tokenStr, preview, busy, accept, joinedCompany])

  const inv = preview?.invitation
  const singleServerMode = preview?.singleServerMode === true
  const companyName = inv?.company.name ?? 'Cumora Server'
  const inviter = inv?.inviterName ?? 'Someone'
  const signedIn = !!tokenStr && !!tokenUserId

  return (
    <div className="fixed inset-0 grid place-items-center p-6" style={{ background: 'var(--paper)' }}>
      <WindowDragStrip />
      <div
        className="w-full max-w-[420px] rounded-[18px] p-8 flex flex-col items-center gap-6"
        style={{
          background: 'white',
          border: '1px solid var(--ink-100)',
          boxShadow: '0 30px 60px -30px rgba(10, 30, 60, 0.20), 0 0 0 1px rgba(0, 80, 140, 0.04)',
        }}
      >
        <CloudLogo size={56} />

        {joinedCompany && (
          <JoinedSuccessBlock
            companyName={joinedCompany.name}
            singleServerMode={singleServerMode}
            onContinueInBrowser={() => { setJoinedCompany(null); onDone() }}
          />
        )}

        {!joinedCompany && previewErr && (
          <ErrorBlock
            title={t('inviteAccept.couldntLoadTitle')}
            body={previewErr}
            onDismiss={() => { clearPendingInvite(); onDone() }}
          />
        )}

        {!joinedCompany && !preview && !previewErr && (
          <div className="text-[13px] text-ink-400 italic font-display">{t('inviteAccept.checking')}</div>
        )}

        {!joinedCompany && preview && preview.status === 'not_found' && (
          <ErrorBlock
            title={t('inviteAccept.linkBrokenTitle')}
            body={t('inviteAccept.linkBrokenBody')}
            onDismiss={() => { clearPendingInvite(); onDone() }}
          />
        )}

        {!joinedCompany && preview && preview.status === 'revoked' && (
          <ErrorBlock
            title={t('inviteAccept.revokedTitle')}
            body={t(singleServerMode ? 'server.inviteRevokedBody' : 'inviteAccept.revokedBody', { name: companyName })}
            onDismiss={() => { clearPendingInvite(); onDone() }}
          />
        )}

        {!joinedCompany && preview && preview.status === 'expired' && (
          <ErrorBlock
            title={t('inviteAccept.expiredTitle')}
            body={t(singleServerMode ? 'server.inviteExpiredBody' : 'inviteAccept.expiredBody', { name: companyName })}
            onDismiss={() => { clearPendingInvite(); onDone() }}
          />
        )}

        {!joinedCompany && preview && preview.status === 'consumed' && (
          <ErrorBlock
            title={t('inviteAccept.usedTitle')}
            body={t(singleServerMode ? 'server.inviteUsedBody' : 'inviteAccept.usedBody', { name: companyName })}
            onDismiss={() => { clearPendingInvite(); onDone() }}
          />
        )}

        {!joinedCompany && preview && preview.status === 'wrong_email' && inv && (
          <div className="flex flex-col items-center gap-4 text-center">
            <h1 className="font-display text-[20px] text-ink-900">{t('inviteAccept.wrongAccount')}</h1>
            <p className="text-[13px] text-ink-500 font-display italic leading-relaxed">
              {t(singleServerMode ? 'server.inviteWrongAccountBody' : 'inviteAccept.wrongAccountBody', {
                company: companyName,
                email: inv.email ?? '',
                current: user?.email ?? '',
              })}
            </p>
            <button
              type="button"
              onClick={() => { useAuth.getState().clear() }}
              className="px-4 py-2 rounded-[10px] text-[13px] font-semibold transition"
              style={{ background: 'var(--ink-700)', color: 'white' }}
            >{t('inviteAccept.signOut')}</button>
          </div>
        )}

        {!joinedCompany && preview && preview.status === 'already_member' && (
          <AlreadyMemberBlock
            companyName={companyName}
            singleServerMode={singleServerMode}
            onSwitchInBrowser={() => {
              if (inv) setActive(inv.company.id)
              clearPendingInvite()
              onDone()
            }}
          />
        )}

        {!joinedCompany && preview && preview.status === 'valid' && inv && (
          <div className="flex flex-col items-center gap-5 text-center w-full">
            <div className="space-y-1">
              <div className="text-[12.5px] text-ink-400 font-display italic">
                {singleServerMode ? t('server.invitedBy', { name: inviter }) : t('inviteAccept.invitedBy', { name: inviter })}
              </div>
              <h1 className="font-display text-[24px] tracking-tight text-ink-900">
                {companyName}
              </h1>
              {inv.note && (
                <div className="text-[12.5px] text-ink-500 font-display italic mt-2 px-3 py-2 rounded-[10px]"
                     style={{ background: 'var(--cloud)' }}>
                  "{inv.note}"
                </div>
              )}
            </div>

            {!signedIn ? (
              <SignInToAccept token={token_} />
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void accept()}
                  disabled={busy}
                  className="w-full py-3 rounded-[12px] text-[14px] font-semibold text-white transition disabled:opacity-60"
                  style={{
                    background: 'var(--skype)',
                    boxShadow: '0 6px 16px -4px rgba(0, 168, 240, 0.5)',
                  }}
                >{busy ? t(singleServerMode ? 'server.joinBusy' : 'inviteAccept.joinBusy') : t(singleServerMode ? 'server.joinAs' : 'inviteAccept.joinAs', { company: companyName, role: inv.role })}</button>
                <button
                  type="button"
                  onClick={() => { clearPendingInvite(); onDone() }}
                  className="text-[12px] text-ink-400 hover:text-ink-700 transition font-display italic"
                >{t('inviteAccept.notNow')}</button>
              </>
            )}

            {acceptErr && (
              <div className="text-[12px] text-coral-deep text-center max-w-full break-words">
                {acceptErr}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Best-effort cumora:// deep link. If the OS protocol handler isn't
 *  registered, browsers fail silently (no broken-page) and the user just
 *  stays put — at which point the visible Download button below is the
 *  next thing they reach for. */
function tryOpenDesktopApp() {
  try { location.href = 'cumora://open' } catch { /* swallow */ }
}

/** Success state shown after a successful accept in the WEB build. Offers
 *  "Open in Cumora app" (best-effort cumora:// deep link) and a download
 *  CTA, with "continue in browser" as the soft fallback. */
function JoinedSuccessBlock({ companyName, singleServerMode, onContinueInBrowser }: {
  companyName: string
  singleServerMode: boolean
  onContinueInBrowser: () => void
}) {
  const t = useT()
  return (
    <div className="flex flex-col items-center gap-5 text-center w-full">
      <div
        className="w-12 h-12 rounded-full grid place-items-center"
        style={{ background: 'var(--sky-100)', color: 'var(--skype-deep)' }}
        aria-hidden
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12"/>
        </svg>
      </div>
      <div className="space-y-1">
        <h1 className="font-display text-[22px] tracking-tight text-ink-900">
          {t(singleServerMode ? 'server.welcomeTo' : 'inviteAccept.welcomeTo', { name: companyName })}
        </h1>
        <p className="text-[12.5px] text-ink-500 font-display italic">
          {t('inviteAccept.welcomeBody')}
        </p>
      </div>
      <div className="w-full flex flex-col gap-2.5">
        <button
          type="button"
          onClick={tryOpenDesktopApp}
          className="w-full py-3 rounded-[12px] text-[14px] font-semibold text-white transition"
          style={{
            background: 'var(--skype)',
            boxShadow: '0 6px 16px -4px rgba(0, 168, 240, 0.5)',
          }}
        >{t('inviteAccept.openApp')}</button>
        <GetDesktopAppLink variant="button-secondary" />
        {!isWebAppHost && (
          <button
            type="button"
            onClick={onContinueInBrowser}
            className="text-[12px] text-ink-400 hover:text-ink-700 transition font-display italic mt-1"
          >{t('inviteAccept.continueInBrowser')}</button>
        )}
      </div>
    </div>
  )
}

/** Shown when the preview reports `already_member` — the signed-in user
 *  is already in the target workspace, so accepting is a no-op. The
 *  practical reason they hit this screen is usually "I clicked the
 *  invite link on a new device / fresh browser" — so we lead with
 *  "Open in desktop" + "Download" to cover the install case, and keep
 *  the "switch in browser" path as a soft tertiary. */
function AlreadyMemberBlock({ companyName, singleServerMode, onSwitchInBrowser }: {
  companyName: string
  singleServerMode: boolean
  onSwitchInBrowser: () => void
}) {
  const t = useT()
  return (
    <div className="flex flex-col items-center gap-5 text-center w-full">
      <h1 className="font-display text-[20px] text-ink-900">{t(singleServerMode ? 'server.alreadyIn' : 'inviteAccept.alreadyIn', { name: companyName })}</h1>
      <p className="text-[12.5px] text-ink-500 font-display italic -mt-2">
        {t(singleServerMode ? 'server.alreadyInBody' : 'inviteAccept.alreadyInBody')}
      </p>
      <div className="w-full flex flex-col gap-2.5">
        <button
          type="button"
          onClick={tryOpenDesktopApp}
          className="w-full py-3 rounded-[12px] text-[14px] font-semibold text-white transition"
          style={{
            background: 'var(--skype)',
            boxShadow: '0 6px 16px -4px rgba(0, 168, 240, 0.5)',
          }}
        >{t('inviteAccept.openDesktop')}</button>
        <GetDesktopAppLink variant="button-secondary" />
        {!isWebAppHost && (
          <button
            type="button"
            onClick={onSwitchInBrowser}
            className="text-[12px] text-ink-400 hover:text-ink-700 transition font-display italic mt-1"
          >{t('inviteAccept.continueInBrowser')}</button>
        )}
      </div>
    </div>
  )
}

function ErrorBlock({ title, body, onDismiss }: { title: string; body: string; onDismiss?: () => void }) {
  const tokenStr = useAuth((s) => s.token)
  const t = useT()
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <h1 className="font-display text-[20px] text-ink-900">{title}</h1>
      <p className="text-[13px] text-ink-500 font-display italic leading-relaxed">{body}</p>
      {tokenStr && onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="px-4 py-2 rounded-[10px] text-[12.5px] font-semibold text-ink-700 transition"
          style={{ background: 'var(--cloud)', border: '1px solid var(--ink-100)' }}
        >{t('inviteAccept.continueToCumora')}</button>
      )}
    </div>
  )
}

function SignInToAccept({ token }: { token: string }) {
  const t = useT()
  return (
    <div className="w-full flex flex-col gap-2.5">
      <div className="text-[12.5px] text-ink-500 font-display italic text-center">
        {t('auth.signInToAccept')}
      </div>
      <PasswordAuthForm inviteToken={token} />
      <div className="text-[11.5px] text-ink-400 text-center font-display italic pt-1">
        {t('inviteAccept.getCumoraPre')}
        <GetDesktopAppLink variant="text" label={t('inviteAccept.getCumora')} />
      </div>
    </div>
  )
}
