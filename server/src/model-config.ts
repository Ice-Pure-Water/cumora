/**
 * Server-side model configuration.
 *
 * The admin UI stores one OpenAI-compatible server provider plus model ids
 * per server workload. The API key is encrypted at rest in app_settings using
 * a key derived from AGENT_RUNTIME_SECRET; it is never returned to the client.
 * Existing environment variables remain the fallback for operators who still
 * prefer deployment-managed configuration.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { pool } from './db/pool.js'
import { env } from './env.js'

const SETTING_KEY = 'cumora' + '.server_model_config.v1'
const CACHE_TTL_MS = 30_000
const MAX_TEXT = 200

export type ServerModelProviderType = 'openai-compatible' | 'magpie'

export interface ServerModelSettings {
  providerType: ServerModelProviderType
  providerName: string
  baseUrl: string
  models: {
    agent: string
    support: string
    compaction: string
    image: string
    embedding: string
  }
}

interface StoredModelSettings extends ServerModelSettings {
  apiKeyCiphertext?: string | null
}

export interface PublicServerModelSettings extends ServerModelSettings {
  apiKeyConfigured: boolean
  apiKeySource: 'environment' | 'database' | 'none'
  source: 'environment' | 'database'
}

export interface RuntimeServerModelSettings extends ServerModelSettings {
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
    embedding: process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small',
  },
}

let cached: { settings: StoredModelSettings | null; loadedAt: number } | null = null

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
  if (key.length > 8192 || /[\\x00-\\x1f\\x7f]/.test(key)) throw new Error('API key is invalid or too long')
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

function parseStored(value: unknown): StoredModelSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const rawModels = raw.models && typeof raw.models === 'object' && !Array.isArray(raw.models)
    ? raw.models as Record<string, unknown>
    : {}
  return {
    providerType: raw.providerType === 'magpie' ? 'magpie' : 'openai-compatible',
    providerName: cleanText(raw.providerName ?? ENV_DEFAULTS.providerName, 'provider name') || ENV_DEFAULTS.providerName,
    baseUrl: cleanBaseUrl(raw.baseUrl ?? ENV_DEFAULTS.baseUrl),
    models: {
      agent: cleanText(rawModels.agent ?? ENV_DEFAULTS.models.agent, 'agent model') || ENV_DEFAULTS.models.agent,
      support: cleanText(rawModels.support ?? ENV_DEFAULTS.models.support, 'support model') || ENV_DEFAULTS.models.support,
      compaction: cleanText(rawModels.compaction ?? ENV_DEFAULTS.models.compaction, 'compaction model') || ENV_DEFAULTS.models.compaction,
      image: cleanText(rawModels.image ?? ENV_DEFAULTS.models.image, 'image model') || ENV_DEFAULTS.models.image,
      embedding: cleanText(rawModels.embedding ?? ENV_DEFAULTS.models.embedding, 'embedding model') || ENV_DEFAULTS.models.embedding,
    },
    apiKeyCiphertext: typeof raw.apiKeyCiphertext === 'string' ? raw.apiKeyCiphertext : null,
  }
}

async function readStored(force = false): Promise<StoredModelSettings | null> {
  if (!force && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) return cached.settings
  const { rows } = await pool.query<{ value: unknown }>(
    `SELECT value FROM app_settings WHERE key = $1 LIMIT 1`, [SETTING_KEY],
  )
  const settings = rows[0] ? parseStored(rows[0].value) : null
  cached = { settings, loadedAt: Date.now() }
  return settings
}

export async function initializeModelSettings(): Promise<void> {
  await readStored(true)
}

/** Cached model ids for synchronous policy call sites. Call initialize at boot
 * and refresh the cache after an admin save. */
export function serverModelDefaults(): ServerModelSettings {
  const stored = cached?.settings
  if (!stored) return ENV_DEFAULTS
  return {
    providerType: stored.providerType,
    providerName: stored.providerName,
    baseUrl: stored.baseUrl,
    models: { ...stored.models },
  }
}

export async function publicServerModelSettings(): Promise<PublicServerModelSettings> {
  const stored = await readStored()
  const source = stored ?? ENV_DEFAULTS
  return {
    providerType: source.providerType,
    providerName: source.providerName,
    baseUrl: source.baseUrl,
    models: { ...source.models },
    apiKeyConfigured: !!(stored?.apiKeyCiphertext || (!stored && env.OPENAI_API_KEY)
      || (stored?.providerType === 'openai-compatible' && env.OPENAI_API_KEY)),
    apiKeySource: stored?.apiKeyCiphertext ? 'database'
      : ((!stored || stored.providerType === 'openai-compatible') && env.OPENAI_API_KEY) ? 'environment' : 'none',
    source: stored ? 'database' : 'environment',
  }
}

export async function runtimeServerModelSettings(): Promise<RuntimeServerModelSettings> {
  const stored = await readStored()
  let storedKey = ''
  if (stored?.apiKeyCiphertext) {
    try { storedKey = decryptSecret(stored.apiKeyCiphertext) }
    catch (error) {
      console.error('[model-config] stored provider key could not be decrypted; using environment fallback', error)
    }
  }
  return {
    ...(stored ?? ENV_DEFAULTS),
    models: { ...(stored?.models ?? ENV_DEFAULTS.models) },
    apiKey: storedKey
      || ((!stored || stored.providerType === 'openai-compatible') ? env.OPENAI_API_KEY : '')
      || (stored?.providerType === 'magpie' ? 'magpie-local' : ''),
  }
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
  const current = await readStored()
  const models = args.models && typeof args.models === 'object' && !Array.isArray(args.models)
    ? args.models as Record<string, unknown>
    : {}
  const keyText = args.apiKey === undefined ? '' : cleanApiKey(args.apiKey)
  const clearApiKey = args.clearApiKey === true
  const providerType: ServerModelProviderType = args.providerType === 'magpie' ? 'magpie' : 'openai-compatible'
  const next: StoredModelSettings = {
    providerType,
    providerName: cleanText(args.providerName, 'provider name') || (providerType === 'magpie' ? 'Magpie' : 'OpenAI-compatible provider'),
    baseUrl: cleanBaseUrl(args.baseUrl),
    models: {
      agent: cleanText(models.agent ?? '', 'agent model') || ENV_DEFAULTS.models.agent,
      support: cleanText(models.support ?? '', 'support model') || ENV_DEFAULTS.models.support,
      compaction: cleanText(models.compaction ?? '', 'compaction model') || ENV_DEFAULTS.models.compaction,
      image: cleanText(models.image ?? '', 'image model') || ENV_DEFAULTS.models.image,
      embedding: cleanText(models.embedding ?? '', 'embedding model') || ENV_DEFAULTS.models.embedding,
    },
    apiKeyCiphertext: clearApiKey
      ? null
      : keyText
        ? encryptSecret(keyText)
        : current?.providerType === providerType
          ? current.apiKeyCiphertext ?? null
          : null,
  }
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES ($1, $2::jsonb, NOW(), $3)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
    [SETTING_KEY, JSON.stringify(next), args.updatedBy],
  )
  cached = { settings: next, loadedAt: Date.now() }
  return publicServerModelSettings()
}

export async function resetServerModelSettings(): Promise<PublicServerModelSettings> {
  await pool.query(`DELETE FROM app_settings WHERE key = $1`, [SETTING_KEY])
  cached = { settings: null, loadedAt: Date.now() }
  return publicServerModelSettings()
}

const MAGPIE_DEFAULT_BASE_URL = 'http://127.0.0.1:3425/v1'

function providerBaseUrl(providerType: ServerModelProviderType, baseUrl: string): string {
  if (baseUrl) return baseUrl
  if (providerType === 'magpie') return MAGPIE_DEFAULT_BASE_URL
  return env.OPENAI_BASE_URL
}

function secretForProvider(config: RuntimeServerModelSettings): string {
  if (config.apiKey) return config.apiKey
  if (config.providerType === 'magpie') return 'magpie-local'
  throw new Error('API key is not configured')
}

export async function testServerProviderConnection(): Promise<{ ok: true; detail: string }> {
  const config = await runtimeServerModelSettings()
  const { default: OpenAI } = await import('openai')
  const client = new OpenAI({
    apiKey: secretForProvider(config),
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

/** Read the configured provider's OpenAI-compatible model catalog. Magpie's
 *  /v1/models includes both provider/model IDs and group/<id> routes. */
export async function fetchServerModelCatalog(args: {
  providerType: unknown
  baseUrl: unknown
  apiKey?: unknown
}): Promise<string[]> {
  const providerType: ServerModelProviderType = args.providerType === 'magpie' ? 'magpie' : 'openai-compatible'
  const baseUrl = providerBaseUrl(providerType, cleanBaseUrl(args.baseUrl))
  if (!baseUrl) throw new Error('API base URL is required to load a model list')
  const current = await runtimeServerModelSettings()
  const suppliedKey = args.apiKey === undefined ? '' : cleanApiKey(args.apiKey)
  const apiKey = suppliedKey || (current.providerType === providerType ? current.apiKey : '')
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/models`
  let response: Response
  try {
    response = await fetch(endpoint, {
      headers: {
        accept: 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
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
  return [...new Set(ids)].sort((a, b) => {
    const aGroup = a.startsWith('group/') ? 0 : 1
    const bGroup = b.startsWith('group/') ? 0 : 1
    return aGroup - bGroup || a.localeCompare(b)
  })
}
