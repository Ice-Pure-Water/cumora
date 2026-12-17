import { useCallback, useEffect, useRef, useState } from 'react'
import { IBack, IFile, IPlus, ITrash } from '@/components/icons'
import { api, getServerOrigin } from '@/api/client'
import { useT } from '@/lib/i18n'
import { deleteLocalNote, listLocalNotes, recordLocalNoteServerCopy, saveLocalNote, type LocalNote } from '@/lib/local-workspace'
import { publishLocalNoteToServer } from '@/lib/local-workspace-share'
import { ensureLocalWorkspaceId, getServerSetup } from '@/lib/server-setup'
import { useAuth } from '@/stores/auth'
import { useApp } from '@/stores/app'
import { useDocuments } from '@/stores/documents'
import { openDocument } from '@/lib/yjsClient'

function colorForUser(id: string): string {
  const colors = ['#4F9D88', '#D87868', '#687DCE', '#C08A3E', '#9A70B6', '#518CB5']
  let hash = 0
  for (const character of id) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return colors[Math.abs(hash) % colors.length]!
}

function errorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message === 'local-workspace-storage-unavailable') return 'localSpace.storageUnavailable'
  if (message === 'local-note-title-required') return 'localSpace.titleRequired'
  if (message === 'local-note-title-too-long' || message === 'local-note-body-too-long') return 'localSpace.noteTooLarge'
  return 'localSpace.operationFailed'
}

export function PersonalWorkspaceView({ mobile = false, standalone = false }: { mobile?: boolean; standalone?: boolean }) {
  const t = useT()
  const workspaceId = ensureLocalWorkspaceId()
  const user = useAuth((state) => state.user)
  const [notes, setNotes] = useState<LocalNote[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const editRevision = useRef(0)

  const refresh = useCallback(async (preferredId?: string | null) => {
    if (!workspaceId) {
      setError(t('localSpace.storageUnavailable'))
      setLoaded(true)
      return
    }
    try {
      const next = await listLocalNotes(workspaceId)
      setNotes(next)
      const selected = next.find((note) => note.id === preferredId) ?? next[0] ?? null
      setSelectedId(selected?.id ?? null)
      setTitle(selected?.title ?? '')
      setBody(selected?.body ?? '')
      editRevision.current += 1
      setDirty(false)
      setError(null)
    } catch (cause) {
      setError(t(errorKey(cause) as Parameters<typeof t>[0]))
    } finally {
      setLoaded(true)
    }
  }, [t, workspaceId])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    if (!dirty || !selectedId || !workspaceId) return
    const revision = editRevision.current
    const timer = window.setTimeout(() => {
      void saveLocalNote({ id: selectedId, title, body }, workspaceId).then((saved) => {
        setNotes((current) => [saved, ...current.filter((note) => note.id !== saved.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
        if (editRevision.current === revision && selectedId === saved.id) {
          setDirty(false)
          setError(null)
        }
      }).catch((cause) => {
        if (editRevision.current === revision) setError(t(errorKey(cause) as Parameters<typeof t>[0]))
      })
    }, 600)
    return () => window.clearTimeout(timer)
  }, [body, dirty, selectedId, title, t, workspaceId])

  async function createNote() {
    if (!workspaceId || busy) return
    setBusy(true)
    try {
      const note = await saveLocalNote({ title: t('localSpace.newNote'), body: '' }, workspaceId)
      await refresh(note.id)
    } catch (cause) {
      setError(t(errorKey(cause) as Parameters<typeof t>[0]))
    } finally {
      setBusy(false)
    }
  }

  async function saveNote() {
    if (!workspaceId || !selectedId || busy) return
    setBusy(true)
    try {
      const note = await saveLocalNote({ id: selectedId, title, body }, workspaceId)
      await refresh(note.id)
    } catch (cause) {
      setError(t(errorKey(cause) as Parameters<typeof t>[0]))
    } finally {
      setBusy(false)
    }
  }

  async function removeNote() {
    if (!workspaceId || !selectedId || busy) return
    setBusy(true)
    try {
      await deleteLocalNote(selectedId, workspaceId)
      await refresh(null)
    } catch (cause) {
      setError(t(errorKey(cause) as Parameters<typeof t>[0]))
    } finally {
      setBusy(false)
    }
  }

  const selectedNote = notes.find((note) => note.id === selectedId) ?? null
  const serverOrigin = getServerSetup()?.origin || getServerOrigin() || location.origin
  const publishedCopy = selectedNote?.serverCopies?.filter((copy) => copy.serverOrigin === serverOrigin).at(-1) ?? null
  const publishedCurrentRevision = Boolean(publishedCopy && selectedNote?.updatedAt === publishedCopy.publishedRevision)

  async function publishNote() {
    if (!workspaceId || !selectedNote || !user || sharing || busy) return
    setSharing(true)
    setError(null)
    try {
      const source = dirty
        ? await saveLocalNote({ id: selectedNote.id, title, body }, workspaceId)
        : selectedNote
      if (dirty) {
        setNotes((current) => current.map((note) => note.id === source.id ? source : note))
        setDirty(false)
      }
      const copy = await publishLocalNoteToServer({
        note: source,
        workspaceId,
        serverOrigin,
        user: { id: user.id, name: user.name },
      }, {
        createDocument: (input) => api.createDocument(input),
        openSession: (documentId, identity, onSyncState) => openDocument({
          documentId,
          user: { ...identity, color: colorForUser(identity.id) },
          onSyncState,
        }),
        getDocument: (documentId) => api.getDocument(documentId),
      })
      const updated = await recordLocalNoteServerCopy(source.id, workspaceId, copy)
      setNotes((current) => current.map((note) => note.id === updated.id ? updated : note))
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : ''
      if (message === 'server-document-save-timeout' || message === 'server-document-send-timeout' || message === 'server-document-sync-timeout') {
        setError(t('localSpace.shareTimeout'))
      } else {
        setError(t('localSpace.shareFailed'))
      }
    } finally {
      setSharing(false)
    }
  }

  async function openPublishedCopy() {
    if (!publishedCopy) return
    try {
      if (mobile) {
        useApp.getState().setView('library')
        useApp.getState().openDocumentPeek(publishedCopy.documentId)
      } else {
        await useDocuments.getState().reload()
        useDocuments.getState().select(publishedCopy.documentId)
        useApp.getState().setView('documents')
      }
    } catch {
      setError(t('localSpace.shareFailed'))
    }
  }

  function selectNote(note: LocalNote) {
    if (dirty && !window.confirm(t('localSpace.discardChanges'))) return
    editRevision.current += 1
    setSelectedId(note.id)
    setTitle(note.title)
    setBody(note.body)
    setDirty(false)
    setError(null)
  }

  return (
    <main className={`h-full min-h-0 bg-paper grid ${mobile ? 'grid-rows-[minmax(140px,28dvh)_minmax(0,1fr)]' : 'grid-cols-[260px_minmax(0,1fr)]'}`}>
      <aside className={`min-h-0 flex flex-col bg-cloud ${mobile ? 'border-b border-ink-100' : 'border-r border-ink-100'}`}>
        <header className="px-4 py-4 flex items-center justify-between gap-2 border-b border-ink-100">
          <div className="min-w-0 flex items-center gap-2">
            {standalone && <button type="button" onClick={() => {
              const url = new URL(location.href)
              url.searchParams.delete('localSpace')
              history.replaceState(null, '', url)
              location.reload()
            }} className="w-7 h-7 shrink-0 grid place-items-center rounded-[7px] text-ink-500 hover:bg-paper" aria-label={t('localSpace.back')} title={t('localSpace.back')}><IBack className="w-4 h-4" /></button>}
            <div className="min-w-0">
              <h1 className="font-display text-[16px] text-ink-900 truncate">{t('localSpace.title')}</h1>
              <p className="text-[10px] text-ink-400 mt-1">{t('localSpace.deviceOnly')}</p>
            </div>
          </div>
          <button type="button" onClick={() => void createNote()} disabled={busy} title={t('localSpace.newNote')} aria-label={t('localSpace.newNote')} className="w-8 h-8 grid place-items-center rounded-[8px] text-skype-deep hover:bg-sky2-50 disabled:opacity-50">
            <IPlus className="w-4 h-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {!loaded ? (
            <div className="px-3 py-4 text-[12px] text-ink-400">{t('localSpace.loading')}</div>
          ) : notes.length === 0 ? (
            <button type="button" onClick={() => void createNote()} className="w-full text-left px-3 py-3 rounded-[9px] text-[12px] text-ink-500 hover:bg-paper">
              {t('localSpace.empty')}
            </button>
          ) : notes.map((note) => (
            <button key={note.id} type="button" onClick={() => selectNote(note)} className={`w-full text-left px-3 py-2.5 rounded-[9px] mb-1 transition-colors ${selectedId === note.id ? 'bg-paper text-ink-900' : 'text-ink-600 hover:bg-paper/70'}`}>
              <span className="block text-[12px] font-medium truncate">{note.title}</span>
              <span className="block text-[10px] text-ink-400 mt-1 truncate">{note.body || t('localSpace.noPreview')}</span>
            </button>
          ))}
        </div>
      </aside>

      <section className="min-w-0 min-h-0 flex flex-col bg-paper">
        {selectedId ? (
          <>
            <header className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3 border-b border-ink-100">
              <span className="text-[11px] text-ink-400">{dirty ? t('localSpace.unsaved') : t('localSpace.savedLocally')}</span>
              <div className="flex items-center gap-2">
                {publishedCurrentRevision && <button type="button" onClick={() => void openPublishedCopy()} className="h-8 px-2.5 rounded-[7px] text-[11px] text-ink-500 hover:bg-cloud">{t('localSpace.openServerCopy')}</button>}
                {!publishedCurrentRevision && <button type="button" onClick={() => void publishNote()} disabled={sharing || busy || !user} className="h-8 px-2.5 rounded-[7px] text-[11px] text-skype-deep hover:bg-sky2-50 disabled:opacity-40">{sharing ? t('localSpace.publishing') : t(publishedCopy ? 'localSpace.publishUpdatedCopy' : 'localSpace.publishCopy')}</button>}
                <button type="button" onClick={() => void removeNote()} disabled={busy} className="h-8 px-2.5 rounded-[7px] text-[11px] text-ink-500 hover:text-coral-deep hover:bg-coral-soft/30 disabled:opacity-50">
                  <span className="inline-flex items-center gap-1.5"><ITrash className="w-3.5 h-3.5" />{t('localSpace.delete')}</span>
                </button>
                <button type="button" onClick={() => void saveNote()} disabled={busy || !dirty} className="h-8 px-3 rounded-[7px] bg-skype text-white text-[11px] font-semibold hover:bg-skype-deep disabled:opacity-40">
                  {busy ? t('localSpace.saving') : t('localSpace.save')}
                </button>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 sm:px-10 py-7">
              <input aria-label={t('localSpace.noteTitle')} value={title} maxLength={240} onChange={(event) => { editRevision.current += 1; setTitle(event.target.value); setDirty(true) }} className="w-full bg-transparent font-display text-[24px] sm:text-[29px] text-ink-900 outline-none placeholder:text-ink-300" placeholder={t('localSpace.noteTitle')} />
              <textarea aria-label={t('localSpace.noteBody')} value={body} maxLength={1_000_000} onChange={(event) => { editRevision.current += 1; setBody(event.target.value); setDirty(true) }} className="w-full min-h-[50vh] mt-5 resize-none bg-transparent text-[14px] leading-7 text-ink-700 outline-none placeholder:text-ink-300" placeholder={t('localSpace.writeHere')} />
            </div>
          </>
        ) : (
          <div className="flex-1 grid place-items-center px-6 text-center">
            <div className="max-w-[310px]">
              <div className="mx-auto w-12 h-12 rounded-[12px] grid place-items-center bg-sky2-50 text-skype-deep"><IFile className="w-5 h-5" /></div>
              <p className="mt-4 text-[13px] text-ink-600">{t('localSpace.emptyDetail')}</p>
              <button type="button" onClick={() => void createNote()} disabled={busy} className="mt-4 h-9 px-3 rounded-[8px] border border-ink-100 text-[12px] text-skype-deep hover:bg-sky2-50 disabled:opacity-50">{t('localSpace.newNote')}</button>
            </div>
          </div>
        )}
        {error && <div className="px-5 py-2 border-t border-coral/20 bg-coral-soft/20 text-[11px] text-coral-deep" role="alert">{error}</div>}
      </section>
    </main>
  )
}
