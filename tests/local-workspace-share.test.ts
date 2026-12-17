import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publishLocalNoteToServer, type PublishLocalNoteDependencies } from '../src/lib/local-workspace-share.js'
import type { LocalNote } from '../src/lib/local-workspace.js'

function note(overrides: Partial<LocalNote> = {}): LocalNote {
  return {
    id: 'note-1', workspaceId: 'workspace-1', title: 'Private note', body: 'Only share this when I choose.',
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:01.000Z',
    ...overrides,
  }
}

function dependencies(options: { failSend?: boolean } = {}) {
  const state = { createCalls: [] as Array<{ title: string; requestId: string }>, body: '', destroyed: false }
  const deps: PublishLocalNoteDependencies = {
    createDocument: async (input) => {
      state.createCalls.push(input)
      return { id: 'doc-copy-1', updatedAt: '2026-12-01T00:00:01.000Z' }
    },
    openSession: (_id, _user, onSyncState) => {
      const text = {
        value: '',
        get length() { return this.value.length },
        insert(index: number, value: string) { this.value = `${this.value.slice(0, index)}${value}${this.value.slice(index)}`; state.body = this.value },
        delete(index: number, length: number) { this.value = `${this.value.slice(0, index)}${this.value.slice(index + length)}`; state.body = this.value },
      }
      return {
        synced: Promise.resolve(),
        doc: { getText: () => text, transact: (callback) => { callback(); onSyncState(options.failSend ? new Error('socket offline') : null) } },
        destroy: () => { state.destroyed = true },
      }
    },
    getDocument: async () => ({ updatedAt: '2026-12-01T00:00:02.000Z' }),
    wait: async () => {},
  }
  return { state, deps }
}

test('publishing creates a server document snapshot with the local note body', async () => {
  const { state, deps } = dependencies()
  const copy = await publishLocalNoteToServer({
    note: note(), workspaceId: 'workspace-1', serverOrigin: 'https://team.example.com/',
    user: { id: 'user-1', name: 'User' },
  }, deps)
  assert.equal(copy.serverOrigin, 'https://team.example.com')
  assert.equal(copy.documentId, 'doc-copy-1')
  assert.equal(copy.publishedRevision, note().updatedAt)
  assert.equal(state.createCalls[0]?.title, 'Private note')
  assert.match(state.createCalls[0]?.requestId ?? '', /^local-workspace-1-note-1-/)
  assert.equal(state.body, 'Only share this when I choose.')
  assert.equal(state.destroyed, true)
})

test('retries for the same server and local revision reuse the recorded copy', async () => {
  const { state, deps } = dependencies()
  const existing = {
    serverOrigin: 'https://team.example.com', documentId: 'doc-copy-1',
    publishedRevision: note().updatedAt, publishedAt: '2026-12-01T00:00:03.000Z',
  }
  const result = await publishLocalNoteToServer({
    note: note({ serverCopies: [existing] }), workspaceId: 'workspace-1',
    serverOrigin: 'https://team.example.com/', user: { id: 'user-1', name: 'User' },
  }, deps)
  assert.equal(result, existing)
  assert.deepEqual(state.createCalls, [])
})

test('published snapshots are independent across servers and note revisions', async () => {
  const { state, deps } = dependencies()
  await publishLocalNoteToServer({
    note: note(), workspaceId: 'workspace-1', serverOrigin: 'https://team.example.com',
    user: { id: 'user-1', name: 'User' },
  }, deps)
  await publishLocalNoteToServer({
    note: note({ updatedAt: '2026-12-01T00:00:04.000Z' }), workspaceId: 'workspace-1', serverOrigin: 'https://other.example.com',
    user: { id: 'user-1', name: 'User' },
  }, deps)
  assert.equal(state.createCalls.length, 2)
  assert.notEqual(state.createCalls[0]?.requestId, state.createCalls[1]?.requestId)
})

test('a failed server write leaves the local note untouched', async () => {
  const { state, deps } = dependencies({ failSend: true })
  const source = note()
  await assert.rejects(publishLocalNoteToServer({
    note: source, workspaceId: 'workspace-1', serverOrigin: 'https://team.example.com',
    user: { id: 'user-1', name: 'User' },
  }, deps), /socket offline/)
  assert.equal(source.body, 'Only share this when I choose.')
  assert.equal(source.serverCopies, undefined)
  assert.equal(state.destroyed, true)
})
