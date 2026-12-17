import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useT } from '@/lib/i18n'
import { api } from '@/api/client'
import { useComputers } from '@/stores/computers'
import type { Computer, EngineId } from '@/types'
import { engineLabel } from '@/lib/engines'
import { copyText } from '@/lib/clipboard'
import {
  adminApi,
  type AdminModelCombination,
  type AdminModelProvider,
  type AdminServerModelSettings,
} from './api'

type ModelFields = AdminServerModelSettings['models']
type ProviderType = AdminModelProvider['providerType']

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

function emptyCombination(): AdminModelCombination {
  return { id: '', name: '', models: { agent: '', support: '', compaction: '' } }
}

export function ModelsPage() {
  const t = useT()
  const [config, setConfig] = useState<AdminServerModelSettings | null>(null)
  const [providerType, setProviderType] = useState<ProviderType>('openai-compatible')
  const [providerName, setProviderName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [models, setModels] = useState<ModelFields>({ agent: '', support: '', compaction: '', image: '', embedding: '' })
  const [combinations, setCombinations] = useState<AdminModelCombination[]>([])
  const [apiKey, setApiKey] = useState('')
  const [clearApiKey, setClearApiKey] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [loadingCatalog, setLoadingCatalog] = useState(false)
  const [catalogItems, setCatalogItems] = useState<string[]>([])
  const [enginesLoading, setEnginesLoading] = useState(true)
  const [editingEngine, setEditingEngine] = useState<{ computerId: string; engineId: EngineId } | null>(null)
  const [engineModelInput, setEngineModelInput] = useState('')
  const [engineFastModelInput, setEngineFastModelInput] = useState('')
  const [savingEngine, setSavingEngine] = useState(false)
  const computers = useComputers((state) => state.byId)
  const computerList = Object.values(computers)
  const localEngineRows = computerList.flatMap((computer) => {
    if (computer.kind === 'cloud') return []
    const detected = computer.detectedEngines ?? []
    const ids = detected.length ? detected.map((engine) => engine.id) : computer.availableEngines
    return ids.map((engineId) => ({
      computer,
      engineId: engineId as EngineId,
      detected: detected.find((engine) => engine.id === engineId),
    }))
  })
  const [adding, setAdding] = useState(false)
  const [addType, setAddType] = useState<ProviderType>('magpie')
  const [addName, setAddName] = useState('Magpie')
  const [addBaseUrl, setAddBaseUrl] = useState('http://127.0.0.1:3425/v1')
  const [addApiKey, setAddApiKey] = useState('')
  const [addCatalogItems, setAddCatalogItems] = useState<string[]>([])
  const [addCatalogLoading, setAddCatalogLoading] = useState(false)
  const [addBusy, setAddBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const apply = useCallback((next: AdminServerModelSettings) => {
    setConfig(next)
    setDirty(false)
    setProviderType(next.providerType)
    setProviderName(next.providerName)
    setBaseUrl(next.baseUrl)
    setModels(next.models)
    setCombinations(next.combinations.map((entry) => ({ ...entry, models: { ...entry.models } })))
    setCatalogItems(next.providers.find((provider) => provider.id === next.activeProviderId)?.catalogModels ?? [])
    setApiKey('')
    setClearApiKey(false)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try { apply(await adminApi.modelConfig()) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setLoading(false) }
  }, [apply])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    let cancelled = false
    void useComputers.getState().refresh().finally(() => { if (!cancelled) setEnginesLoading(false) })
    return () => { cancelled = true }
  }, [])

  const selectProvider = async (provider: AdminModelProvider) => {
    if (provider.id === config?.activeProviderId) return
    setError(null)
    setNotice(null)
    try {
      apply(await adminApi.activateModelProvider(provider.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const save = async () => {
    if (saving || !config?.activeProviderId) return
    const named = combinations.filter((entry) => entry.name.trim())
    if (named.length !== combinations.length) {
      setError(t('models.combinationNameRequired'))
      return
    }
    if (named.some((entry) => !entry.models.agent.trim())) {
      setError(t('models.combinationModelRequired'))
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const next = await adminApi.saveModelConfig({
        providerType,
        providerName: providerName.trim(),
        baseUrl: baseUrl.trim(),
        models: Object.fromEntries(Object.entries(models).map(([key, value]) => [key, value.trim()])) as ModelFields,
        combinations: named.map((entry) => ({
          id: entry.id,
          name: entry.name.trim(),
          models: {
            agent: entry.models.agent.trim(),
            support: entry.models.support.trim(),
            compaction: entry.models.compaction.trim(),
          },
        })),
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
    if (testing || dirty) return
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

  const loadCatalog = async () => {
    if (loadingCatalog) return
    setLoadingCatalog(true)
    setError(null)
    setNotice(null)
    try {
      const result = await adminApi.modelCatalog({
        providerType,
        providerId: config?.activeProviderId ?? undefined,
        baseUrl: baseUrl.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      })
      setCatalogItems(result.items)
      setNotice(t('models.catalogLoaded', { count: result.items.length }))
    } catch (e) {
      setError(t('models.catalogFailed', { error: e instanceof Error ? e.message : String(e) }))
    } finally {
      setLoadingCatalog(false)
    }
  }

  const addProvider = async () => {
    if (addBusy) return
    setAddBusy(true)
    setError(null)
    setNotice(null)
    try {
      const next = await adminApi.addModelProvider({
        providerType: addType,
        providerName: addName.trim(),
        baseUrl: addBaseUrl.trim(),
        ...(addApiKey.trim() ? { apiKey: addApiKey.trim() } : {}),
        catalogModels: addCatalogItems,
      })
      apply(next)
      setAdding(false)
      setAddApiKey('')
      setAddCatalogItems([])
      setNotice(t('models.providerAdded'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setAddBusy(false)
    }
  }

  const loadAddCatalog = async () => {
    if (addCatalogLoading) return
    setAddCatalogLoading(true)
    setError(null)
    setNotice(null)
    try {
      const result = await adminApi.modelCatalog({
        providerType: addType,
        baseUrl: addBaseUrl.trim(),
        ...(addApiKey.trim() ? { apiKey: addApiKey.trim() } : {}),
      })
      setAddCatalogItems(result.items)
      setNotice(t('models.catalogLoaded', { count: result.items.length }))
    } catch (e) {
      setError(t('models.catalogFailed', { error: e instanceof Error ? e.message : String(e) }))
    } finally {
      setAddCatalogLoading(false)
    }
  }

  const deleteProvider = async (provider: AdminModelProvider) => {
    if (!confirm(t('models.removeConfirm', { provider: provider.providerName }))) return
    setError(null)
    setNotice(null)
    try {
      apply(await adminApi.deleteModelProvider(provider.id))
      setNotice(t('models.providerRemoved'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const refreshEngines = async () => {
    setEnginesLoading(true)
    await useComputers.getState().refresh()
    setEnginesLoading(false)
  }

  const editEngine = (computer: Computer, engineId: EngineId) => {
    const defaults = computer.engineDefaults?.[engineId]
    setEditingEngine({ computerId: computer.id, engineId })
    setEngineModelInput(defaults?.model ?? '')
    setEngineFastModelInput(defaults?.fastModel ?? '')
  }

  const saveEngine = async () => {
    if (!editingEngine || savingEngine) return
    setSavingEngine(true)
    setError(null)
    setNotice(null)
    try {
      await api.updateEngineDefaults(editingEngine.computerId, {
        [editingEngine.engineId]: {
          model: engineModelInput.trim() || null,
          fastModel: engineFastModelInput.trim() || null,
        },
      })
      await refreshEngines()
      setEditingEngine(null)
      setNotice(t('models.localEngineSaved'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSavingEngine(false)
    }
  }

  const updateModel = (key: keyof ModelFields, value: string) => {
    setModels((current) => ({ ...current, [key]: value }))
    setDirty(true)
  }
  const updateCombination = (index: number, patch: Partial<AdminModelCombination> & { models?: Partial<AdminModelCombination['models']> }) => {
    setCombinations((current) => current.map((entry, i) => i === index
      ? {
          ...entry,
          ...patch,
          models: { ...entry.models, ...(patch.models ?? {}) },
        }
      : entry))
    setDirty(true)
  }
  const addCombination = () => {
    setCombinations((current) => [...current, emptyCombination()])
    setDirty(true)
  }
  const removeCombination = (index: number) => {
    setCombinations((current) => current.filter((_, i) => i !== index))
    setDirty(true)
  }
  const sourceLabel = config?.source === 'directory' ? t('models.sourceDirectory') : t('models.sourceNone')
  const activeProvider = config?.providers.find((provider) => provider.id === config.activeProviderId) ?? null

  return (
    <div className="admin-page models-page">
      <header className="admin-page-head">
        <div>
          <h1 className="admin-h1">{t('models.title')}</h1>
          <div className="admin-sub">{t('models.subtitle')}</div>
        </div>
        {config && <span className={`models-source${config.source === 'directory' ? ' is-saved' : ''}`}><span className="models-source-dot" />{sourceLabel}</span>}
      </header>

      {error && <div className="admin-banner-err" role="alert">{error}</div>}
      {notice && <div className="models-banner-ok" role="status">{notice}</div>}

      {loading ? <div className="models-loading">{t('models.loading')}</div> : (
        <>
          <section className="models-directory" aria-labelledby="models-directory-heading">
            <div className="models-section-heading">
              <div>
                <h2 id="models-directory-heading">{t('models.directoryTitle')}</h2>
                <p>{t('models.directoryDescription')}</p>
              </div>
              <button type="button" className="btn-primary" onClick={() => setAdding((value) => !value)}>
                {adding ? t('models.cancelAdd') : t('models.addProvider')}
              </button>
            </div>

            {config?.providers.length ? (
              <div className="models-provider-list">
                {config.providers.map((provider) => (
                  <article key={provider.id} className={`models-provider-card${provider.id === config.activeProviderId ? ' is-active' : ''}`}>
                    <button type="button" className="models-provider-select" onClick={() => void selectProvider(provider)} aria-current={provider.id === config.activeProviderId ? 'true' : undefined}>
                      <span className={`models-provider-icon${provider.providerType === 'magpie' ? ' is-magpie' : ''}`} aria-hidden>
                        {provider.providerType === 'magpie' ? 'M' : '↗'}
                      </span>
                      <span className="models-provider-meta">
                        <span className="models-provider-title">{provider.providerName}</span>
                        <span className="models-provider-endpoint">{t(messageKey(provider.providerType === 'magpie' ? 'models.magpieGateway' : 'models.openAICompatible'))} · {provider.baseUrl || t('models.defaultEndpoint')}</span>
                      </span>
                      <span className="models-provider-model-summary">{provider.combinations.length
                        ? t('models.combinationCount', { count: provider.combinations.length })
                        : provider.catalogModels.length
                          ? t('models.directoryCatalogCount', { count: provider.catalogModels.length })
                          : provider.models.agent || t('models.noModelSelected')}</span>
                      {provider.id === config.activeProviderId && <span className="models-active-pill">{t('models.active')}</span>}
                    </button>
                    {provider.catalogModels.length > 0 && (
                      <div className="models-directory-preview">
                        {provider.catalogModels.slice(0, 4).map((id) => <code key={id}>{id}</code>)}
                        {provider.catalogModels.length > 4 && <span>+{provider.catalogModels.length - 4}</span>}
                      </div>
                    )}
                    <button type="button" className="models-provider-remove" onClick={() => void deleteProvider(provider)} aria-label={t('models.removeProvider', { provider: provider.providerName })}>×</button>
                  </article>
                ))}
              </div>
            ) : (
              <div className="models-directory-empty">
                <div className="models-empty-mark" aria-hidden>＋</div>
                <div><strong>{t('models.emptyTitle')}</strong><p>{t('models.emptyDescription')}</p></div>
                <button type="button" className="btn-primary" onClick={() => setAdding(true)}>{t('models.addFirstProvider')}</button>
              </div>
            )}

            {adding && (
              <div className="models-add-panel">
                <div className="models-add-heading">
                  <div><h3>{t('models.addProviderTitle')}</h3><p>{t('models.addProviderDescription')}</p></div>
                  <button type="button" className="models-close" onClick={() => setAdding(false)} aria-label={t('common.close')}>×</button>
                </div>
                <div className="models-provider-grid">
                  <Field label={t('models.providerType')} help={t('models.providerTypeHelp')}>
                    <select className="admin-select models-input" aria-label={t('models.providerType')} value={addType} onChange={(e) => {
                      const next = e.target.value === 'magpie' ? 'magpie' : 'openai-compatible'
                      setAddType(next)
                      setAddName(next === 'magpie' ? 'Magpie' : 'OpenAI-compatible provider')
                      setAddBaseUrl(next === 'magpie' ? 'http://127.0.0.1:3425/v1' : '')
                      setAddApiKey('')
                      setAddCatalogItems([])
                    }}>
                      <option value="magpie">Magpie Gateway</option>
                      <option value="openai-compatible">{t('models.providerOpenAI')}</option>
                    </select>
                  </Field>
                  <Field label={t('models.providerName')} help={t('models.providerNameHelp')}>
                    <input className="admin-input models-input" aria-label={t('models.providerName')} value={addName} onChange={(e) => setAddName(e.target.value)} maxLength={200} />
                  </Field>
                  <Field label={t('models.baseUrl')} help={t(addType === 'magpie' ? 'models.magpieBaseUrlHelp' : 'models.baseUrlHelp')}>
                    <input className="admin-input models-input models-mono" aria-label={t('models.baseUrl')} value={addBaseUrl} onChange={(e) => setAddBaseUrl(e.target.value)} placeholder={t('models.baseUrlPlaceholder')} type="url" spellCheck={false} />
                  </Field>
                  <Field label={t('models.apiKey')} help={t(addType === 'magpie' ? 'models.magpieApiKeyHelp' : 'models.apiKeyHelp')}>
                    <input className="admin-input models-input models-mono" aria-label={t('models.apiKey')} value={addApiKey} onChange={(e) => setAddApiKey(e.target.value)} type="password" autoComplete="new-password" placeholder={t(addType === 'magpie' ? 'models.magpieApiKeyPlaceholder' : 'models.apiKeyPlaceholder')} spellCheck={false} />
                  </Field>
                </div>
                <div className="models-add-catalog-row">
                  <button type="button" className="btn-ghost models-catalog-button" onClick={() => void loadAddCatalog()} disabled={addCatalogLoading || addBusy}>
                    {addCatalogLoading ? t('models.catalogLoading') : t('models.catalogLoad')}
                  </button>
                  {addCatalogItems.length > 0 && <span>{t('models.catalogLoaded', { count: addCatalogItems.length })}{addCatalogItems.some((id) => id.startsWith('group/')) ? ` ${t('models.magpieGroupsIncluded')}` : ''}</span>}
                </div>
                {addCatalogItems.length > 0 && (
                  <div className="models-add-catalog-preview">
                    {addCatalogItems.slice(0, 60).map((id) => <code key={id}>{id}</code>)}
                    {addCatalogItems.length > 60 && <span>+{addCatalogItems.length - 60}</span>}
                  </div>
                )}
                <div className="models-add-actions">
                  <button type="button" className="btn-ghost" onClick={() => setAdding(false)} disabled={addBusy}>{t('common.cancel')}</button>
                  <button type="button" className="btn-primary" onClick={() => void addProvider()} disabled={addBusy || !addName.trim()}>{addBusy ? t('models.addingProvider') : t('models.addProvider')}</button>
                </div>
              </div>
            )}
          </section>

          <section className="models-engine-directory" aria-labelledby="models-engines-heading">
            <div className="models-section-heading">
              <div>
                <h2 id="models-engines-heading">{t('models.localEnginesTitle')}</h2>
                <p>{t('models.localEnginesDescription')}</p>
              </div>
              <button type="button" className="btn-ghost" onClick={() => void refreshEngines()} disabled={enginesLoading}>{t('models.refreshEngines')}</button>
            </div>
            {enginesLoading ? (
              <div className="models-directory-loading">{t('models.loadingEngines')}</div>
            ) : localEngineRows.length === 0 ? (
              <div className="models-directory-empty">
                <div className="models-empty-mark" aria-hidden>◇</div>
                <div><strong>{t('models.noLocalEnginesTitle')}</strong><p>{t('models.noLocalEnginesDescription')}</p></div>
              </div>
            ) : (
              <div className="models-engine-list">
                {localEngineRows.map(({ computer, engineId, detected }) => {
                  const catalog = detected?.modelCatalog
                  const defaults = computer.engineDefaults?.[engineId]
                  const isEditing = editingEngine?.computerId === computer.id && editingEngine.engineId === engineId
                  const modelListId = `engine-models-${computer.id}-${engineId}`
                  return (
                    <article key={`${computer.id}:${engineId}`} className="models-engine-card">
                      <div className="models-engine-top">
                        <span className="models-engine-icon" aria-hidden>{engineId === 'codex' ? 'C' : engineId === 'pi' ? 'π' : '⌘'}</span>
                        <div className="models-engine-ident">
                          <strong>{engineLabel(engineId)}</strong>
                          <span>{computer.name} · {computer.status === 'online' ? t('models.computerOnline') : computer.status === 'busy' ? t('models.computerBusy') : t('models.computerOffline')}</span>
                        </div>
                        <span className="models-engine-model-count">{catalog?.models.length ? t('models.localModelsCount', { count: catalog.models.length }) : t('models.localModelsUnknown')}</span>
                      </div>
                      <div className="models-engine-source">
                        {engineId === 'codex' ? t('models.codexNativeOAuthSource')
                          : engineId === 'claude' ? t('models.claudeLocalSource')
                            : t('models.localProviderSource')}
                      </div>
                      {detected?.providerProfiles?.length ? (
                        <div className="models-local-profiles">
                          <span>{t('models.localProviderProfiles')}</span>
                          {detected.providerProfiles.map((profile) => <code key={profile.id}>{profile.label}</code>)}
                        </div>
                      ) : null}
                      {!isEditing ? (
                        <div className="models-engine-bottom">
                          <div className="models-engine-defaults">
                            <span>{t('models.localEngineDefault')}: <code>{defaults?.model || catalog?.defaultModel || t('models.followLocalDefault')}</code></span>
                            {defaults?.fastModel && <span>{t('models.localFastDefault')}: <code>{defaults.fastModel}</code></span>}
                          </div>
                          <button type="button" className="btn-ghost models-engine-configure" onClick={() => editEngine(computer, engineId)}>{t('models.configureLocalEngine')}</button>
                        </div>
                      ) : (
                        <div className="models-engine-edit">
                          <label className="models-engine-field">
                            <span>{t('models.localEngineDefault')}</span>
                            <input className="admin-input models-input models-mono" list={`${modelListId}-main`} value={engineModelInput} onChange={(e) => setEngineModelInput(e.target.value)} placeholder={catalog?.defaultModel ?? t('models.followLocalDefault')} />
                            <datalist id={`${modelListId}-main`}>{catalog?.models.map((model) => <option value={model.id} key={model.id} />)}</datalist>
                          </label>
                          {catalog?.fastModelScope !== 'unsupported' && (
                            <label className="models-engine-field">
                              <span>{t('models.localFastDefault')}</span>
                              <input className="admin-input models-input models-mono" list={`${modelListId}-fast`} value={engineFastModelInput} onChange={(e) => setEngineFastModelInput(e.target.value)} placeholder={catalog?.defaultFastModel ?? t('models.followLocalDefault')} />
                              <datalist id={`${modelListId}-fast`}>{catalog?.models.map((model) => <option value={model.id} key={model.id} />)}</datalist>
                            </label>
                          )}
                          <div className="models-engine-edit-actions">
                            <button type="button" className="btn-ghost" onClick={() => setEditingEngine(null)} disabled={savingEngine}>{t('common.cancel')}</button>
                            <button type="button" className="btn-primary" onClick={() => void saveEngine()} disabled={savingEngine}>{savingEngine ? t('common.saving') : t('models.saveLocalEngine')}</button>
                          </div>
                        </div>
                      )}
                      {engineId === 'codex' && (
                        <div className="models-codex-login">
                          <span>{t('models.codexOAuthNote')}</span>
                          <code>npx cumora agent computer --codex-login</code>
                          <button type="button" className="models-copy-command" onClick={() => void copyText('npx cumora agent computer --codex-login').catch((e) => setError(e instanceof Error ? e.message : String(e)))}>{t('models.copyLoginCommand')}</button>
                        </div>
                      )}
                      {catalog?.models.length ? (
                        <details className="models-engine-catalog">
                          <summary>{t('models.showLocalModelCatalog', { count: catalog.models.length })}</summary>
                          <div>{catalog.models.slice(0, 80).map((model) => <code key={model.id}>{model.id}</code>)}</div>
                        </details>
                      ) : null}
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          <section className="models-panel models-active-panel" aria-labelledby="models-provider-heading">
            <div className="models-panel-head">
              <div>
                <div className="models-active-kicker">{t('models.activeConfiguration')}</div>
                <h2 id="models-provider-heading">{activeProvider?.providerName ?? t('models.noProviderTitle')}</h2>
                <p>{activeProvider ? t('models.activeProviderDescription') : t('models.noProviderDescription')}</p>
              </div>
              <div className={`models-provider-mark${activeProvider?.providerType === 'magpie' ? ' is-magpie' : ''}`} aria-hidden>
                {activeProvider?.providerType === 'magpie' ? 'M' : '↗'}
              </div>
            </div>

            {activeProvider ? (
              <>
                <div className="models-provider-grid models-active-fields">
                  <Field label={t('models.providerName')} help={t('models.providerNameHelp')}>
                    <input className="admin-input models-input" aria-label={t('models.providerName')} value={providerName} onChange={(e) => { setProviderName(e.target.value); setDirty(true) }} maxLength={200} />
                  </Field>
                  <Field label={t('models.baseUrl')} help={t(providerType === 'magpie' ? 'models.magpieBaseUrlHelp' : 'models.baseUrlHelp')}>
                    <input className="admin-input models-input models-mono" aria-label={t('models.baseUrl')} value={baseUrl} onChange={(e) => { setBaseUrl(e.target.value); setDirty(true) }} placeholder={t('models.baseUrlPlaceholder')} type="url" spellCheck={false} />
                  </Field>
                  <Field label={t('models.apiKey')} help={activeProvider.apiKeySource === 'database' ? t('models.apiKeyConfigured') : t(providerType === 'magpie' ? 'models.magpieApiKeyHelp' : 'models.apiKeyHelp')}>
                    <input className="admin-input models-input models-mono" aria-label={t('models.apiKey')} value={apiKey} onChange={(e) => { setApiKey(e.target.value); setClearApiKey(false); setDirty(true) }} type="password" autoComplete="new-password" placeholder={activeProvider.apiKeySource === 'database' ? t('models.apiKeyKeepPlaceholder') : providerType === 'magpie' ? t('models.magpieApiKeyPlaceholder') : t('models.apiKeyPlaceholder')} spellCheck={false} />
                    {activeProvider.apiKeySource === 'database' && <button type="button" className={`models-clear-key${clearApiKey ? ' is-selected' : ''}`} aria-pressed={clearApiKey} onClick={() => { setClearApiKey((value) => !value); setApiKey(''); setDirty(true) }}>{clearApiKey ? t('models.apiKeyWillClear') : t('models.clearApiKey')}</button>}
                  </Field>
                </div>
                <div className="models-security-note"><span aria-hidden>◆</span><p>{t('models.secretNote')}</p></div>

                <section className="models-workloads" aria-labelledby="models-workloads-heading">
                  <div className="models-section-heading">
                    <div>
                      <h3 id="models-workloads-heading">{t('models.workloadsHeading')}</h3>
                      <p>{t('models.workloadsDescription')}</p>
                    </div>
                    <button type="button" className="btn-ghost models-catalog-button" onClick={() => void loadCatalog()} disabled={loadingCatalog || saving}>
                      {loadingCatalog ? t('models.catalogLoading') : t('models.catalogLoad')}
                    </button>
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
                          <input className="admin-input models-input models-mono" list="cumora-server-model-catalog" value={models[item.key]} onChange={(e) => updateModel(item.key, e.target.value)} maxLength={200} spellCheck={false} placeholder={t('models.modelPlaceholder')} />
                        </label>
                      </div>
                    ))}
                  </div>
                  <datalist id="cumora-server-model-catalog">{catalogItems.map((id) => <option value={id} key={id} />)}</datalist>
                  {catalogItems.length > 0 && <div className="models-catalog-count">{t('models.catalogCount', { count: catalogItems.length })}{catalogItems.some((id) => id.startsWith('group/')) && ` ${t('models.magpieGroupsIncluded')}`}</div>}
                </section>

                <section className="models-workloads models-combinations" aria-labelledby="models-combinations-heading">
                  <div className="models-section-heading">
                    <div>
                      <h3 id="models-combinations-heading">{t('models.combinationsHeading')}</h3>
                      <p>{t('models.combinationsDescription')}</p>
                    </div>
                    <button type="button" className="btn-ghost models-catalog-button" onClick={addCombination} disabled={saving}>
                      {t('models.addCombination')}
                    </button>
                  </div>
                  {combinations.length === 0 ? (
                    <div className="models-directory-empty">
                      <div className="models-empty-mark" aria-hidden>◇</div>
                      <div><strong>{t('models.combinationsEmptyTitle')}</strong><p>{t('models.combinationsEmptyDescription')}</p></div>
                    </div>
                  ) : (
                    <div className="models-combination-list">
                      {combinations.map((combination, index) => (
                        <div className="models-combination-card" key={combination.id || `new-${index}`}>
                          <div className="models-combination-top">
                            <input
                              className="admin-input models-input"
                              aria-label={t('models.combinationName')}
                              placeholder={t('models.combinationNamePlaceholder')}
                              value={combination.name}
                              maxLength={80}
                              onChange={(e) => updateCombination(index, { name: e.target.value })}
                            />
                            <button type="button" className="models-provider-remove models-combination-remove" onClick={() => removeCombination(index)} aria-label={t('models.removeCombination', { name: combination.name || t('models.combinationUnnamed') })}>×</button>
                          </div>
                          <div className="models-combination-fields">
                            {(['agent', 'support', 'compaction'] as const).map((tier) => (
                              <label className="models-engine-field" key={tier}>
                                <span>{t(messageKey(tier === 'agent' ? 'models.combinationAgent' : tier === 'support' ? 'models.combinationSupport' : 'models.combinationCompaction'))}</span>
                                <input
                                  className="admin-input models-input models-mono"
                                  list="cumora-server-model-catalog"
                                  value={combination.models[tier]}
                                  maxLength={200}
                                  spellCheck={false}
                                  placeholder={t(tier === 'agent' ? 'models.combinationAgentPlaceholder' : 'models.combinationTierPlaceholder')}
                                  onChange={(e) => updateCombination(index, { models: { ...combination.models, [tier]: e.target.value } })}
                                />
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <div className="models-footer-note"><span className="models-note-mark" aria-hidden>i</span><p>{t('models.runtimeNote')}</p></div>
              </>
            ) : (
              <div className="models-env-summary">
                <p>{t('models.noProviderSummary')}</p>
              </div>
            )}
          </section>

          <div className="models-actions">
            <div className="models-action-right">
              {activeProvider && <button type="button" className="btn-ghost" onClick={() => void test()} disabled={testing || saving || dirty || !(activeProvider.apiKeyConfigured || activeProvider.providerType === 'magpie')}>{testing ? t('models.testing') : t('models.testConnection')}</button>}
              {activeProvider && <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving}>{saving ? t('common.saving') : t('models.save')}</button>}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Field({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return <div className="models-field"><div className="models-field-label">{label}</div>{children}<div className="models-field-help">{help}</div></div>
}
