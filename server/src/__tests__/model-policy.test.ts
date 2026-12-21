import { test } from 'node:test'
import assert from 'node:assert/strict'
import { __setModelDirectoryForTesting } from '../model-config.js'
import { enforceModelPolicy, realTaskModel, supportModel, compactionModel } from '../agents/model-policy.js'

const BIG = 'gpt-big'
const SMALL = 'gpt-small'

__setModelDirectoryForTesting({
  activeProviderId: 'test-provider',
  providers: [{
    id: 'test-provider',
    providerType: 'openai-compatible',
    providerName: 'Test provider',
    baseUrl: 'https://provider.test/v1',
    models: { agent: BIG, support: SMALL, compaction: SMALL, image: 'gpt-image', embedding: 'gpt-embed' },
    apiKeyCiphertext: null,
    catalogModels: [],
    combinations: [{
      id: 'research',
      name: 'Research',
      models: { agent: 'combo-main', support: 'combo-fast', compaction: 'combo-summary' },
    }],
  }],
})

test('real tasks may use the big model', () => {
  assert.equal(enforceModelPolicy(BIG, 'agent-turn'), BIG)
  assert.equal(enforceModelPolicy(BIG, 'convene-speech'), BIG)
})

test('a non-real-task that tries the big model is caught and forced to support', () => {
  for (const purpose of ['compaction', 'steer-summary', 'completion-verify', 'inbox-triage', 'agenda', 'palette', 'gender', 'convene-decision'] as const) {
    assert.equal(enforceModelPolicy(BIG, purpose), SMALL, `${purpose} must be forced off the big model`)
  }
})

test('support-model calls pass through unchanged for every purpose', () => {
  assert.equal(enforceModelPolicy(SMALL, 'inbox-triage'), SMALL)
  assert.equal(enforceModelPolicy(SMALL, 'agent-turn'), SMALL)
})

test('helpers resolve the right tier', () => {
  assert.equal(supportModel(), SMALL)
  assert.equal(compactionModel(), SMALL)
  assert.equal(realTaskModel(null), BIG)
  assert.equal(realTaskModel('gpt-custom'), 'gpt-custom')
})

test('model combinations resolve per-agent main, support and summary models', () => {
  assert.equal(realTaskModel('combo:research'), 'combo-main')
  assert.equal(supportModel('combo:research'), 'combo-fast')
  assert.equal(compactionModel('combo:research'), 'combo-summary')
  assert.equal(supportModel('combo:research', 'agent-fast'), 'combo-fast')
  assert.equal(supportModel('gpt-custom', 'agent-fast'), 'agent-fast')
})

test('a missing combination fails loudly instead of silently using the server default', () => {
  assert.throws(() => realTaskModel('combo:missing'), /not available/)
})
