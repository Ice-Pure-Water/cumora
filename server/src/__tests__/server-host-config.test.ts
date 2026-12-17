import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { resolveUploadDirectory, serverListenOptions } from '../server-config.js'
import { env } from '../env.js'

test('Server keeps its default listener when HOST is omitted', () => {
  const original = process.env.HOST
  try {
    delete process.env.HOST
    assert.deepEqual(serverListenOptions('', 5181), { port: 5181 })
  } finally {
    if (original === undefined) delete process.env.HOST
    else process.env.HOST = original
  }
})

test('local Server can bind explicitly to loopback', () => {
  assert.deepEqual(serverListenOptions('127.0.0.1', 5189), { port: 5189, host: '127.0.0.1' })
  assert.equal(env.HOST, process.env.HOST ?? '')
})

test('upload directory resolves either the default or an override path', () => {
  assert.equal(resolveUploadDirectory('/tmp/cumora', ''), resolve('/tmp/cumora/server/uploads'))
  assert.equal(resolveUploadDirectory('/tmp/cumora', '/var/lib/cumora/uploads'), resolve('/var/lib/cumora/uploads'))
})
