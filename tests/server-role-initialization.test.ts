import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

test('self-hosted Server policy is part of the merged runtime', async () => {
  const router = await readFile(resolve(root, 'server/src/api/router.ts'), 'utf8')
  const policy = await readFile(resolve(root, 'server/src/server-policy.ts'), 'utf8')
  assert.match(router, /getServerPolicy/)
  assert.match(policy, /managedExecutionEnabled/)
})

test('Bot execution location remains a per-Agent configuration', async () => {
  const editor = await readFile(resolve(root, 'src/app/sections/agents/Editor.tsx'), 'utf8')
  assert.match(editor, /computerId/)
  assert.match(editor, /engine/)
})
