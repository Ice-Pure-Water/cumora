/**
 * The sign-in screen: the app mark,
 * the welcome, a button per provider and the API server switch. The admin
 * console signs in here too. A server that does not answer shows the wait
 * card in its place, with the switch to pick another.
 */
import { useState, type FormEvent } from 'react'
import { api } from '@/api/client'
import { useT } from '@/lib/i18n'
import { useAuth } from '@/stores/auth'
import { AppMark, EntryPage } from './Card'
import { ProviderButtons, SignInError, useSignIn } from './providers'
import { ServerSwitch } from './ServerSwitch'
import { useProbe } from './session'
import { WaitCard } from './WaitCard'

/** Discover the login methods exposed by the selected Server. */
export function useProviders() {
  const [providers, setProviders] = useState<string[]>(['google', 'github'])
  const [methods, setMethods] = useState<string[]>([])
  const probe = useProbe(
    'providers',
    () => api.authProviders(),
    (r) => {
      setProviders(r.providers)
      setMethods(r.methods ?? [])
    },
    () => {
      setProviders(['google', 'github'])
      setMethods([])
    },
  )
  return { providers, gitlab: providers.includes('gitlab'), password: methods.includes('password'), probe }
}

export function SignIn() {
  const t = useT()
  const signIn = useSignIn(null)
  const { providers, password, probe } = useProviders()
  if (probe.wait) {
    return <EntryPage><WaitCard wait={probe.wait} trying={probe.trying} onRetry={probe.retry} /></EntryPage>
  }
  return (
    <EntryPage>
      <AppMark />
      <h1 className="nx-entry__title nx-entry__title--hero">{t('auth.title')}</h1>
      <p className="nx-entry__sub">{t('auth.subtitle')}</p>
      {password && <PasswordSignInForm />}
      {password && providers.length > 0 && <p className="nx-entry__or">{t('auth.orContinueWith')}</p>}
      {providers.length > 0 && <ProviderButtons signIn={signIn} providers={providers} />}
      <SignInError err={signIn.err} />
      <p className="nx-signin__note">{t('auth.note')}</p>
      <ServerSwitch />
    </EntryPage>
  )
}

function PasswordSignInForm() {
  const t = useT()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [secret, setSecret] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isRegister = mode === 'register'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = isRegister
        ? await api.authRegister({ email, password: secret, displayName: displayName.trim() || undefined })
        : await api.authLogin({ email, password: secret })
      useAuth.getState().setSession(
        result.token,
        { id: result.user.id, email: result.user.email, name: result.user.displayName, emailVerified: true, providers: ['password'] },
        result.companyId,
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message.replace(/\\s*\\(\\d{3}\\)$/, ''))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="nx-signin__local" onSubmit={(event) => void submit(event)} noValidate>
      <label className="nx-signin__field">
        <span>{t('auth.email')}</span>
        <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} />
      </label>
      {isRegister && (
        <label className="nx-signin__field">
          <span>{t('auth.displayName')}</span>
          <input type="text" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} disabled={busy} />
        </label>
      )}
      <label className="nx-signin__field">
        <span>{t('auth.password')}</span>
        <input type="password" autoComplete={isRegister ? 'new-password' : 'current-password'} minLength={8} required value={secret} onChange={(event) => setSecret(event.target.value)} disabled={busy} />
      </label>
      <button className="nx-signin__submit" type="submit" disabled={busy || !email.trim() || !secret}>
        {busy ? t('auth.signingIn') : (isRegister ? t('auth.signUp') : t('auth.signIn'))}
      </button>
      {error && <p className="nx-signin__error" role="alert">{error}</p>}
      <button className="nx-signin__mode" type="button" onClick={() => { setMode(isRegister ? 'login' : 'register'); setError(null) }} disabled={busy}>
        {isRegister ? t('auth.haveAccount') : t('auth.needAccount')}
      </button>
    </form>
  )
}
