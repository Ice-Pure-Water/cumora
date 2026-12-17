import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n'
import { adminApi, type AdminSettings, type AdminServerPolicy } from './api'

export function SettingsPage() {
  const t = useT()
  const [settings, setSettings] = useState<AdminSettings | null>(null)
  const [policy, setPolicy] = useState<AdminServerPolicy | null>(null)
  const [busyKey, setBusyKey] = useState<keyof AdminSettings | null>(null)
  const [policySaving, setPolicySaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([adminApi.settings(), adminApi.serverPolicy()])
      .then(([nextSettings, nextPolicy]) => { setSettings(nextSettings); setPolicy(nextPolicy) })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

  const flip = async (key: keyof AdminSettings) => {
    if (!settings || busyKey) return
    setBusyKey(key); setErr(null)
    try { setSettings(await adminApi.setSettings({ [key]: !settings[key] })) }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusyKey(null) }
  }

  const savePolicy = async () => {
    if (!policy || policySaving) return
    setPolicySaving(true); setErr(null)
    try { setPolicy(await adminApi.saveServerPolicy(policy)) }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setPolicySaving(false) }
  }

  const setLimit = (key: keyof AdminServerPolicy['limits'], raw: string) => {
    if (!policy) return
    setPolicy({ ...policy, limits: { ...policy.limits, [key]: raw === '' ? null : Number(raw) } })
  }

  return (
    <div className="admin-page">
      <header className="admin-page-head">
        <div>
          <h1 className="admin-h1">{t('adminSettings.title')}</h1>
          <div className="admin-sub">{t('adminSettings.sub')}</div>
        </div>
      </header>

      {err && <div className="admin-banner-err">{err}</div>}

      <div className="admin-settings">
        <SettingRow
          title={t('adminSettings.waitlistTitle')}
          desc={t('adminSettings.waitlistDesc')}
          on={!!settings?.waitlist_enabled}
          busy={busyKey === 'waitlist_enabled'}
          disabled={!settings}
          onToggle={() => void flip('waitlist_enabled')}
        />
        <SettingRow
          title={t('adminSettings.signupsPausedTitle')}
          desc={t('adminSettings.signupsPausedDesc')}
          on={!!settings?.signups_paused}
          busy={busyKey === 'signups_paused'}
          disabled={!settings}
          onToggle={() => void flip('signups_paused')}
        />
      </div>

      <section className="admin-policy-section">
        <div className="admin-policy-heading">
          <h2>{t('adminPolicy.title')}</h2>
          <p>{t('adminPolicy.description')}</p>
        </div>
        <SettingRow
          title={t('adminPolicy.managedTitle')}
          desc={t('adminPolicy.managedDesc')}
          on={!!policy?.managedExecutionEnabled}
          busy={policySaving}
          disabled={!policy}
          onToggle={() => policy && setPolicy({ ...policy, managedExecutionEnabled: !policy.managedExecutionEnabled })}
        />
        <div className="admin-policy-grid">
          <PolicyLimit label={t('adminPolicy.companiesLimit')} value={policy?.limits.companiesPerUser ?? null} onChange={(v) => setLimit('companiesPerUser', v)} disabled={!policy || policySaving} />
          <PolicyLimit label={t('adminPolicy.agentsLimit')} value={policy?.limits.agentsPerCompany ?? null} onChange={(v) => setLimit('agentsPerCompany', v)} disabled={!policy || policySaving} />
          <PolicyLimit label={t('adminPolicy.humansLimit')} value={policy?.limits.humansPerCompany ?? null} onChange={(v) => setLimit('humansPerCompany', v)} disabled={!policy || policySaving} />
          <label className="admin-policy-field">
            <span>{t('adminPolicy.quotaGroup')}</span>
            <input className="admin-input" type="number" min="1" step="1" value={policy?.sub2apiGroupId ?? ''}
              onChange={(e) => policy && setPolicy({ ...policy, sub2apiGroupId: e.target.value === '' ? null : Number(e.target.value) })}
              disabled={!policy || policySaving} placeholder={t('adminPolicy.unset')} />
          </label>
        </div>
        <div className="admin-policy-actions">
          <span>{t('adminPolicy.help')}</span>
          <button type="button" className="btn-primary" onClick={() => void savePolicy()} disabled={!policy || policySaving}>
            {policySaving ? t('common.saving') : t('adminPolicy.save')}
          </button>
        </div>
      </section>
    </div>
  )
}

function PolicyLimit({ label, value, onChange, disabled }: { label: string; value: number | null; onChange: (value: string) => void; disabled: boolean }) {
  const t = useT()
  return (
    <label className="admin-policy-field">
      <span>{label}</span>
      <input className="admin-input" type="number" min="1" step="1" value={value ?? ''}
        onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={t('adminPolicy.unlimited')} />
    </label>
  )
}

function SettingRow({ title, desc, on, busy, disabled, onToggle }: {
  title: string; desc: string; on: boolean; busy: boolean; disabled: boolean; onToggle: () => void
}) {
  return (
    <div className="admin-setting">
      <div>
        <div className="admin-setting-title">{title}</div>
        <div className="admin-setting-desc">{desc}</div>
      </div>
      <button type="button" className={`admin-switch${on ? ' is-on' : ''}`} onClick={onToggle}
        disabled={disabled || busy} aria-pressed={on}>
        <span className="admin-switch-thumb" />
      </button>
    </div>
  )
}
