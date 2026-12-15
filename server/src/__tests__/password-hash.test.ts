/**
 * Password hashing primitives (no DB / Redis imports, so this runs as a pure
 * unit test).
 *
 * Run: node --import tsx --test server/src/__tests__/password-hash.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MIN_PASSWORD_LENGTH,
  hashPassword,
  normalizeEmail,
  validatePassword,
  verifyPassword,
} from '../password.js'

test('hashPassword produces a self-describing scrypt string with a unique salt', async () => {
  const a = await hashPassword('correct horse battery staple')
  const b = await hashPassword('correct horse battery staple')
  assert.match(a, /^scrypt:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/)
  assert.notEqual(a, b, 'two hashes of the same password must not share a salt')
  assert.ok(!a.includes('correct horse'))
})

test('verifyPassword accepts the right password and rejects the wrong one', async () => {
  const stored = await hashPassword('s3cret-passphrase')
  assert.equal(await verifyPassword('s3cret-passphrase', stored), true)
  assert.equal(await verifyPassword('s3cret-passphrase ', stored), false)
  assert.equal(await verifyPassword('', stored), false)
})

test('verifyPassword fails closed on missing, malformed, or foreign hashes', async () => {
  for (const stored of [null, undefined, '', 'plain-text', 'bcrypt:$2b$10$abc', 'scrypt:onlytwo', 'scrypt::', 'scrypt:!!!:???']) {
    assert.equal(await verifyPassword('anything', stored as string | null | undefined), false)
  }
})

test('validatePassword enforces only length bounds', () => {
  assert.equal(validatePassword(undefined), 'password is required')
  assert.match(validatePassword('short') ?? '', /at least/)
  assert.equal(validatePassword('a'.repeat(MIN_PASSWORD_LENGTH)), null)
  assert.equal(validatePassword('a'.repeat(201)), 'password must be at most 200 characters')
  // Spaces / unicode / symbols are all allowed — passphrases, not policy puzzles.
  assert.equal(validatePassword('这是一个很长的中文密码短语'), null)
})

test('normalizeEmail lowercases and rejects malformed addresses', () => {
  assert.equal(normalizeEmail('  Owner@Example.COM '), 'owner@example.com')
  assert.equal(normalizeEmail('not-an-email'), null)
  assert.equal(normalizeEmail('a @b.com'), null)
  assert.equal(normalizeEmail(123 as unknown), null)
})
