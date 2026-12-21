export type ServerSetupMode = 'local' | 'remote'

export interface ServerSetupRecord {
  mode: ServerSetupMode
  origin: string
  completedAt: string
}

export interface ServerConnection {
  id: string
  name: string
  mode: ServerSetupMode
  origin: string
  createdAt: string
  lastConnectedAt: string | null
}

const SETUP_KEY = 'cumora.serverSetup.v1'
const CONNECTIONS_KEY = 'cumora.serverConnections.v1'
const LOCAL_WORKSPACE_ID_KEY = 'cumora.localWorkspaceId.v1'
const ACTIVE_ORIGIN_KEY = 'cumora.serverUrl'
const AUTH_TOKEN_KEY = 'cumora.auth.token'
const SERVER_TOKEN_PREFIX = 'cumora.auth.token.server:'
const LOCAL_PROJECT_PATH_PREFIX = 'cumora.local.project-path:'
export const DEFAULT_LOCAL_SERVER_ORIGIN = 'http://localhost:5181'

function browserStorage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}

export function getServerSetup(): ServerSetupRecord | null {
  const raw = browserStorage()?.getItem(SETUP_KEY)
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<ServerSetupRecord>
    if ((value.mode !== 'local' && value.mode !== 'remote') || typeof value.origin !== 'string') return null
    return { mode: value.mode, origin: value.origin, completedAt: typeof value.completedAt === 'string' ? value.completedAt : '' }
  } catch {
    return null
  }
}

export function isServerSetupComplete(): boolean {
  return getServerSetup() !== null
}

export function clearServerSetup(): void {
  browserStorage()?.removeItem(SETUP_KEY)
}

export function getServerConnections(): ServerConnection[] {
  const storage = browserStorage()
  if (!storage) return []
  try {
    const raw = storage.getItem(CONNECTIONS_KEY)
    if (!raw) {
      const setup = getServerSetup()
      if (!setup) return []
      const migrated = [{
        id: `server-${encodeURIComponent(setup.origin)}`,
        name: setup.mode === 'local' ? '本机服务器' : setup.origin,
        ...setup,
        createdAt: setup.completedAt,
        lastConnectedAt: setup.completedAt || null,
      }]
      storage.setItem(CONNECTIONS_KEY, JSON.stringify(migrated))
      return migrated
    }
    const value = JSON.parse(raw) as unknown
    if (!Array.isArray(value)) return []
    return value.filter((entry): entry is ServerConnection => Boolean(
      entry && typeof entry === 'object'
      && typeof entry.id === 'string'
      && typeof entry.name === 'string'
      && (entry.mode === 'local' || entry.mode === 'remote')
      && typeof entry.origin === 'string'
      && typeof entry.createdAt === 'string'
      && (typeof entry.lastConnectedAt === 'string' || entry.lastConnectedAt === null),
    ))
  } catch {
    return []
  }
}

export function saveServerConnection(args: { name?: string; mode: ServerSetupMode; origin: string }): ServerConnection {
  const storage = browserStorage()
  if (!storage) throw new Error('local-storage-unavailable')
  const origin = normalizeServerOrigin(args.origin)
  const name = args.name?.trim().slice(0, 80) || origin
  const connections = getServerConnections()
  const existing = connections.find((entry) => entry.origin === origin)
  const now = new Date().toISOString()
  const connection: ServerConnection = existing
    ? { ...existing, name, mode: args.mode, lastConnectedAt: now }
    : { id: `server-${encodeURIComponent(origin)}`, name, mode: args.mode, origin, createdAt: now, lastConnectedAt: now }
  const next = existing
    ? connections.map((entry) => entry.origin === origin ? connection : entry)
    : [...connections, connection]
  storage.setItem(CONNECTIONS_KEY, JSON.stringify(next))
  storage.setItem(SETUP_KEY, JSON.stringify({ mode: args.mode, origin, completedAt: now } satisfies ServerSetupRecord))
  ensureLocalWorkspaceId()
  return connection
}

export function removeServerConnection(origin: string): void {
  const storage = browserStorage()
  if (!storage) return
  const normalized = normalizeServerOrigin(origin)
  if (getSavedActiveServerOrigin() === normalized) throw new Error('cannot-remove-active-server')
  storage.setItem(CONNECTIONS_KEY, JSON.stringify(getServerConnections().filter((entry) => entry.origin !== normalized)))
  removeServerToken(normalized)
}

export function saveServerToken(origin: string, token: string): void {
  const storage = browserStorage()
  if (!storage) return
  storage.setItem(`${SERVER_TOKEN_PREFIX}${encodeURIComponent(normalizeServerOrigin(origin))}`, token)
}

export function getServerToken(origin: string): string | null {
  return browserStorage()?.getItem(`${SERVER_TOKEN_PREFIX}${encodeURIComponent(normalizeServerOrigin(origin))}`) ?? null
}

export function switchServerToken(currentOrigin: string, targetOrigin: string, currentToken: string | null): string | null {
  const current = normalizeServerOrigin(currentOrigin)
  const target = normalizeServerOrigin(targetOrigin)
  if (currentToken) saveServerToken(current, currentToken)
  return getServerToken(target) ?? (target === current ? currentToken : null)
}

export function removeServerToken(origin: string): void {
  const storage = browserStorage()
  if (!storage) return
  storage.removeItem(`${SERVER_TOKEN_PREFIX}${encodeURIComponent(normalizeServerOrigin(origin))}`)
}

export function readCurrentServerToken(): string | null {
  return browserStorage()?.getItem(AUTH_TOKEN_KEY) ?? null
}

export function writeCurrentServerToken(token: string | null): void {
  const storage = browserStorage()
  if (!storage) return
  if (token) storage.setItem(AUTH_TOKEN_KEY, token)
  else storage.removeItem(AUTH_TOKEN_KEY)
}

export function getSavedActiveServerOrigin(defaultOrigin = ''): string {
  return browserStorage()?.getItem(ACTIVE_ORIGIN_KEY) || getServerSetup()?.origin || defaultOrigin
}

export function ensureLocalWorkspaceId(): string | null {
  const storage = browserStorage()
  if (!storage) return null
  const current = storage.getItem(LOCAL_WORKSPACE_ID_KEY)
  if (current) return current
  const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`
  storage.setItem(LOCAL_WORKSPACE_ID_KEY, id)
  return id
}

export function getLocalWorkspaceId(): string | null {
  return browserStorage()?.getItem(LOCAL_WORKSPACE_ID_KEY) ?? null
}

/** The desktop project's local file root is scoped to the active Server. */
export function getLocalProjectPath(serverOrigin: string): string | null {
  return browserStorage()?.getItem(`${LOCAL_PROJECT_PATH_PREFIX}${encodeURIComponent(normalizeServerOrigin(serverOrigin))}`) ?? null
}

export function setLocalProjectPath(serverOrigin: string, path: string): void {
  const storage = browserStorage()
  if (!storage) return
  const value = path.trim()
  if (!value) {
    storage.removeItem(`${LOCAL_PROJECT_PATH_PREFIX}${encodeURIComponent(normalizeServerOrigin(serverOrigin))}`)
    return
  }
  storage.setItem(`${LOCAL_PROJECT_PATH_PREFIX}${encodeURIComponent(normalizeServerOrigin(serverOrigin))}`, value)
}

export function normalizeServerOrigin(input: string): string {
  let parsed: URL
  try {
    parsed = new URL(input.trim())
  } catch {
    throw new Error('invalid-url')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('invalid-url')
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('invalid-url')
  if (parsed.pathname !== '/' && parsed.pathname !== '') throw new Error('invalid-url')
  return parsed.origin
}

export async function checkServerHealth(origin: string): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6_000)
  try {
    const response = await fetch(`${origin}/api/health`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) throw new Error('server-unavailable')
  } catch (error) {
    if (error instanceof Error && error.message === 'server-unavailable') throw error
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('server-timeout')
    throw new Error('server-unreachable')
  } finally {
    clearTimeout(timer)
  }
}

export async function connectServer(args: {
  mode: ServerSetupMode
  origin: string
  name?: string
  healthOrigin?: string
}): Promise<ServerConnection> {
  const origin = normalizeServerOrigin(args.origin)
  await checkServerHealth(args.healthOrigin ?? origin)
  return saveServerConnection({ name: args.name, mode: args.mode, origin })
}

export function inferServerSetupMode(origin: string): ServerSetupMode {
  try {
    const hostname = new URL(origin).hostname
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' ? 'local' : 'remote'
  } catch {
    return 'remote'
  }
}
