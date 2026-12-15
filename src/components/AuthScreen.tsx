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
import { getServerOrigin, setServerOrigin } from '@/api/client'
import { useT, type MessageKey } from '@/lib/i18n'
import { CloudLogo } from './Avatar'
import { WindowDragStrip } from './WindowDragStrip'
import { PasswordAuthForm } from './PasswordAuthForm'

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
      </div>
    </div>
  )
}

/** Currently-active server origin in human-readable form. Mirrors what
 *  api.client computed at module init. Takes the translator rather than
 *  calling the hook itself — it runs inside a component's render. */
function currentOriginLabel(t: ReturnType<typeof useT>): string {
  const origin = getServerOrigin()
  if (!origin) return t('auth.sameOrigin')
  const match = PRESETS.find((p) => p.origin === origin)
  return match ? `${match.label} · ${origin}` : origin
}

function ServerSwitch({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT()
  const [custom, setCustom] = useState('')
  const current = getServerOrigin()

  function apply(origin: string | null) {
    setServerOrigin(origin)
    // Hard reload — module-init-time SERVER_ORIGIN is now stale, and any
    // pending fetch against the old origin would race confusingly.
    location.reload()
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
      {PRESETS.map((p) => (
        <button
          key={p.origin}
          type="button"
          onClick={() => apply(p.origin)}
          className={`text-left h-9 px-2 rounded-[6px] text-[12px] flex items-center justify-between hover:bg-paper transition-colors ${current === p.origin ? 'bg-paper' : ''}`}
        >
          <span className="font-display text-ink-900">{PRESET_LABEL_KEY[p.label] ? t(PRESET_LABEL_KEY[p.label]) : p.label}</span>
          <span className="text-[10px] text-ink-500">{p.origin}</span>
        </button>
      ))}
      <div className="flex items-stretch gap-2 pt-1">
        <input
          type="url"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder="https://your-server"
          className="flex-1 h-9 px-2 rounded-[6px] border border-ink-100 bg-paper text-ink-900 placeholder:text-ink-300 text-[12px] focus:outline-none focus:border-sky2-300"
        />
        <button
          type="button"
          disabled={!custom.trim()}
          onClick={() => apply(custom.trim())}
          className="h-9 px-3 rounded-[6px] bg-skype hover:bg-skype-deep text-white text-[12px] disabled:opacity-40"
        >
          {t('common.use')}
        </button>
      </div>
      {current && (
        <button
          type="button"
          onClick={() => apply(null)}
          className="text-[11px] text-ink-500 hover:text-ink-900 self-start"
        >
          {t('auth.clearOverride')}
        </button>
      )}
    </div>
  )
}
