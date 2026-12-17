/** BYOA model selection: Cumora pins explicit Agent/Computer values and
 * otherwise leaves the local engine's configured default in control. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveEngineModel, resolveEngineFastModel, resolveTriageModel } from '../agents/computer/daemon.js'

test('an explicit Agent/Computer pin is passed through', () => {
  assert.equal(resolveEngineModel('claude-opus-4-7'), 'claude-opus-4-7')
  assert.equal(resolveEngineFastModel('claude-haiku-4-5'), 'claude-haiku-4-5')
})

test('an unset pin stays unset so the local CLI/provider owns its default', () => {
  assert.equal(resolveEngineModel(null), null)
  assert.equal(resolveEngineModel(undefined), null)
  assert.equal(resolveEngineFastModel(null), null)
  assert.equal(resolveEngineFastModel(undefined), null)
})

test('triage uses the explicit fast pin, then the local engine-reported default', () => {
  assert.equal(resolveTriageModel('gpt-5.4-mini', 'local-small'), 'gpt-5.4-mini')
  assert.equal(resolveTriageModel(null, 'local-small'), 'local-small')
  assert.equal(resolveTriageModel(null), undefined)
})
