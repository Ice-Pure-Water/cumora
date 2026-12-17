/**
 * Server model directory.
 *
 * Providers, model catalogs, workload model IDs and bot model combinations are
 * stored together in app_settings. Provider secrets are encrypted at rest with
 * a key derived from AGENT_RUNTIME_SECRET; plaintext keys are accepted only on
 * create/update and are never returned to clients.
 *
 * Model configuration lives here — not in deployment environment variables.
 * When no provider is configured the directory reports `source: 'none'` and
 * server-side model calls fail with an explicit setup error.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { pool } from './db/pool.js'
import { env } from './env.js'
import { parseModelId } from './agents/computer/model-id.js'

const SETTING_KEY = 'cumora' + '.server_model_config.v1'
const CACHE_TTL_MS = 30_000
const MAX_TEXT = 200
const MAX_COMBINATIONS = 24
const MAGPIE_DEFAULT_BASE_URL = 'http://127.0.0.1:3425/v1'

export type ServerModelProviderType = 'openai-compatible' | 'magpie'
export type ModelUse = 'agent' | 'support' | 'compaction' | 'image' | 'embedding'
export type CombinationModelUse = 'agent' | 'support' | 'compaction'

export interface ServerModelSettings {
  providerType: ServerModelProviderType
  providerName: string
  baseUrl: string
  models: Record<ModelUse, string>
}

/** A reusable, bot-selectable set of models. A bot stores `combo:<id>` in
 * its model field and resolves main/fast/summary models from this entry. */
export interface ModelCombination {
  id: string
  name: string
  models: Record<CombinationModelUse, string>
}

interface StoredProvider extends ServerModelSettings {
  id: string
  apiKeyCiphertext: string | null
  catalogModels: string[]
  combinations: ModelCombination[]
}

interface StoredDirectory {
  providers: StoredProvider[]
  activeProviderId: string | null
}

export interface PublicProvider extends ServerModelSettings {
  id: string
  catalogModels: string[]
  combinations: ModelCombination[]
  apiKeyConfigured: boolean
  apiKeySource: 'database' | 'none'
}

export interface PublicServerModelSettings extends ServerModelSettings {
  apiKeyConfigured: boolean
  apiKeySource: 'database' | 'none'
  source: 'directory' | 'none'
  activeProviderId: string | null
  providers: PublicProvider[]
  combinations: ModelCombination[]
}

/** Workspace-safe projection for bot editors: no credentials or URLs. */
export interface PublicModelDirectory {
  configured: boolean
  providerName: string | null
  models: Record<ModelUse, string>
  catalogModels: string[]
  combinations: ModelCombination[]
}

export interface RuntimeServerModelSettings extends ServerModelSettings {
  providerId: string | null
  combinations: ModelCombination[]
  apiKey: string
}

interface RuntimeModelSnapshot extends RuntimeServerModelSettings {}

const RUNTIME_SNAPSHOT_ENV = 'CUMORA_SERVER_MODEL_SETTINGS'
let runtimeSnapshot: RuntimeModelSnapshot | null | undefined

const EMPTY_MODELS: Record<ModelUse, string> = {
  agent: '',
  support: '',
  compaction: '',
  image: '',
  embedding: '',
}

const UNCONFIGURED_SERVER_MODEL_SETTINGS: ServerModelSettings = {
  providerType: 'openai-compatible',
  providerName: '',
  baseUrl: '',
  models: EMPTY_MODELS,
}

let cached: { directory: StoredDirectory | null; loadedAt: number } | null = null

/** Managed agent pods receive the active server model directory as one JSON
 *  runtime snapshot at spawn time. They have no DB access; this snapshot is
 *  runtime wiring from the directory, never a deployment configuration source. */
function readRuntimeSnapshot(): RuntimeModelSnapshot | null {
  if (runtimeSnapshot !== undefined) return runtimeSnapshot
  const raw = process.env[RUNTIME_SNAPSHOT_ENV]
  if (!raw) {
    runtimeSnapshot = null
    return null
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('snapshot must be an object')
    const providerId = typeof parsed.providerId === 'string' ? cleanText(parsed.providerId, 'provider id') : null
    const providerType = cleanProviderType(parsed.providerType)
    const providerName = cleanText(parsed.providerName ?? '', 'provider name') || 'Model provider'
    const baseUrl = cleanBaseUrl(parsed.baseUrl ?? '')
    const models = cleanModels(parsed.models)
    const combinations = cleanCombinations(parsed.combinations, { strict: false })
    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : ''
    runtimeSnapshot = { providerId, providerType, providerName, baseUrl, models, combinations, apiKey }
  } catch (error) {
    console.error('[model-config] invalid CUMORA_SERVER_MODEL_SETTINGS snapshot:', error instanceof Error ? error.message : error)
    runtimeSnapshot = null
  }
  return runtimeSnapshot
}

export function __setModelDirectoryForTesting(value: unknown): void {
  runtimeSnapshot = null
  cached = { directory: value === null ? null : parseDirectory(value), loadedAt: Date.now() }
}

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

function cleanModels(value: unknown, fallback: Record<ModelUse, string> = EMPTY_MODELS): Record<ModelUse, string> {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  const model = (key: ModelUse) => cleanText(raw[key] ?? fallback[key] ?? '', `${key} model`)
  return {
    agent: model('agent'),
    support: model('support'),
    compaction: model('compaction'),
    image: model('image'),
    embedding: model('embedding'),
  }
}

function cleanCombinationModels(value: unknown): Record<CombinationModelUse, string> {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  const model = (key: CombinationModelUse) => {
    const value = cleanText(raw[key] ?? '', `${key} model`)
    if (!value) return ''
    const parsed = parseModelId(value)
    if (!parsed) throw new Error(`${key} model is invalid`)
    return parsed
  }
  return {
    agent: model('agent'),
    support: model('support'),
    compaction: model('compaction'),
  }
}

function publicCombination(combination: ModelCombination): ModelCombination {
  return { id: combination.id, name: combination.name, models: { ...combination.models } }
}

function parseCombination(value: unknown): ModelCombination {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('combination must be an object')
  const raw = value as Record<string, unknown>
  const name = cleanText(raw.name ?? '', 'combination name')
  if (!name) throw new Error('combination name is required')
  const rawId = raw.id === undefined || raw.id === null || raw.id === ''
    ? `combo-${randomUUID().replace(/-/g, '').slice(0, 12)}`
    : cleanText(raw.id, 'combination id')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(rawId)) throw new Error('combination id is invalid')
  const models = cleanCombinationModels(raw.models)
  if (!models.agent) throw new Error('combination needs an agent model')
  return { id: rawId, name, models }
}

function cleanCombinations(
  value: unknown,
  opts: { strict: boolean; fallback?: ModelCombination[] },
): ModelCombination[] {
  if (value === undefined) return (opts.fallback ?? []).map(publicCombination)
  if (!Array.isArray(value)) {
    if (opts.strict) throw new Error('combinations must be an array')
    return (opts.fallback ?? []).map(publicCombination)
  }
  if (opts.strict && value.length > MAX_COMBINATIONS) throw new Error(`at most ${MAX_COMBINATIONS} combinations are allowed`)
  const result: ModelCombination[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const item of value.slice(0, MAX_COMBINATIONS)) {
    try {
      const combination = parseCombination(item)
      const nameKey = combination.name.toLowerCase()
      if (ids.has(combination.id) || names.has(nameKey)) {
        throw new Error('combination ids and names must be unique')
      }
      ids.add(combination.id)
      names.add(nameKey)
      result.push(combination)
    } catch (error) {
      if (opts.strict) throw error
    }
  }
  return result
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
      combinations: cleanCombinations(raw.combinations, { strict: false }),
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
    // Combinations are bot selections in the shared model directory, not
    // connection-local records. Normalize older/newer stored copies so provider
    // switches do not invalidate Bot references.
    const combinationOwner = providers.find((provider) => provider.id === activeProviderId) ?? providers[0]
    const combinations = combinationOwner?.combinations ?? []
    return {
      providers: providers.map((provider) => ({ ...provider, combinations: combinations.map(publicCombination) })),
      activeProviderId,
    }
  }
  try {
    const providerType = cleanProviderType(raw.providerType)
    const models = cleanModels(raw.models)
    return {
      activeProviderId: 'server-default',
      providers: [{
        id: 'server-default',
        providerType,
        providerName: cleanText(raw.providerName ?? '', 'provider name') || 'Model provider',
        baseUrl: cleanBaseUrl(raw.baseUrl ?? ''),
        models,
        apiKeyCiphertext: typeof raw.apiKeyCiphertext === 'string' ? raw.apiKeyCiphertext : null,
        catalogModels: [],
        combinations: [],
      }],
    }
  } catch {
    return null
  }
}

async function readStored(force = false): Promise<StoredDirectory | null> {
  const snapshot = readRuntimeSnapshot()
  if (snapshot) {
    return {
      activeProviderId: snapshot.providerId ?? 'runtime-snapshot',
      providers: [{
        id: snapshot.providerId ?? 'runtime-snapshot',
        providerType: snapshot.providerType,
        providerName: snapshot.providerName,
        baseUrl: snapshot.baseUrl,
        models: { ...snapshot.models },
        apiKeyCiphertext: null,
        catalogModels: [],
        combinations: snapshot.combinations.map(publicCombination),
      }],
    }
  }
  // Managed agent pods run with the HTTP runtime and have no database access;
  // their model directory arrives as the runtime snapshot above.
  if (process.env.CUMORA_RUNTIME_CLIENT === 'http' && process.env.CUMORA_AGENT_RUNTIME_TOKEN) return null
  if (!force && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.directory
  const { rows } = await pool.query<{ value: unknown }>(
    `SELECT value FROM app_settings WHERE key = $1 LIMIT 1`, [SETTING_KEY],
  )
  const directory = rows[0] ? parseDirectory(rows[0].value) : null
  cached = { directory, loadedAt: Date.now() }
  return directory
}

export async function initializeModelSettings(): Promise<void> {
  if (readRuntimeSnapshot()) return
  await readStored(true)
}

function activeProvider(directory: StoredDirectory | null): StoredProvider | null {
  if (!directory?.activeProviderId) return null
  return directory.providers.find((provider) => provider.id === directory.activeProviderId) ?? null
}

function publicProvider(provider: StoredProvider): PublicProvider {
  return {
    id: provider.id,
    catalogModels: [...provider.catalogModels],
    combinations: provider.combinations.map(publicCombination),
    providerType: provider.providerType,
    providerName: provider.providerName,
    baseUrl: provider.baseUrl,
    models: { ...provider.models },
    apiKeyConfigured: !!(provider.apiKeyCiphertext || provider.providerType === 'magpie'),
    apiKeySource: provider.apiKeyCiphertext ? 'database' : 'none',
  }
}

export function serverModelDefaults(): ServerModelSettings {
  const snapshot = readRuntimeSnapshot()
  if (snapshot) {
    return {
      providerType: snapshot.providerType,
      providerName: snapshot.providerName,
      baseUrl: snapshot.baseUrl,
      models: { ...snapshot.models },
    }
  }
  const provider = activeProvider(cached?.directory ?? null)
  return provider ? {
    providerType: provider.providerType,
    providerName: provider.providerName,
    baseUrl: provider.baseUrl,
    models: { ...provider.models },
  } : { ...UNCONFIGURED_SERVER_MODEL_SETTINGS, models: { ...EMPTY_MODELS } }
}

/** Resolve the active provider's bot-selectable model combination for a
 * `combo:<id>` spec. Synchronous because the directory is preloaded at boot. */
export function activeModelCombination(spec: string | null | undefined): ModelCombination | null {
  if (typeof spec !== 'string' || !spec.startsWith('combo:')) return null
  const id = spec.slice('combo:'.length)
  if (!id) return null
  const snapshot = readRuntimeSnapshot()
  if (snapshot) {
    const combination = snapshot.combinations.find((entry) => entry.id === id)
    return combination ? publicCombination(combination) : null
  }
  const provider = activeProvider(cached?.directory ?? null)
  const combination = provider?.combinations.find((entry) => entry.id === id)
  return combination ? publicCombination(combination) : null
}

export function isModelCombinationSpec(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith('combo:')
}

export async function publicModelDirectory(): Promise<PublicModelDirectory> {
  const directory = await readStored()
  const active = activeProvider(directory)
  return {
    configured: active !== null,
    providerName: active?.providerName ?? null,
    models: active ? { ...active.models } : { ...EMPTY_MODELS },
    catalogModels: active ? [...active.catalogModels] : [],
    combinations: active ? active.combinations.map(publicCombination) : [],
  }
}

export async function publicServerModelSettings(): Promise<PublicServerModelSettings> {
  const directory = await readStored()
  const active = activeProvider(directory)
  const defaults = active ?? UNCONFIGURED_SERVER_MODEL_SETTINGS
  return {
    providerType: defaults.providerType,
    providerName: defaults.providerName,
    baseUrl: defaults.baseUrl,
    models: { ...defaults.models },
    apiKeyConfigured: !!active && !!(active.apiKeyCiphertext || active.providerType === 'magpie'),
    apiKeySource: active?.apiKeyCiphertext ? 'database' : 'none',
    source: active ? 'directory' : 'none',
    activeProviderId: active?.id ?? null,
    providers: (directory?.providers ?? []).map(publicProvider),
    combinations: active ? active.combinations.map(publicCombination) : [],
  }
}

async function decryptProviderKey(provider: StoredProvider | null): Promise<string> {
  if (provider?.apiKeyCiphertext) {
    try { return decryptSecret(provider.apiKeyCiphertext) }
    catch (error) {
      console.error(`[model-config] provider ${provider.id} key could not be decrypted`, error)
    }
  }
  return provider?.providerType === 'magpie' ? 'magpie-local' : ''
}

export async function runtimeServerModelSettings(): Promise<RuntimeServerModelSettings> {
  const snapshot = readRuntimeSnapshot()
  if (snapshot) {
    return {
      ...snapshot,
      models: { ...snapshot.models },
      combinations: snapshot.combinations.map(publicCombination),
    }
  }
  const directory = await readStored()
  const provider = activeProvider(directory)
  if (!provider) {
    return {
      ...UNCONFIGURED_SERVER_MODEL_SETTINGS,
      models: { ...EMPTY_MODELS },
      providerId: null,
      combinations: [],
      apiKey: '',
    }
  }
  return {
    providerId: provider.id,
    providerType: provider.providerType,
    providerName: provider.providerName,
    baseUrl: provider.baseUrl,
    models: { ...provider.models },
    combinations: provider.combinations.map(publicCombination),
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
    baseUrl: baseUrl || (providerType === 'magpie' ? MAGPIE_DEFAULT_BASE_URL : ''),
    models: { ...EMPTY_MODELS },
    apiKeyCiphertext: key ? encryptSecret(key) : null,
    catalogModels: cleanCatalogModels(args.catalogModels),
    combinations: (directory.providers[0]?.combinations ?? []).map(publicCombination),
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
  combinations?: unknown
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
      combinations: cleanCombinations(args.combinations, { strict: true }),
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
    models: cleanModels(args.models, active.models),
    combinations: cleanCombinations(args.combinations, { strict: true, fallback: active.combinations }),
    apiKeyCiphertext: clearApiKey
      ? null
      : keyText
        ? encryptSecret(keyText)
        : active.providerType === providerType
          ? active.apiKeyCiphertext
          : null,
  }
  const providers = (directory?.providers ?? []).map((provider) => provider.id === active.id
    ? nextProvider
    : { ...provider, combinations: nextProvider.combinations.map(publicCombination) })
  await persistDirectory({ providers, activeProviderId: nextProvider.id }, args.updatedBy)
  return publicServerModelSettings()
}

function providerBaseUrl(providerType: ServerModelProviderType, baseUrl: string): string {
  if (baseUrl) return baseUrl
  if (providerType === 'magpie') return MAGPIE_DEFAULT_BASE_URL
  return ''
}

export async function testServerProviderConnection(): Promise<{ ok: true; detail: string }> {
  const config = await runtimeServerModelSettings()
  if (!config.apiKey) throw new Error('API key is not configured')
  if (!config.models.support) throw new Error('No support model is configured for the active provider')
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
