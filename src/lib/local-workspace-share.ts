import { normalizeServerOrigin } from './server-setup'
import type { LocalNote, LocalServerCopy } from './local-workspace'

interface ShareText {
  readonly length: number
  insert(index: number, text: string): void
  delete(index: number, length: number): void
}

interface ShareDocument {
  getText(name: string): ShareText
  transact(callback: () => void, origin?: unknown): void
}

interface ShareSession {
  doc: ShareDocument
  synced: Promise<void>
  destroy(): void
}

export interface PublishLocalNoteArgs {
  note: LocalNote
  workspaceId: string
  serverOrigin: string
  user: { id: string; name: string }
}

export interface PublishLocalNoteDependencies {
  createDocument: (input: { title: string; requestId: string }) => Promise<{ id: string; updatedAt: string }>
  openSession: (documentId: string, user: { id: string; name: string }, onSyncState: (error: Error | null) => void) => ShareSession
  getDocument: (documentId: string) => Promise<{ updatedAt: string }>
  wait?: (milliseconds: number) => Promise<void>
}

const DEFAULT_TIMEOUT_MS = 10_000

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, error: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(error)), timeoutMs)
    promise.then((value) => { clearTimeout(timer); resolve(value) }, (cause) => { clearTimeout(timer); reject(cause) })
  })
}

function publishRequestId(workspaceId: string, note: LocalNote): string {
  const revision = Date.parse(note.updatedAt)
  return `local-${workspaceId}-${note.id}-${Number.isFinite(revision) ? revision.toString(36) : 'initial'}`
}

async function waitUntilPersisted(
  documentId: string,
  createdAt: string,
  getDocument: PublishLocalNoteDependencies['getDocument'],
  wait: (milliseconds: number) => Promise<void>,
): Promise<void> {
  const initial = Date.parse(createdAt)
  const deadline = Date.now() + DEFAULT_TIMEOUT_MS
  while (Date.now() < deadline) {
    const current = await getDocument(documentId)
    if (Date.parse(current.updatedAt) > initial) return
    await wait(100)
  }
  throw new Error('server-document-save-timeout')
}

export async function publishLocalNoteToServer(
  args: PublishLocalNoteArgs,
  dependencies: PublishLocalNoteDependencies,
): Promise<LocalServerCopy> {
  const serverOrigin = normalizeServerOrigin(args.serverOrigin)
  const existing = args.note.serverCopies?.find((copy) =>
    copy.serverOrigin === serverOrigin && copy.publishedRevision === args.note.updatedAt,
  )
  if (existing) return existing

  const created = await dependencies.createDocument({
    title: args.note.title,
    requestId: publishRequestId(args.workspaceId, args.note),
  })
  if (!args.note.body) {
    return {
      serverOrigin,
      documentId: created.id,
      publishedRevision: args.note.updatedAt,
      publishedAt: new Date().toISOString(),
    }
  }

  let waitingForLocalUpdate = false
  let resolveSent!: () => void
  let rejectSent!: (error: Error) => void
  const updateSent = new Promise<void>((resolve, reject) => { resolveSent = resolve; rejectSent = reject })
  const session = dependencies.openSession(created.id, args.user, (error) => {
    if (!waitingForLocalUpdate) return
    if (error) rejectSent(error)
    else resolveSent()
  })
  try {
    await withTimeout(session.synced, DEFAULT_TIMEOUT_MS, 'server-document-sync-timeout')
    const text = session.doc.getText('content')
    waitingForLocalUpdate = true
    session.doc.transact(() => {
      if (text.length) text.delete(0, text.length)
      text.insert(0, args.note.body)
    }, 'local-note-publish')
    await withTimeout(updateSent, DEFAULT_TIMEOUT_MS, 'server-document-send-timeout')
    await waitUntilPersisted(
      created.id,
      created.updatedAt,
      dependencies.getDocument,
      dependencies.wait ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))),
    )
  } finally {
    session.destroy()
  }

  return {
    serverOrigin,
    documentId: created.id,
    publishedRevision: args.note.updatedAt,
    publishedAt: new Date().toISOString(),
  }
}
