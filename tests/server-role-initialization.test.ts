import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

test('joining or becoming a Server does not force a Computer-pairing gate', async () => {
  const app = await readFile(resolve(root, 'src/App.tsx'), 'utf8')
  assert.doesNotMatch(app, /needsOnboarding|forceOnboarding|<Onboarding/)
  await assert.rejects(readFile(resolve(root, 'src/desktop/Onboarding.tsx'), 'utf8'), { code: 'ENOENT' })
})

test('Bot execution location remains a per-Agent configuration', async () => {
  const editor = await readFile(resolve(root, 'src/components/AgentEditor.tsx'), 'utf8')
  assert.match(editor, /agent\.runsOnLabel/)
  assert.match(editor, /computerId/)
  assert.match(editor, /engineLabel/)
})
