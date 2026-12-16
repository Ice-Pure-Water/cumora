/**
 * Server model provider directory.
 *
 * Provider secrets are encrypted at rest in app_settings using a key derived
 * from AGENT_RUNTIME_SECRET. The API returns provider metadata and whether a
 * key exists; plaintext keys are accepted only on create/update and are never
 * returned. Existing environment variables remain the fallback when no
 * database provider is active.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { pool } from './db/pool.js'
import { env } from './env.js'

const SETTING_KEY = 'cumora' + '.server_model_config.v1'
const CACHE_TTL_MS = 30_000
const MAX_TEXT = 200
const MAGPIE_DEFAULT_BASE_URL = 'http://127.0.0.1:3425/v1'

export type ServerModelProviderType = 'openai-compatible' | 'magpie'
export type ModelUse = 'agent' | 'support' | 'compaction' | 'image' | 'embedding'

export interface ServerModelSettings {
  providerType: ServerModelProviderType
  providerName: string
  baseUrl: string
  models: Record<ModelUse, string>
}

interface StoredProvider extends ServerModelSettings {
  id: string
  apiKeyCiphertext: string | null
  catalogModels: string[]
}

interface StoredDirectory {
  providers: StoredProvider[]
  activeProviderId: string | null
}

export interface PublicProvider extends ServerModelSettings {
  id: string
  catalogModels: string[]
  apiKeyConfigured: boolean
  apiKeySource: 'environment' | 'database' | 'none'
}

export interface PublicServerModelSettings extends ServerModelSettings {
  apiKeyConfigured: boolean
  apiKeySource: 'environment' | 'database' | 'none'
  source: 'environment' | 'directory'
  activeProviderId: string | null
  providers: PublicProvider[]
}

export interface RuntimeServerModelSettings extends ServerModelSettings {
  providerId: string | null
  apiKey: string
}

const ENV_DEFAULTS: ServerModelSettings = {
  providerType: 'openai-compatible',
  providerName: env.OPENAI_PROVIDER_NAME.trim() || 'OpenAI-compatible provider',
  baseUrl: env.OPENAI_BASE_URL.trim().replace(/\/+$/, ''),
  models: {
    agent: env.OPENAI_MODEL,
    support: env.OPENAI_MODEL_SUPPORT,
    compaction: env.OPENAI_COMPACTION_MODEL,
    image: env.OPENAI_IMAGE_MODEL,
    embedding: env.OPENAI_EMBEDDING_MODEL,
  },
}

let cached: { directory: StoredDirectory | null; loadedAt: number } | null = null

function encryptionKey(): Buffer {
  return createHash('sha256')
    .update('cumora:server-model-config:v1:')
    .update(env.AGENT_RUNTIME_SECRET)
    .digest()
}

function encryptSecret(secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.')
}

function decryptSecret(value: string): string {
  const [version, ivText, tagText, encryptedText] = value.split('.')
  if (version !== 'v1' || !ivText || !tagText || !encryptedText) {
    throw new Error('stored model provider key has an unsupported format')
  }
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivText, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedText, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

function cleanText(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} must be text`)
  const text = value.trim()
  if (text.length > MAX_TEXT || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) {
    throw new Error(`${label} is invalid or too long`)
  }
  return text
}

function cleanApiKey(value: unknown): string {
  if (typeof value !== 'string') throw new Error('API key must be text')
  const key = value.trim()
  if (key.length > 8192 || /[\x00-\x1f\x7f]/.test(key)) throw new Error('API key is invalid or too long')
  return key
}

function cleanBaseUrl(value: unknown): string {
  const baseUrl = cleanText(value, 'base URL').replace(/\/+$/, '')
  if (!baseUrl) return ''
  if (baseUrl.length > 500) throw new Error('base URL is too long')
  let parsed: URL
  try { parsed = new URL(baseUrl) } catch { throw new Error('base URL must be a valid http(s) URL') }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('base URL must use http or https')
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('base URL must not contain credentials, query parameters, or a fragment')
  }
  return baseUrl
}

function cleanProviderType(value: unknown): ServerModelProviderType {
  if (value === 'magpie' || value === 'openai-compatible') return value
  throw new Error('unsupported provider type')
}

function cleanCatalogModels(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const ids = value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200)
  return [...new Set(ids)].slice(0, 2_000)
}

function cleanModels(value: unknown, fallback = ENV_DEFAULTS.models): Record<ModelUse, string> {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  const model = (key: ModelUse) => cleanText(raw[key] ?? fallback[key], `${key} model`) || fallback[key]
  return {
    agent: model('agent'),
    support: model('support'),
    compaction: model('compaction'),
    image: model('image'),
    embedding: model('embedding'),
  }
}

function parseProvider(value: unknown): StoredProvider | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  try {
    const id = cleanText(raw.id, 'provider id')
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)) return null
    const providerType = cleanProviderType(raw.providerType)
    return {
      id,
      providerType,
      providerName: cleanText(raw.providerName ?? '', 'provider name') || 'Model provider',
      baseUrl: cleanBaseUrl(raw.baseUrl ?? ''),
      models: cleanModels(raw.models),
      apiKeyCiphertext: typeof raw.apiKeyCiphertext === 'string' ? raw.apiKeyCiphertext : null,
      catalogModels: cleanCatalogModels(raw.catalogModels),
    }
  } catch {
    return null
  }
}

function parseDirectory(value: unknown): StoredDirectory | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  // Migration in place from the first single-provider page format.
  if (Array.isArray(raw.providers)) {
    const providers = raw.providers.map(parseProvider).filter((provider): provider is StoredProvider => provider !== null)
    const activeProviderId = typeof raw.activeProviderId === 'string'
      && providers.some((provider) => provider.id === raw.activeProviderId)
      ? raw.activeProviderId
      : null
    return { providers, activeProviderId }
  }
  try {
    const providerType = cleanProviderType(raw.providerType)
    const models = cleanModels(raw.models)
    return {
      activeProviderId: 'server-default',
      providers: [{
        id: 'server-default',
        providerType,
        providerName: cleanText(raw.providerName ?? ENV_DEFAULTS.providerName, 'provider name') || ENV_DEFAULTS.providerName,
        baseUrl: cleanBaseUrl(raw.baseUrl ?? ENV_DEFAULTS.baseUrl),
        models,
        apiKeyCiphertext: typeof raw.apiKeyCiphertext === 'string' ? raw.apiKeyCiphertext : null,
        catalogModels: [],
      }],
    }
  } catch {
    return null
  }
}

async function readStored(force = false): Promise<StoredDirectory | null> {
  if (!force && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.directory
  const { rows } = await pool.query<{ value: unknown }>(
    `SELECT value FROM app_settings WHERE key = $1 LIMIT 1`, [SETTING_KEY],
  )
  const directory = rows[0] ? parseDirectory(rows[0].value) : null
  cached = { directory, loadedAt: Date.now() }
  return directory
}

export async function initializeModelSettings(): Promise<void> {
  await readStored(true)
}

function activeProvider(directory: StoredDirectory | null): StoredProvider | null {
  if (!directory?.activeProviderId) return null
  return directory.providers.find((provider) => provider.id === directory.activeProviderId) ?? null
}

function publicProvider(provider: StoredProvider, active = false): PublicProvider {
  return {
    id: provider.id,
    catalogModels: [...provider.catalogModels],
    providerType: provider.providerType,
    providerName: provider.providerName,
    baseUrl: provider.baseUrl,
    models: { ...provider.models },
    apiKeyConfigured: !!(provider.apiKeyCiphertext || (provider.providerType === 'openai-compatible' && env.OPENAI_API_KEY)),
    apiKeySource: provider.apiKeyCiphertext ? 'database'
      : provider.providerType === 'openai-compatible' && env.OPENAI_API_KEY ? 'environment' : 'none',
  }
}

export function serverModelDefaults(): ServerModelSettings {
  const directory = cached?.directory ?? null
  const provider = activeProvider(directory)
  return provider ? {
    providerType: provider.providerType,
    providerName: provider.providerName,
    baseUrl: provider.baseUrl,
    models: { ...provider.models },
  } : ENV_DEFAULTS
}

export async function publicServerModelSettings(): Promise<PublicServerModelSettings> {
  const directory = await readStored()
  const active = activeProvider(directory)
  const defaults = active ?? ENV_DEFAULTS
  const envKeyApplies = !active || active.providerType === 'openai-compatible'
  return {
    providerType: defaults.providerType,
    providerName: defaults.providerName,
    baseUrl: defaults.baseUrl,
    models: { ...defaults.models },
    apiKeyConfigured: !!(active?.apiKeyCiphertext || (envKeyApplies && env.OPENAI_API_KEY)
      || active?.providerType === 'magpie'),
    apiKeySource: active?.apiKeyCiphertext ? 'database'
      : envKeyApplies && env.OPENAI_API_KEY ? 'environment' : 'none',
    source: active ? 'directory' : 'environment',
    activeProviderId: active?.id ?? null,
    providers: (directory?.providers ?? []).map((provider) => publicProvider(provider, provider.id === active?.id)),
  }
}

async function decryptProviderKey(provider: StoredProvider | null): Promise<string> {
  if (provider?.apiKeyCiphertext) {
    try { return decryptSecret(provider.apiKeyCiphertext) }
    catch (error) {
      console.error(`[model-config] provider ${provider.id} key could not be decrypted`, error)
    }
  }
  if (!provider || provider.providerType === 'openai-compatible') return env.OPENAI_API_KEY
  return provider.providerType === 'magpie' ? 'magpie-local' : ''
}

export async function runtimeServerModelSettings(): Promise<RuntimeServerModelSettings> {
  const directory = await readStored()
  const provider = activeProvider(directory)
  if (!provider) return { ...ENV_DEFAULTS, providerId: null, apiKey: env.OPENAI_API_KEY }
  return {
    providerId: provider.id,
    providerType: provider.providerType,
    providerName: provider.providerName,
    baseUrl: provider.baseUrl,
    models: { ...provider.models },
    apiKey: await decryptProviderKey(provider),
  }
}

async function persistDirectory(directory: StoredDirectory, updatedBy: string): Promise<void> {
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ($1, $2::jsonb, NOW(), $3)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [SETTING_KEY, JSON.stringify(directory), updatedBy],
  )
  cached = { directory, loadedAt: Date.now() }
}

export async function addServerModelProvider(args: {
  providerType: unknown
  providerName: unknown
  baseUrl: unknown
  apiKey?: unknown
  catalogModels?: unknown
  updatedBy: string
}): Promise<PublicServerModelSettings> {
  const directory = await readStored() ?? { providers: [], activeProviderId: null }
  if (directory.providers.length >= 32) throw new Error('provider directory is full (maximum 32)')
  const providerType = cleanProviderType(args.providerType)
  const providerName = cleanText(args.providerName, 'provider name')
  if (!providerName) throw new Error('provider name is required')
  const baseUrl = cleanBaseUrl(args.baseUrl)
  if (directory.providers.some((provider) => provider.providerName.toLowerCase() === providerName.toLowerCase())) {
    throw new Error('a provider with this name already exists')
  }
  const key = args.apiKey === undefined ? '' : cleanApiKey(args.apiKey)
  const provider: StoredProvider = {
    id: `provider-${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    providerType,
    providerName,
    baseUrl: baseUrl || (providerType === 'magpie' ? MAGPIE_DEFAULT_BASE_URL : env.OPENAI_BASE_URL),
    models: cleanModels({}),
    apiKeyCiphertext: key ? encryptSecret(key) : null,
    catalogModels: cleanCatalogModels(args.catalogModels),
  }
  const next = {
    providers: [...directory.providers, provider],
    activeProviderId: directory.activeProviderId ?? provider.id,
  }
  await persistDirectory(next, args.updatedBy)
  return publicServerModelSettings()
}

export async function selectServerModelProvider(args: {
  providerId: unknown
  updatedBy: string
}): Promise<PublicServerModelSettings> {
  const providerId = cleanText(args.providerId, 'provider id')
  const directory = await readStored()
  if (!directory?.providers.some((provider) => provider.id === providerId)) throw new Error('provider not found')
  await persistDirectory({ ...directory, activeProviderId: providerId }, args.updatedBy)
  return publicServerModelSettings()
}

export async function removeServerModelProvider(args: {
  providerId: unknown
  updatedBy: string
}): Promise<PublicServerModelSettings> {
  const providerId = cleanText(args.providerId, 'provider id')
  const directory = await readStored()
  if (!directory?.providers.some((provider) => provider.id === providerId)) throw new Error('provider not found')
  const providers = directory.providers.filter((provider) => provider.id !== providerId)
  const activeProviderId = directory.activeProviderId === providerId ? null : directory.activeProviderId
  await persistDirectory({ providers, activeProviderId }, args.updatedBy)
  return publicServerModelSettings()
}

export async function saveServerModelSettings(args: {
  providerType: unknown
  providerName: unknown
  baseUrl: unknown
  models: unknown
  apiKey?: unknown
  clearApiKey?: unknown
  updatedBy: string
}): Promise<PublicServerModelSettings> {
  const directory = await readStored()
  const active = activeProvider(directory)
  if (!active) {
    const providerType = cleanProviderType(args.providerType)
    const providerName = cleanText(args.providerName, 'provider name') || (providerType === 'magpie' ? 'Magpie' : 'OpenAI-compatible provider')
    const keyText = args.apiKey === undefined ? '' : cleanApiKey(args.apiKey)
    const provider: StoredProvider = {
      id: `provider-${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      providerType,
      providerName,
      baseUrl: cleanBaseUrl(args.baseUrl) || providerBaseUrl(providerType, ''),
      models: cleanModels(args.models),
      apiKeyCiphertext: keyText ? encryptSecret(keyText) : null,
      catalogModels: [],
    }
    const providers = directory?.providers ?? []
    if (providers.some((item) => item.providerName.toLowerCase() === providerName.toLowerCase())) {
      throw new Error('a provider with this name already exists')
    }
    await persistDirectory({ providers: [...providers, provider], activeProviderId: provider.id }, args.updatedBy)
    return publicServerModelSettings()
  }
  const providerType = cleanProviderType(args.providerType)
  const keyText = args.apiKey === undefined ? '' : cleanApiKey(args.apiKey)
  const clearApiKey = args.clearApiKey === true
  const nextProvider: StoredProvider = {
    ...active,
    providerType,
    providerName: cleanText(args.providerName, 'provider name') || active.providerName,
    baseUrl: cleanBaseUrl(args.baseUrl),
    models: cleanModels(args.models),
    apiKeyCiphertext: clearApiKey
      ? null
      : keyText
        ? encryptSecret(keyText)
        : active.providerType === providerType
          ? active.apiKeyCiphertext
          : null,
  }
  const providers = (directory?.providers ?? []).map((provider) => provider.id === active.id ? nextProvider : provider)
  await persistDirectory({ providers, activeProviderId: nextProvider.id }, args.updatedBy)
  return publicServerModelSettings()
}

export async function resetServerModelSettings(): Promise<PublicServerModelSettings> {
  await pool.query(`DELETE FROM app_settings WHERE key = $1`, [SETTING_KEY])
  cached = { directory: null, loadedAt: Date.now() }
  return publicServerModelSettings()
}

function providerBaseUrl(providerType: ServerModelProviderType, baseUrl: string): string {
  if (baseUrl) return baseUrl
  if (providerType === 'magpie') return MAGPIE_DEFAULT_BASE_URL
  return env.OPENAI_BASE_URL
}

export async function testServerProviderConnection(): Promise<{ ok: true; detail: string }> {
  const config = await runtimeServerModelSettings()
  if (!config.apiKey) throw new Error('API key is not configured')
  const { default: OpenAI } = await import('openai')
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: providerBaseUrl(config.providerType, config.baseUrl) || undefined,
    maxRetries: 0,
    timeout: 15_000,
  })
  try {
    await client.responses.create({
      model: config.models.support,
      input: 'Reply with exactly: OK',
      max_output_tokens: 24,
      reasoning: { effort: 'minimal' },
    })
  } catch (error) {
    const raw = error instanceof Error ? error.message : 'provider request failed'
    const safe = config.apiKey ? raw.split(config.apiKey).join('[hidden]') : raw
    throw new Error(safe.slice(0, 220))
  }
  return { ok: true, detail: config.models.support }
}

export async function fetchServerModelCatalog(args: {
  providerType: unknown
  baseUrl: unknown
  apiKey?: unknown
  providerId?: unknown
  updatedBy?: string
}): Promise<string[]> {
  const providerType: ServerModelProviderType = args.providerType === 'magpie' ? 'magpie' : 'openai-compatible'
  const baseUrl = providerBaseUrl(providerType, cleanBaseUrl(args.baseUrl))
  if (!baseUrl) throw new Error('API base URL is required to load a model list')
  const directory = await readStored()
  const requestedProvider = typeof args.providerId === 'string'
    ? directory?.providers.find((item) => item.id === args.providerId) ?? null
    : activeProvider(directory)
  const provider = requestedProvider
    && requestedProvider.providerType === providerType
    && providerBaseUrl(requestedProvider.providerType, requestedProvider.baseUrl) === baseUrl
    ? requestedProvider
    : null
  const suppliedKey = args.apiKey === undefined ? '' : cleanApiKey(args.apiKey)
  const savedKey = provider?.providerType === providerType ? await decryptProviderKey(provider) : ''
  const apiKey = suppliedKey || savedKey
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/models`
  let response: Response
  try {
    response = await fetch(endpoint, {
      headers: {
        accept: 'application/json',
        ...(apiKey && !(providerType === 'magpie' && apiKey === 'magpie-local') ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    const raw = error instanceof Error ? error.message : 'provider request failed'
    throw new Error((apiKey ? raw.split(apiKey).join('[hidden]') : raw).slice(0, 220))
  }
  if (!response.ok) throw new Error(`model catalog returned HTTP ${response.status}`)
  const text = await response.text()
  if (text.length > 2_000_000) throw new Error('model catalog response is too large')
  let body: unknown
  try { body = JSON.parse(text) } catch { throw new Error('model catalog returned invalid JSON') }
  if (!body || typeof body !== 'object' || !Array.isArray((body as { data?: unknown }).data)) {
    throw new Error('model catalog must return an OpenAI-compatible { data: [{ id }] } response')
  }
  const ids = (body as { data: unknown[] }).data
    .slice(0, 2_000)
    .map((item) => item && typeof item === 'object' ? (item as { id?: unknown }).id : null)
    .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200)
  const catalogModels = [...new Set(ids)].sort((a, b) => {
    const aGroup = a.startsWith('group/') ? 0 : 1
    const bGroup = b.startsWith('group/') ? 0 : 1
    return aGroup - bGroup || a.localeCompare(b)
  })
  if (typeof args.providerId === 'string' && args.updatedBy) {
    const latest = await readStored(true)
    const target = latest?.providers.find((item) => item.id === args.providerId)
    if (target && target.providerType === providerType && target.baseUrl === cleanBaseUrl(args.baseUrl)) {
      const providers = latest!.providers.map((item) => item.id === target.id ? { ...item, catalogModels } : item)
      await persistDirectory({ ...latest!, providers }, args.updatedBy)
    }
  }
  return catalogModels
}
