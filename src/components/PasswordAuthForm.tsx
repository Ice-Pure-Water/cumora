/**
 * Email + password sign-in / sign-up form for self-hosted deployments.
 *
 * Used by the full sign-in screen (AuthScreen), the invite landing
 * (InviteAcceptScreen) and the limited web shell (WebShell). On success the
 * token + user are planted in the auth store; AuthGate's /auth/me probe then
 * fills in workspace membership exactly like it did after the OAuth redirect.
 */
import { useState, type FormEvent } from 'react'
import { api } from '@/api/client'
import { useAuth } from '@/stores/auth'
import { useT } from '@/lib/i18n'

interface Props {
  /** Pending company invitation token. When present, a newly registered
   *  account skips creating a personal workspace (the invite accept flow
   *  then adds the user to the inviting workspace). */
  inviteToken?: string | null
  /** Optional callback fired right after the session is stored. */
  onSuccess?: () => void
}

function cleanAuthError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/\s*\(\d{3}\)$/, '')
}

export function PasswordAuthForm({ inviteToken, onSuccess }: Props) {
  const t = useT()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const isRegister = mode === 'register'

  function switchMode(next: 'login' | 'register') {
    setMode(next)
    setErr(null)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setErr(null)
    try {
      const r = isRegister
        ? await api.authRegister({
            email,
            password,
            displayName: displayName.trim() || undefined,
            inviteToken: inviteToken ?? undefined,
          })
        : await api.authLogin({ email, password })
      useAuth.getState().setSession(
        r.token,
        {
          id: r.user.id,
          email: r.user.email,
          name: r.user.displayName,
          emailVerified: true,
          providers: ['password'],
        },
        r.companyId,
      )
      onSuccess?.()
    } catch (e) {
      setErr(cleanAuthError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="w-full flex flex-col gap-3" noValidate>
      <div className="flex flex-col gap-1.5 text-left">
        <label htmlFor="cumora-auth-email" className="text-[11.5px] text-ink-500 font-display">
          {t('auth.email')}
        </label>
        <input
          id="cumora-auth-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          disabled={busy}
          className="h-11 px-3 rounded-[10px] border border-ink-100 bg-cloud text-ink-900 placeholder:text-ink-300 text-[14px] focus:outline-none focus:border-sky2-300 disabled:opacity-60"
        />
      </div>

      {isRegister && (
        <div className="flex flex-col gap-1.5 text-left">
          <label htmlFor="cumora-auth-name" className="text-[11.5px] text-ink-500 font-display">
            {t('auth.displayName')}
          </label>
          <input
            id="cumora-auth-name"
            type="text"
            autoComplete="name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t('auth.displayNamePlaceholder')}
            disabled={busy}
            className="h-11 px-3 rounded-[10px] border border-ink-100 bg-cloud text-ink-900 placeholder:text-ink-300 text-[14px] focus:outline-none focus:border-sky2-300 disabled:opacity-60"
          />
        </div>
      )}

      <div className="flex flex-col gap-1.5 text-left">
        <label htmlFor="cumora-auth-password" className="text-[11.5px] text-ink-500 font-display">
          {t('auth.password')}
        </label>
        <input
          id="cumora-auth-password"
          type="password"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('auth.passwordPlaceholder')}
          disabled={busy}
          className="h-11 px-3 rounded-[10px] border border-ink-100 bg-cloud text-ink-900 placeholder:text-ink-300 text-[14px] focus:outline-none focus:border-sky2-300 disabled:opacity-60"
        />
        {isRegister && (
          <div className="text-[11px] text-ink-400 font-display italic">
            {t('auth.passwordHint')}
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={busy || !email.trim() || !password}
        className="h-11 rounded-[10px] bg-skype hover:bg-skype-deep text-white transition-colors flex items-center justify-center text-[14px] font-medium disabled:opacity-60 mt-1"
      >
        {busy
          ? (isRegister ? t('auth.creatingAccount') : t('auth.signingIn'))
          : (isRegister ? t('auth.signUp') : t('auth.signIn'))}
      </button>

      {err && (
        <div className="text-[12px] text-red-600 text-center max-w-full break-words" role="alert">
          {err}
        </div>
      )}

      <div className="text-[12px] text-ink-400 text-center font-display">
        {isRegister ? t('auth.haveAccount') : t('auth.needAccount')}{' '}
        <button
          type="button"
          onClick={() => switchMode(isRegister ? 'login' : 'register')}
          disabled={busy}
          className="text-skype-deep hover:underline disabled:opacity-60"
        >
          {isRegister ? t('auth.signIn') : t('auth.signUp')}
        </button>
      </div>
    </form>
  )
}
