import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import 'fake-indexeddb/auto'
import { deleteLocalNote, listLocalNotes, recordLocalNoteServerCopy, saveLocalNote } from '../src/lib/local-workspace.js'

const databaseName = 'cumora-personal-workspace'
const originalFetch = globalThis.fetch

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('database delete blocked'))
  })
}

beforeEach(deleteDatabase)
afterEach(async () => {
  globalThis.fetch = originalFetch
  await deleteDatabase()
})

test('local notes support create, update, list, and delete', async () => {
  const first = await saveLocalNote({ title: 'Personal note', body: 'private' }, 'local-a')
  assert.equal(first.workspaceId, 'local-a')
  assert.equal(first.title, 'Personal note')
  assert.equal((await listLocalNotes('local-a')).length, 1)

  const updated = await saveLocalNote({ id: first.id, title: 'Renamed', body: 'still private' }, 'local-a')
  assert.equal(updated.id, first.id)
  assert.equal(updated.createdAt, first.createdAt)
  assert.notEqual(updated.updatedAt, '')
  assert.equal((await listLocalNotes('local-a'))[0]?.body, 'still private')

  assert.equal(await deleteLocalNote(first.id, 'local-a'), true)
  assert.deepEqual(await listLocalNotes('local-a'), [])
  assert.equal(await deleteLocalNote(first.id, 'local-a'), false)
})

test('local notes are partitioned by the device workspace ID', async () => {
  const first = await saveLocalNote({ title: 'A note', body: 'A' }, 'workspace-a')
  await saveLocalNote({ title: 'Another note', body: 'B' }, 'workspace-b')
  assert.deepEqual((await listLocalNotes('workspace-a')).map((note) => note.id), [first.id])
  assert.equal(await deleteLocalNote(first.id, 'workspace-b'), false)
  await assert.rejects(saveLocalNote({ id: first.id, title: 'Wrong owner', body: 'x' }, 'workspace-b'), /local-note-owner-mismatch/)
})

test('published Server copies remain separate from later local edits', async () => {
  const note = await saveLocalNote({ title: 'Private source', body: 'version one' }, 'workspace-share')
  await recordLocalNoteServerCopy(note.id, 'workspace-share', {
    serverOrigin: 'https://team.example.com/', documentId: 'doc-copy-1',
    publishedRevision: note.updatedAt, publishedAt: new Date().toISOString(),
  })
  const edited = await saveLocalNote({ id: note.id, title: note.title, body: 'version two' }, 'workspace-share')
  assert.equal(edited.body, 'version two')
  assert.deepEqual(edited.serverCopies?.map((copy) => copy.documentId), ['doc-copy-1'])
  assert.equal(edited.serverCopies?.[0]?.serverOrigin, 'https://team.example.com')
})

test('local note CRUD does not depend on a Server connection', async () => {
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('unexpected Server call') }
  const note = await saveLocalNote({ title: 'Offline', body: 'available without a network' }, 'workspace-offline')
  assert.equal((await listLocalNotes('workspace-offline'))[0]?.id, note.id)
  assert.equal(await deleteLocalNote(note.id, 'workspace-offline'), true)
  assert.equal(fetchCalls, 0)
})

test('local notes validate titles and content bounds', async () => {
  await assert.rejects(saveLocalNote({ title: '  ', body: '' }, 'workspace-a'), /local-note-title-required/)
  await assert.rejects(saveLocalNote({ title: 'x'.repeat(241), body: '' }, 'workspace-a'), /local-note-title-too-long/)
  await assert.rejects(saveLocalNote({ title: 'Large', body: 'x'.repeat(1_000_001) }, 'workspace-a'), /local-note-body-too-long/)
})
