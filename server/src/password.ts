/**
 * Password primitives for self-hosted (non-OAuth) accounts.
 *
 * Pure Node stdlib — scrypt is built into `node:crypto`, so there is no new
 * dependency. Stored format is self-describing so the cost parameters can be
 * raised later without a schema change:
 *
 *   scrypt:<salt-base64url>:<derived-key-base64url>
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto'

export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 200

const SALT_BYTES = 16
const KEY_BYTES = 64
const SCRYPT_OPTIONS: ScryptOptions = {
  N: 16384,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024,
}

function scryptAsync(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err)
      else resolve(derivedKey)
    })
  })
}

/** Normalize an email for lookup/storage. Returns null when it is not a
 *  plausible address (we do not try to implement RFC 5322 here). */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  if (email.length === 0 || email.length > 254) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  return email
}

/** Returns a user-facing validation message, or null when the password is
 *  acceptable. Length is the only hard rule — long passphrases are welcome. */
export function validatePassword(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'password is required'
  if (raw.length < MIN_PASSWORD_LENGTH) return `password must be at least ${MIN_PASSWORD_LENGTH} characters`
  if (raw.length > MAX_PASSWORD_LENGTH) return `password must be at most ${MAX_PASSWORD_LENGTH} characters`
  return null
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const derived = await scryptAsync(password, salt, KEY_BYTES, SCRYPT_OPTIONS)
  return `scrypt:${salt.toString('base64url')}:${derived.toString('base64url')}`
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (typeof stored !== 'string') return false
  const parts = stored.split(':')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  let salt: Buffer
  let expected: Buffer
  try {
    salt = Buffer.from(parts[1], 'base64url')
    expected = Buffer.from(parts[2], 'base64url')
  } catch {
    return false
  }
  if (salt.length === 0 || expected.length === 0) return false
  try {
    const derived = await scryptAsync(password, salt, expected.length, SCRYPT_OPTIONS)
    return derived.length === expected.length && timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

/**
 * Burn roughly one scrypt verification's worth of time when an account does
 * not exist / has no password, so a failed login does not reveal account
 * existence through response timing.
 */
let dummyHash: Promise<string> | null = null
export async function wastePasswordTime(password: string): Promise<void> {
  try {
    if (!dummyHash) {
      dummyHash = hashPassword('cumora-dummy-password-not-a-real-account')
    }
    await verifyPassword(password, await dummyHash)
  } catch {
    /* best effort — timing equalization only */
  }
}
