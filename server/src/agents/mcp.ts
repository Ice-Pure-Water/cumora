/**
 * Bot-owned MCP servers.
 *
 * A Bot can define its own HTTP MCP servers (URL + optional headers) or
 * stdio servers (command + args + env). Credentials never leave the server:
 * secret values are sealed at rest with the runtime secret and only a masked
 * `configured` flag is returned to clients.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { env } from '../env.js'

export interface BotMcpServerPublic {
  id: string
  name: string
  transport: 'http' | 'stdio'
  url?: string
  command?: string
  args?: string[]
  headerNames?: string[]
  envNames?: string[]
  enabled: boolean
}

interface StoredSecretRow {
  key: string
  value?: string
  sealed?: string
}

interface StoredMcpServer {
  id: string
  name: string
  transport: 'http' | 'stdio'
  url?: string
  command?: string
  args?: string[]
  enabled: boolean
  headers?: StoredSecretRow[]
  env?: StoredSecretRow[]
}

function key(): Buffer {
  return createHash('sha256')
    .update('cumora:bot-mcp:v1:')
    .update(env.AGENT_RUNTIME_SECRET)
    .digest()
}

function seal(secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.')
}

function unseal(sealed: string): string | null {
  const [version, ivText, tagText, encryptedText] = sealed.split('.')
  if (version !== 'v1' || !ivText || !tagText || !encryptedText) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(ivText, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const HEADER_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max || /[\x00-\x1f\x7f]/.test(trimmed)) return null
  return trimmed
}

function secretRows(raw: unknown, pattern: RegExp, existing: StoredSecretRow[] = []): StoredSecretRow[] | null {
  if (raw === undefined) return existing
  if (!Array.isArray(raw) || raw.length > 64) return null
  const out: StoredSecretRow[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null
    const entry = row as Record<string, unknown>
    const name = typeof entry.key === 'string' ? entry.key : ''
    if (!pattern.test(name)) return null
    if (entry.keep === true) {
      const previous = existing.find((item) => item.key === name)
      if (!previous) return null
      out.push(previous)
      continue
    }
    if (typeof entry.value !== 'string' || !entry.value || entry.value.length > 4096) return null
    out.push({ key: name, sealed: seal(entry.value) })
  }
  return out
}

export function normalizeBotMcpServers(input: unknown, existingRaw: unknown = []): StoredMcpServer[] | null {
  if (input === undefined) return null
  if (!Array.isArray(input) || input.length > 20) return null
  const existing = Array.isArray(existingRaw)
    ? existingRaw.filter((item): item is StoredMcpServer => !!item && typeof item === 'object' && !Array.isArray(item) && typeof (item as { id?: unknown }).id === 'string')
    : []
  const seen = new Set<string>()
  const out: StoredMcpServer[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const raw = item as Record<string, unknown>
    const id = typeof raw.id === 'string' && raw.id ? raw.id : ''
    if (!id || !NAME_RE.test(id) || seen.has(id)) return null
    seen.add(id)
    const name = text(raw.name, 80)
    if (!name) return null
    const transport = raw.transport === 'stdio' ? 'stdio' : raw.transport === 'http' ? 'http' : null
    if (!transport) return null
    if (transport === 'http') {
      const url = text(raw.url, 2048)
      if (!url) return null
      let parsed: URL
      try { parsed = new URL(url) } catch { return null }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
      const previous = existing.find((server) => server.id === id)
      const headers = secretRows(raw.headers, HEADER_RE, previous?.headers ?? [])
      if (!headers) return null
      out.push({ id, name, transport, url, enabled: raw.enabled !== false, headers })
    } else {
      const command = text(raw.command, 1024)
      if (!command) return null
      const args = raw.args === undefined ? [] : Array.isArray(raw.args) ? raw.args.map((arg) => typeof arg === 'string' ? arg.slice(0, 1024) : null) : null
      if (!args || args.some((arg) => arg === null)) return null
      const previous = existing.find((server) => server.id === id)
      const envRows = secretRows(raw.env, ENV_RE, previous?.env ?? [])
      if (!envRows) return null
      out.push({ id, name, transport, command, args: args as string[], enabled: raw.enabled !== false, env: envRows })
    }
  }
  return out
}

export function publicBotMcpServers(value: unknown): BotMcpServerPublic[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const raw = item as StoredMcpServer
    if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || !raw.transport) return []
    return [{
      id: raw.id,
      name: raw.name,
      transport: raw.transport,
      ...(raw.transport === 'http' ? { url: raw.url ?? '' } : { command: raw.command ?? '', args: raw.args ?? [] }),
      headerNames: raw.headers?.map((row) => row.key) ?? [],
      envNames: raw.env?.map((row) => row.key) ?? [],
      enabled: raw.enabled !== false,
    }]
  })
}

export interface ResolvedBotMcpServer {
  id: string
  name: string
  transport: 'http' | 'stdio'
  url?: string
  command?: string
  args?: string[]
  enabled: boolean
  headers?: Record<string, string>
  env?: Record<string, string>
}

/** Resolve runtime values for a Bot's MCP servers, unsealing secrets. */
export function resolvedBotMcpServers(value: unknown): ResolvedBotMcpServer[] {
  if (!Array.isArray(value)) return []
  const out: ResolvedBotMcpServer[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const raw = item as StoredMcpServer
    if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || !raw.transport) continue
    const readSecrets = (rows: StoredSecretRow[] | undefined): Record<string, string> => {
      const secrets: Record<string, string> = {}
      for (const row of rows ?? []) {
        const plain = row.sealed ? unseal(row.sealed) : row.value ?? null
        if (plain !== null) secrets[row.key] = plain
      }
      return secrets
    }
    out.push(raw.transport === 'http'
      ? { id: raw.id, name: raw.name, transport: 'http', url: raw.url ?? '', enabled: raw.enabled !== false, headers: readSecrets(raw.headers) }
      : { id: raw.id, name: raw.name, transport: 'stdio', command: raw.command ?? '', args: raw.args ?? [], enabled: raw.enabled !== false, env: readSecrets(raw.env) })
  }
  return out
}
