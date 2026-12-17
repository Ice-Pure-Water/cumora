import { ensureLocalWorkspaceId, normalizeServerOrigin } from './server-setup'

export interface LocalServerCopy {
  serverOrigin: string
  documentId: string
  publishedRevision: string
  publishedAt: string
}

export interface LocalNote {
  id: string
  workspaceId: string
  title: string
  body: string
  createdAt: string
  updatedAt: string
  serverCopies?: LocalServerCopy[]
}

export interface LocalNoteInput {
  id?: string
  title: string
  body: string
}

const DATABASE_NAME = 'cumora-personal-workspace'
const DATABASE_VERSION = 1
const NOTE_STORE = 'notes'
const MAX_TITLE_LENGTH = 240
const MAX_BODY_LENGTH = 1_000_000

function requireWorkspaceId(workspaceId: string): string {
  const value = workspaceId.trim()
  if (!value) throw new Error('local-workspace-id-required')
  return value
}

function openDatabase(factory?: IDBFactory): Promise<IDBDatabase> {
  const available = factory ?? globalThis.indexedDB
  if (!available) return Promise.reject(new Error('local-workspace-storage-unavailable'))
  return new Promise((resolve, reject) => {
    const request = available.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(NOTE_STORE)) {
        const notes = db.createObjectStore(NOTE_STORE, { keyPath: 'id' })
        notes.createIndex('workspaceId', 'workspaceId', { unique: false })
        notes.createIndex('updatedAt', 'updatedAt', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('local-workspace-open-failed'))
    request.onblocked = () => reject(new Error('local-workspace-upgrade-blocked'))
  })
}

function transactionResult<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, finish: (value: T) => void, fail: (error: unknown) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let result: T
    let hasResult = false
    let transaction: IDBTransaction
    let failure: unknown
    try {
      transaction = db.transaction(NOTE_STORE, mode)
      run(transaction.objectStore(NOTE_STORE), (value) => {
        result = value
        hasResult = true
      }, (error) => {
        failure = error
        try { transaction.abort() } catch { /* already completed */ }
      })
    } catch (error) {
      db.close()
      reject(error)
      return
    }
    transaction.oncomplete = () => {
      db.close()
      if (hasResult) resolve(result)
      else reject(new Error('local-workspace-empty-result'))
    }
    transaction.onerror = () => {
      db.close()
      reject(failure ?? transaction.error ?? new Error('local-workspace-transaction-failed'))
    }
    transaction.onabort = () => {
      db.close()
      reject(failure ?? transaction.error ?? new Error('local-workspace-transaction-aborted'))
    }
  })
}

function createId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`
}

export async function listLocalNotes(workspaceId = ensureLocalWorkspaceId()): Promise<LocalNote[]> {
  if (!workspaceId) throw new Error('local-workspace-storage-unavailable')
  const db = await openDatabase()
  return transactionResult(db, 'readonly', (store, finish, fail) => {
    const request = store.index('workspaceId').getAll(requireWorkspaceId(workspaceId))
    request.onsuccess = () => finish((request.result as LocalNote[]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
  })
}

export async function saveLocalNote(input: LocalNoteInput, workspaceId = ensureLocalWorkspaceId()): Promise<LocalNote> {
  if (!workspaceId) throw new Error('local-workspace-storage-unavailable')
  const title = input.title.trim()
  if (!title) throw new Error('local-note-title-required')
  if (title.length > MAX_TITLE_LENGTH) throw new Error('local-note-title-too-long')
  if (input.body.length > MAX_BODY_LENGTH) throw new Error('local-note-body-too-long')
  const owner = requireWorkspaceId(workspaceId)
  const id = input.id?.trim() || createId()
  const db = await openDatabase()

  return transactionResult(db, 'readwrite', (store, finish, fail) => {
    const request = store.get(id)
    request.onsuccess = () => {
      const existing = request.result as LocalNote | undefined
      if (existing && existing.workspaceId !== owner) {
        fail(new Error('local-note-owner-mismatch'))
        return
      }
      const now = new Date().toISOString()
      const note: LocalNote = {
        id,
        workspaceId: owner,
        title,
        body: input.body,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        serverCopies: existing?.serverCopies ?? [],
      }
      store.put(note)
      finish(note)
    }
  })
}

export async function recordLocalNoteServerCopy(
  id: string,
  workspaceId: string,
  copy: LocalServerCopy,
): Promise<LocalNote> {
  const owner = requireWorkspaceId(workspaceId)
  const db = await openDatabase()
  return transactionResult(db, 'readwrite', (store, finish, fail) => {
    const request = store.get(id)
    request.onsuccess = () => {
      const note = request.result as LocalNote | undefined
      if (!note || note.workspaceId !== owner) {
        fail(new Error('local-note-owner-mismatch'))
        return
      }
      const nextCopy = { ...copy, serverOrigin: normalizeServerOrigin(copy.serverOrigin) }
      const existingCopies = note.serverCopies ?? []
      const hasRevision = existingCopies.some((entry) =>
        entry.serverOrigin === nextCopy.serverOrigin && entry.publishedRevision === nextCopy.publishedRevision,
      )
      const serverCopies = hasRevision
        ? existingCopies.map((entry) => entry.serverOrigin === nextCopy.serverOrigin && entry.publishedRevision === nextCopy.publishedRevision ? nextCopy : entry)
        : [...existingCopies, nextCopy].slice(-20)
      const updated = { ...note, serverCopies }
      store.put(updated)
      finish(updated)
    }
  })
}

export async function deleteLocalNote(id: string, workspaceId = ensureLocalWorkspaceId()): Promise<boolean> {
  if (!workspaceId) throw new Error('local-workspace-storage-unavailable')
  const owner = requireWorkspaceId(workspaceId)
  const db = await openDatabase()
  return transactionResult(db, 'readwrite', (store, finish, _fail) => {
    const request = store.get(id)
    request.onsuccess = () => {
      const note = request.result as LocalNote | undefined
      if (!note || note.workspaceId !== owner) {
        finish(false)
        return
      }
      store.delete(id)
      finish(true)
    }
  })
}
