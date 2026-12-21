import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeTaskExecutionPlan } from '../../../shared/task-execution.js'
import { conversationHeader } from '../agents/memory-scope.js'

test('normalizeTaskExecutionPlan accepts valid profiles and preserves fields', () => {
  const plan = normalizeTaskExecutionPlan({
    profiles: [
      { botId: 'iris-38c7', resourceId: 'computer:comp-1', engine: 'computer:comp-1:codex', model: 'gpt-6.2-sol' },
      { botId: 'bram-ba2e', model: 'opus' },
    ],
    rememberForConversation: true,
  })
  assert.deepEqual(plan, {
    profiles: [
      { botId: 'iris-38c7', resourceId: 'computer:comp-1', engine: 'computer:comp-1:codex', model: 'gpt-6.2-sol' },
      { botId: 'bram-ba2e', model: 'opus' },
    ],
    rememberForConversation: true,
  })
})

test('normalizeTaskExecutionPlan rejects empty, non-object, oversized or invalid inputs', () => {
  assert.equal(normalizeTaskExecutionPlan(null), null)
  assert.equal(normalizeTaskExecutionPlan('x'), null)
  assert.equal(normalizeTaskExecutionPlan([]), null)
  assert.equal(normalizeTaskExecutionPlan({ profiles: [] }), null)
  assert.equal(normalizeTaskExecutionPlan({ profiles: [{ botId: 'bad id!' }] }), null)
  assert.equal(normalizeTaskExecutionPlan({ profiles: [{ botId: 'ok', model: 'x'.repeat(300) }] }), null)
  assert.equal(normalizeTaskExecutionPlan({ profiles: new Array(21).fill({ botId: 'ok' }) }), null)
})

test('conversationHeader injects project context without changing Bot identity', () => {
  const head = conversationHeader({
    conversation_id: 'c-1',
    conversation_kind: 'group',
    conversation_title: 'Cumora',
    project_name: 'Cumora 测试项目',
    project_context_rules: '所有改动必须通过构建',
    project_context_memory: 'Bot 不绑定 Computer',
    project_context_task: '先读 CONTEXT.md',
    conversation_topic: '主题',
  })
  assert.match(head, /Project: Cumora 测试项目/)
  assert.match(head, /Project rules: 所有改动必须通过构建/)
  assert.match(head, /Project memory: Bot 不绑定 Computer/)
  assert.match(head, /Project default task context: 先读 CONTEXT.md/)
  assert.match(head, /Topic: 主题/)
})

test('conversationHeader stays byte-identical for a project-less conversation', () => {
  const head = conversationHeader({ conversation_id: 'c-2', conversation_kind: 'direct', conversation_title: 'T' })
  assert.equal(head, '# c-2 [direct] "T"')
})
