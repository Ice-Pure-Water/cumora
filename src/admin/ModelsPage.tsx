import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useT } from '@/lib/i18n'
import { adminApi, type AdminServerModelSettings } from './api'

type ModelFields = AdminServerModelSettings['models']

const EMPTY_MODELS: ModelFields = {
  agent: '',
  support: '',
  compaction: '',
  image: '',
  embedding: '',
}

const USES: Array<{ key: keyof ModelFields; titleKey: string; bodyKey: string }> = [
  { key: 'agent', titleKey: 'models.agentTitle', bodyKey: 'models.agentDesc' },
  { key: 'support', titleKey: 'models.supportTitle', bodyKey: 'models.supportDesc' },
  { key: 'compaction', titleKey: 'models.compactionTitle', bodyKey: 'models.compactionDesc' },
  { key: 'image', titleKey: 'models.imageTitle', bodyKey: 'models.imageDesc' },
  { key: 'embedding', titleKey: 'models.embeddingTitle', bodyKey: 'models.embeddingDesc' },
]

function messageKey(value: string) {
  return value as Parameters<ReturnType<typeof useT>>[0]
}

export function ModelsPage() {
  const t = useT()
  const [config, setConfig] = useState<AdminServerModelSettings | null>(null)
  const [providerName, setProviderName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [models, setModels] = useState<ModelFields>(EMPTY_MODELS)
  const [apiKey, setApiKey] = useState('')
  const [clearApiKey, setClearApiKey] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const apply = useCallback((next: AdminServerModelSettings) => {
    setConfig(next)
    setProviderName(next.providerName)
    setBaseUrl(next.baseUrl)
    setModels(next.models)
    setApiKey('')
    setClearApiKey(false)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      apply(await adminApi.modelConfig())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [apply])

  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const next = await adminApi.saveModelConfig({
        providerName: providerName.trim(),
        baseUrl: baseUrl.trim(),
        models: Object.fromEntries(Object.entries(models).map(([key, value]) => [key, value.trim()])) as ModelFields,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(clearApiKey ? { clearApiKey: true } : {}),
      })
      apply(next)
      setNotice(t('models.saved'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const test = async () => {
    if (testing) return
    setTesting(true)
    setError(null)
    setNotice(null)
    try {
      const result = await adminApi.testModelConfig()
      setNotice(t('models.connectionOk', { detail: result.detail }))
    } catch (e) {
      setError(t('models.connectionFailed', { error: e instanceof Error ? e.message : String(e) }))
    } finally {
      setTesting(false)
    }
  }

  const reset = async () => {
    if (resetting) return
    setResetting(true)
    setError(null)
    setNotice(null)
    try {
      apply(await adminApi.resetModelConfig())
      setNotice(t('models.reset'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setResetting(false)
    }
  }

  const updateModel = (key: keyof ModelFields, value: string) => {
    setModels((current) => ({ ...current, [key]: value }))
  }

  const sourceLabel = config?.source === 'database'
    ? t('models.sourceDatabase')
    : t('models.sourceEnvironment')

  return (
    <div className="admin-page models-page">
      <header className="admin-page-head">
        <div>
          <h1 className="admin-h1">{t('models.title')}</h1>
          <div className="admin-sub">{t('models.subtitle')}</div>
        </div>
        {config && (
          <span className={`models-source${config.source === 'database' ? ' is-saved' : ''}`}>
            <span className="models-source-dot" />{sourceLabel}
          </span>
        )}
      </header>

      {error && <div className="admin-banner-err" role="alert">{error}</div>}
      {notice && <div className="models-banner-ok" role="status">{notice}</div>}

      {loading ? (
        <div className="models-loading">{t('models.loading')}</div>
      ) : (
        <>
          <section className="models-panel" aria-labelledby="models-provider-heading">
            <div className="models-panel-head">
              <div>
                <h2 id="models-provider-heading">{t('models.providerHeading')}</h2>
                <p>{t('models.providerDescription')}</p>
              </div>
              <div className="models-provider-mark" aria-hidden>↗</div>
            </div>
            <div className="models-provider-grid">
              <Field label={t('models.providerName')} help={t('models.providerNameHelp')}>
                <input
                  className="admin-input models-input"
                  aria-label={t('models.providerName')}
                  value={providerName}
                  onChange={(e) => setProviderName(e.target.value)}
                  maxLength={200}
                  autoComplete="organization"
                />
              </Field>
              <Field label={t('models.baseUrl')} help={t('models.baseUrlHelp')}>
                <input
                  className="admin-input models-input models-mono"
                  aria-label={t('models.baseUrl')}
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={t('models.baseUrlPlaceholder')}
                  type="url"
                  spellCheck={false}
                  autoComplete="url"
                />
              </Field>
              <Field
                label={t('models.apiKey')}
                help={config?.apiKeySource === 'database'
                  ? t('models.apiKeyConfigured')
                  : config?.apiKeySource === 'environment'
                    ? t('models.apiKeyFromEnvironment')
                    : t('models.apiKeyHelp')}
              >
                <input
                  className="admin-input models-input models-mono"
                  aria-label={t('models.apiKey')}
                  value={apiKey}
                  onChange={(e) => { setApiKey(e.target.value); setClearApiKey(false) }}
                  type="password"
                  autoComplete="new-password"
                  placeholder={config?.apiKeySource === 'database'
                    ? t('models.apiKeyKeepPlaceholder')
                    : config?.apiKeySource === 'environment'
                      ? t('models.apiKeyEnvironmentPlaceholder')
                      : 'sk-…'}
                  spellCheck={false}
                />
                {config?.apiKeySource === 'database' && (
                  <button
                    type="button"
                    className={`models-clear-key${clearApiKey ? ' is-selected' : ''}`}
                    aria-pressed={clearApiKey}
                    onClick={() => { setClearApiKey((value) => !value); setApiKey('') }}
                  >
                    {clearApiKey ? t('models.apiKeyWillClear') : t('models.clearApiKey')}
                  </button>
                )}
              </Field>
            </div>
            <div className="models-security-note">
              <span aria-hidden>◆</span>
              <p>{t('models.secretNote')}</p>
            </div>
          </section>

          <section className="models-workloads" aria-labelledby="models-workloads-heading">
            <div className="models-section-heading">
              <div>
                <h2 id="models-workloads-heading">{t('models.workloadsHeading')}</h2>
                <p>{t('models.workloadsDescription')}</p>
              </div>
              <span>{t('models.providerLabel', { provider: providerName || t('models.providerFallback') })}</span>
            </div>
            <div className="models-use-list">
              {USES.map((item) => (
                <div className="models-use-row" key={item.key}>
                  <div className="models-use-copy">
                    <div className="models-use-title">{t(messageKey(item.titleKey))}</div>
                    <div className="models-use-desc">{t(messageKey(item.bodyKey))}</div>
                  </div>
                  <label className="models-model-input">
                    <span className="models-sr-only">{t(messageKey(item.titleKey))}</span>
                    <input
                      className="admin-input models-input models-mono"
                      value={models[item.key]}
                      onChange={(e) => updateModel(item.key, e.target.value)}
                      maxLength={200}
                      spellCheck={false}
                      placeholder={t('models.modelPlaceholder')}
                    />
                  </label>
                </div>
              ))}
            </div>
          </section>

          <div className="models-footer-note">
            <span className="models-note-mark" aria-hidden>i</span>
            <p>{t('models.runtimeNote')}</p>
          </div>

          <div className="models-actions">
            <button type="button" className="btn-ghost" onClick={() => void reset()} disabled={resetting || saving}>
              {resetting ? t('models.resetting') : t('models.useEnvironment')}
            </button>
            <div className="models-action-right">
              <button type="button" className="btn-ghost" onClick={() => void test()} disabled={testing || saving || !config?.apiKeyConfigured}>
                {testing ? t('models.testing') : t('models.testConnection')}
              </button>
              <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving || resetting}>
                {saving ? t('common.saving') : t('models.save')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Field({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <div className="models-field">
      <div className="models-field-label">{label}</div>
      {children}
      <div className="models-field-help">{help}</div>
    </div>
  )
}
