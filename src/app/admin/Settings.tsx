/** The Server settings and model resource configuration used by Agent editors. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { adminApi, type AdminModelSettings, type AdminSettings } from '@/admin/api'
import { useT } from '@/lib/i18n'
import { Block, ErrorLine, errorText, List, OffOnRow, SkeletonRows } from '../sections/me/parts'
import { Spinner } from '../ui/primitives'

function ServerModels() {
  const t = useT()
  const [settings, setSettings] = useState<AdminModelSettings | null>(null)
  const [providerType, setProviderType] = useState<'openai-compatible' | 'magpie'>('magpie')
  const [providerName, setProviderName] = useState('Magpie')
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:3425/v1')
  const [apiKey, setApiKey] = useState('')
  const [agentModel, setAgentModel] = useState('')
  const [supportModel, setSupportModel] = useState('')
  const [compactionModel, setCompactionModel] = useState('')
  const [catalog, setCatalog] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const next = await adminApi.models()
    setSettings(next)
    setProviderType(next.providerType)
    setProviderName(next.providerName)
    setBaseUrl(next.baseUrl || (next.providerType === 'magpie' ? 'http://127.0.0.1:3425/v1' : ''))
    setAgentModel(next.models.agent)
    setSupportModel(next.models.support)
    setCompactionModel(next.models.compaction)
    const active = next.providers.find((provider) => provider.id === next.activeProviderId)
    setCatalog(active?.catalogModels ?? [])
  }, [])

  useEffect(() => { void load().catch((e) => setError(errorText(e))) }, [load])

  const save = async () => {
    setBusy('save'); setError(null)
    try {
      await adminApi.saveModels({
        providerType,
        providerName,
        baseUrl,
        apiKey: apiKey || undefined,
        models: { agent: agentModel, support: supportModel, compaction: compactionModel, image: '', embedding: '' },
      })
      setApiKey('')
      await load()
    } catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }

  const readCatalog = async () => {
    setBusy('catalog'); setError(null)
    try {
      const result = await adminApi.loadModelCatalog({
        providerType, baseUrl, apiKey: apiKey || undefined, providerId: settings?.activeProviderId ?? undefined,
      })
      setCatalog(result.models)
    } catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }

  const test = async () => {
    setBusy('test'); setError(null)
    try { await adminApi.testModels() } catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }

  return (
    <Block title={t('admin.models.group')} hint={t('admin.models.note')}>
      <div className="nx-form">
        <label className="nx-field"><span className="nx-field__label">{t('admin.models.type')}</span><select className="nx-input" value={providerType} onChange={(e) => setProviderType(e.target.value as 'openai-compatible' | 'magpie')}><option value="magpie">Magpie</option><option value="openai-compatible">OpenAI-compatible</option></select></label>
        <label className="nx-field"><span className="nx-field__label">{t('admin.models.name')}</span><input className="nx-input" value={providerName} onChange={(e) => setProviderName(e.target.value)} /></label>
        <label className="nx-field"><span className="nx-field__label">{t('admin.models.baseUrl')}</span><input className="nx-input nx-mono" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://127.0.0.1:3425/v1" /></label>
        <label className="nx-field"><span className="nx-field__label">{t('admin.models.apiKey')}</span><input className="nx-input nx-mono" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={settings?.apiKeyConfigured ? t('admin.models.keepKey') : ''} /></label>
        <label className="nx-field"><span className="nx-field__label">{t('admin.models.agent')}</span><input className="nx-input nx-mono" value={agentModel} onChange={(e) => setAgentModel(e.target.value)} /></label>
        <label className="nx-field"><span className="nx-field__label">{t('admin.models.support')}</span><input className="nx-input nx-mono" value={supportModel} onChange={(e) => setSupportModel(e.target.value)} /></label>
        <label className="nx-field"><span className="nx-field__label">{t('admin.models.compaction')}</span><input className="nx-input nx-mono" value={compactionModel} onChange={(e) => setCompactionModel(e.target.value)} /></label>
        {catalog.length > 0 && <p className="nx-me-note">{t('admin.models.catalogCount', { n: catalog.length })}</p>}
        {error && <ErrorLine message={error} />}
        <div className="nx-form__actions">
          <button type="button" className="nx-btn nx-btn--outline" disabled={busy !== null} onClick={() => void readCatalog()}>{busy === 'catalog' && <Spinner />}{t('admin.models.loadCatalog')}</button>
          <button type="button" className="nx-btn nx-btn--outline" disabled={busy !== null} onClick={() => void test()}>{busy === 'test' && <Spinner />}{t('admin.models.test')}</button>
          <button type="button" className="nx-btn nx-btn--primary" disabled={busy !== null} onClick={() => void save()}>{busy === 'save' && <Spinner />}{t('admin.models.save')}</button>
        </div>
      </div>
    </Block>
  )
}

export function SettingsPage() {
  const t = useT()
  const [settings, setSettings] = useState<AdminSettings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<keyof AdminSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const load = useCallback(() => {
    setLoadError(null)
    adminApi.settings().then((s) => { if (alive.current) setSettings(s) }, (e) => { if (alive.current) setLoadError(errorText(e)) })
  }, [])
  useEffect(load, [load])
  const flip = async (key: keyof AdminSettings, on: boolean) => {
    if (busy) return
    setBusy(key)
    setError(null)
    try {
      const next = await adminApi.setSettings({ [key]: on })
      if (alive.current) setSettings(next)
    } catch (e) {
      if (alive.current) setError(errorText(e))
    } finally {
      if (alive.current) setBusy(null)
    }
  }
  return (
    <div className="nx-adm-scroll nx-scroll">
      <div className="nx-adm-col nx-adm-col--narrow">
        <Block title={t('admin.set.group')} hint={t('admin.set.note')}>
          {loadError ? <ErrorLine message={loadError} onRetry={load} /> : !settings ? <SkeletonRows n={2} /> : (
            <List>
              <OffOnRow label={t('admin.set.waitlist')} hint={t('admin.set.waitlistHint')} on={settings.waitlist_enabled} busy={busy === 'waitlist_enabled'} disabled={busy !== null} onChange={(v) => void flip('waitlist_enabled', v)} />
              <OffOnRow label={t('admin.set.paused')} hint={t('admin.set.pausedHint')} on={settings.signups_paused} busy={busy === 'signups_paused'} disabled={busy !== null} onChange={(v) => void flip('signups_paused', v)} />
            </List>
          )}
          {error && <ErrorLine message={error} />}
        </Block>
        <ServerModels />
      </div>
    </div>
  )
}
