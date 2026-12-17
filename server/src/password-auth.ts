/**
 * Email + password authentication for self-hosted deployments.
 *
 * Replaces the OAuth-only sign-in paths (Google / GitHub / GitLab / Apple).
 * Everything downstream of authentication — sessions, ws tickets, tenant
 * membership, admin flags — is reused unchanged: a successful login here
 * mints the same kind of session token `/auth/ws-ticket` and `/auth/me`
 * already expect.
 *
 * Security properties:
 *   - scrypt password hashing with a per-user random salt (password.ts)
 *   - constant-ish response time for unknown accounts (wastePasswordTime)
 *   - sliding-window failure throttle in auth_attempts (email + IP)
 *   - suspended / deleted accounts cannot log in; password change revokes
 *     every existing session for that user
 */
import { createHash, randomUUID } from 'node:crypto'
import { pool } from './db/pool.js'
import { env } from './env.js'
import { audit, createSession, gravatarUrlForEmail } from './auth.js'
import {
  hashPassword,
  normalizeEmail,
  validatePassword,
  verifyPassword,
  wastePasswordTime,
} from './password.js'
import { insertPersonalWorkspace } from './personal-workspace.js'
import { getSettings, isAllowlistedAdmin } from './admin.js'
import { joinAllHands, onboardStarterAgents } from './onboardCompany.js'
import { getServerPolicy } from './server-policy.js'
import { cloudComputerId, ensureCloudComputer } from './agents/computer/registry.js'
import { provisionUser as provisionSub2apiUser, sub2apiConfigured } from './sub2api.js'

/** Error with an HTTP status + a message that is safe to show the user.
 *  `extra` is merged into the JSON error body (e.g. suspension reason). */
export class PasswordAuthError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'PasswordAuthError'
  }
}

export interface PasswordAuthResult {
  token: string
  user: { id: string; email: string; displayName: string; isAdmin: boolean }
  companyId: string | null
}

const THROTTLE_WINDOW_MINUTES = 15
const THROTTLE_MAX_FAILURES_PER_EMAIL = 8
const THROTTLE_MAX_FAILURES_PER_IP = 25

function sanitizeDisplayName(raw: unknown, email: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, 80)
    if (trimmed) return trimmed
  }
  const local = email.split('@')[0] ?? 'You'
  return local.slice(0, 80) || 'You'
}

async function activeCompanyFor(userId: string): Promise<string | null> {
  const { rows } = await pool.query<{ company_id: string }>(
    `SELECT company_id FROM company_members WHERE user_id = $1 ORDER BY joined_at ASC LIMIT 1`,
    [userId],
  )
  return rows[0]?.company_id ?? null
}

async function recentFailures(column: 'email' | 'ip', value: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n
       FROM auth_attempts
      WHERE ${column} = $1
        AND success = FALSE
        AND reason IN ('bad_password', 'unknown_email')
        AND created_at > NOW() - make_interval(mins => $2)`,
    [value, THROTTLE_WINDOW_MINUTES],
  )
  return Number(rows[0]?.n ?? 0)
}

async function recordAttempt(args: {
  email: string | null
  ip: string | null
  success: boolean
  reason: string
}): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO auth_attempts (email, ip, success, reason) VALUES ($1, $2, $3, $4)`,
      [args.email, args.ip, args.success, args.reason],
    )
  } catch (e) {
    console.warn('[auth] failed to record login attempt', e instanceof Error ? e.message : e)
  }
}

async function cleanupOldAttempts(): Promise<void> {
  try {
    await pool.query(`DELETE FROM auth_attempts WHERE created_at < NOW() - INTERVAL '1 day'`)
  } catch {
    /* opportunistic cleanup only */
  }
}

async function assertSignupAllowed(hasValidInvite: boolean): Promise<void> {
  const settings = await getSettings()
  if (settings.signups_paused) {
    throw new PasswordAuthError(403, 'signups are paused on this server')
  }
  if (settings.waitlist_enabled && !hasValidInvite) {
    // The waitlist flow was built around OAuth identities. On a password
    // deployment there is no waitlist signup form, so an enabled waitlist
    // only blocks new public accounts. Invited users can still sign up.
    throw new PasswordAuthError(403, 'new signups require approval on this server')
  }
}

/** True when `inviteToken` names a live invitation that may be redeemed by
 *  `email` (shareable links have no email lock; email-locked invites must
 *  match case-insensitively). */
async function validInviteCompanyFor(inviteToken: unknown, email: string): Promise<string | null> {
  if (typeof inviteToken !== 'string' || inviteToken.length < 8) return null
  const tokenHash = createHash('sha256').update(inviteToken).digest('base64url')
  const { rows } = await pool.query<{ email: string | null; company_id: string }>(
    `SELECT email, company_id FROM company_invitations
      WHERE token_hash = $1
        AND revoked_at IS NULL
        AND expires_at > NOW()
        AND use_count < max_uses
      LIMIT 1`,
    [tokenHash],
  )
  if (!rows[0]) return null
  if (rows[0].email && rows[0].email.toLowerCase() !== email) return null
  return rows[0].company_id
}

/** Create an account and session; self-hosted mode bootstraps/joins one Server, while hosted mode retains personal workspaces. */
export async function registerWithPassword(args: {
  email: unknown
  password: unknown
  displayName?: unknown
  inviteToken?: unknown
  ip: string | null
  userAgent: string | null
}): Promise<PasswordAuthResult> {
  const email = normalizeEmail(args.email)
  if (!email) throw new PasswordAuthError(400, 'a valid email is required')
  const passwordError = validatePassword(args.password)
  if (passwordError) throw new PasswordAuthError(400, passwordError)
  const password = args.password as string
  const displayName = sanitizeDisplayName(args.displayName, email)

  const inviteCompanyId = await validInviteCompanyFor(args.inviteToken, email)
  const validInvite = inviteCompanyId !== null
  const isAdmin = isAllowlistedAdmin(email)
  // The configured Server Owner must be able to bootstrap even when public
  // signups are paused. All later self-hosted registrations still need invites.
  await assertSignupAllowed(validInvite || (env.SELF_HOSTED && isAdmin))

  const existing = await pool.query(`SELECT 1 FROM users WHERE LOWER(email) = $1 LIMIT 1`, [email])
  if (existing.rows[0]) {
    throw new PasswordAuthError(409, 'an account with this email already exists')
  }

  const passwordHash = await hashPassword(password)
  const userId = `u-${randomUUID().slice(0, 12)}`
  const avatar = gravatarUrlForEmail(email)
  let companyId: string | null = null
  let createServer = false

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    try {
      if (env.SELF_HOSTED) {
        // Serialize first-owner signup so concurrent requests cannot create
        // two root scopes for a single-server deployment.
        await client.query("SELECT pg_advisory_xact_lock(0, hashtext('cumora.selfhost.server-owner'))")
        const { rows: serverCompanies } = await client.query<{ id: string }>(
          `SELECT id FROM companies WHERE id <> 'personal' ORDER BY created_at LIMIT 2`,
        )
        if (serverCompanies.length > 1) {
          throw new PasswordAuthError(409, 'this Server contains multiple workspaces; consolidate them before using single-server mode')
        }
        if (serverCompanies[0]) {
          if (inviteCompanyId !== serverCompanies[0].id) {
            throw new PasswordAuthError(403, 'a Server invitation is required to join')
          }
        } else {
          if (inviteCompanyId) throw new PasswordAuthError(410, 'the invited Server is no longer available')
          if (!isAdmin) throw new PasswordAuthError(403, 'the first Server Owner must use an email in CUMORA_ADMIN_EMAILS')
          companyId = 'server'
          createServer = true
        }
      } else {
        companyId = inviteCompanyId ? null : `co-${randomUUID().slice(0, 10)}`
      }

      await client.query(
        `INSERT INTO users (id, email, display_name, password_hash, email_verified_at, is_admin, avatar_url)
           VALUES ($1, $2, $3, $4, NOW(), $5, $6)`,
        [userId, email, displayName, passwordHash, isAdmin, avatar],
      )
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new PasswordAuthError(409, 'an account with this email already exists')
      }
      throw e
    }
    if (companyId) {
      if (createServer) {
        await client.query(
          `INSERT INTO companies (id, name, slug, owner_user_id) VALUES ($1, $2, 'server', $3)`,
          [companyId, env.SERVER_NAME, userId],
        )
      } else {
        await insertPersonalWorkspace(client, {
          companyId,
          name: `${displayName}'s workspace`,
          ownerUserId: userId,
          email,
        })
      }
      await client.query(
        `INSERT INTO company_members (company_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [companyId, userId],
      )
      await client.query(
        `INSERT INTO participants (id, kind, name, role, initial, avatar_bg, avatar_url, status, company_id)
           VALUES ($1, 'human', $2, NULL, $3, '#FF8870', $4, 'avail', $5)
           ON CONFLICT (id, company_id) DO NOTHING`,
        [userId, displayName, displayName.charAt(0).toUpperCase(), avatar, companyId],
      )
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => { /* ignore */ })
    throw e
  } finally {
    client.release()
  }

  // New workspaces use the active Server policy for hosted Bot setup.
  if (companyId) {
    try {
      const policy = await getServerPolicy()
      if (policy.managedExecutionEnabled) await ensureCloudComputer(companyId)
      await onboardStarterAgents(companyId, policy.managedExecutionEnabled
        ? { computerId: cloudComputerId(companyId), engine: 'managed' }
        : undefined)
    } catch (e) {
      console.warn('[auth] starter onboarding failed', e)
    }
    try {
      await joinAllHands({ companyId, participantId: userId })
    } catch (e) {
      console.warn('[auth] join all-hands failed', e)
    }
  }
  if (sub2apiConfigured()) {
    try {
      const r = await provisionSub2apiUser({
        cumoraUserId: userId,
        email,
        displayName,
        quotaGroupId: (await getServerPolicy()).sub2apiGroupId,
      })
      await pool.query(
        `UPDATE users SET sub2api_user_id = $1, sub2api_api_key = $2 WHERE id = $3`,
        [r.sub2apiUserId, r.apiKey, userId],
      )
    } catch (e) {
      console.warn(`[auth] sub2api provisioning failed for ${userId}; legacy fallback`, e instanceof Error ? e.message : e)
    }
  }

  const { token } = await createSession(userId, {
    ip: args.ip ?? undefined,
    ua: args.userAgent ?? undefined,
  })
  await recordAttempt({ email, ip: args.ip, success: true, reason: 'signup' })
  await audit({
    kind: 'signup',
    userId,
    companyId,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: { method: 'password', email },
  })
  await audit({
    kind: 'login',
    userId,
    companyId,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: { method: 'password', email },
  })

  return {
    token,
    user: { id: userId, email, displayName, isAdmin },
    companyId,
  }
}

/** Verify email + password and mint a session. */
export async function loginWithPassword(args: {
  email: unknown
  password: unknown
  ip: string | null
  userAgent: string | null
}): Promise<PasswordAuthResult> {
  const email = normalizeEmail(args.email)
  if (!email) throw new PasswordAuthError(400, 'a valid email is required')
  const password = typeof args.password === 'string' ? args.password : ''
  if (!password) throw new PasswordAuthError(400, 'password is required')

  const emailFailures = await recentFailures('email', email)
  const ipFailures = args.ip ? await recentFailures('ip', args.ip) : 0
  if (emailFailures >= THROTTLE_MAX_FAILURES_PER_EMAIL || ipFailures >= THROTTLE_MAX_FAILURES_PER_IP) {
    await recordAttempt({ email, ip: args.ip, success: false, reason: 'locked' })
    throw new PasswordAuthError(429, 'too many failed sign-in attempts; try again later')
  }

  const { rows } = await pool.query<{
    id: string
    email: string
    display_name: string
    password_hash: string | null
    is_admin: boolean
    suspended_at: string | null
    suspension_reason: string | null
    deleted_at: string | null
  }>(
    `SELECT id, email, display_name, password_hash, is_admin, suspended_at, suspension_reason, deleted_at
       FROM users
      WHERE LOWER(email) = $1
      LIMIT 1`,
    [email],
  )
  const user = rows[0]

  const invalid = () => new PasswordAuthError(401, 'invalid email or password')

  if (!user || user.deleted_at) {
    await wastePasswordTime(password)
    await recordAttempt({ email, ip: args.ip, success: false, reason: 'unknown_email' })
    throw invalid()
  }
  if (!user.password_hash) {
    await wastePasswordTime(password)
    await recordAttempt({ email, ip: args.ip, success: false, reason: 'unknown_email' })
    throw invalid()
  }

  const ok = await verifyPassword(password, user.password_hash)
  if (!ok) {
    await recordAttempt({ email, ip: args.ip, success: false, reason: 'bad_password' })
    throw invalid()
  }

  if (user.suspended_at) {
    await recordAttempt({ email, ip: args.ip, success: false, reason: 'suspended' })
    await audit({
      kind: 'login_suspended',
      userId: user.id,
      ip: args.ip,
      userAgent: args.userAgent,
      detail: { method: 'password', email, reason: user.suspension_reason },
    })
    throw new PasswordAuthError(403, 'account suspended', {
      code: 'suspended',
      reason: user.suspension_reason,
    })
  }

  const companyId = await activeCompanyFor(user.id)
  const { token } = await createSession(user.id, {
    ip: args.ip ?? undefined,
    ua: args.userAgent ?? undefined,
  })
  await recordAttempt({ email, ip: args.ip, success: true, reason: 'ok' })
  await audit({
    kind: 'login',
    userId: user.id,
    companyId,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: { method: 'password', email },
  })
  void cleanupOldAttempts()

  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      isAdmin: user.is_admin,
    },
    companyId,
  }
}

/** Change the signed-in user's password. Revokes all existing sessions and
 *  returns a fresh token so the calling device stays signed in. */
export async function changePassword(args: {
  userId: string
  currentPassword: unknown
  newPassword: unknown
  ip: string | null
  userAgent: string | null
}): Promise<PasswordAuthResult> {
  const currentPassword = typeof args.currentPassword === 'string' ? args.currentPassword : ''
  if (!currentPassword) throw new PasswordAuthError(400, 'current password is required')
  const newPasswordError = validatePassword(args.newPassword)
  if (newPasswordError) throw new PasswordAuthError(400, newPasswordError)
  const newPassword = args.newPassword as string
  if (newPassword === currentPassword) {
    throw new PasswordAuthError(400, 'new password must be different from the current password')
  }

  const { rows } = await pool.query<{
    id: string
    email: string
    display_name: string
    password_hash: string | null
    is_admin: boolean
  }>(
    `SELECT id, email, display_name, password_hash, is_admin FROM users WHERE id = $1 LIMIT 1`,
    [args.userId],
  )
  const user = rows[0]
  if (!user) throw new PasswordAuthError(401, 'authentication required')

  if (!user.password_hash) {
    throw new PasswordAuthError(409, 'this account has no password to change')
  }
  const ok = await verifyPassword(currentPassword, user.password_hash)
  if (!ok) {
    throw new PasswordAuthError(403, 'current password is incorrect')
  }

  const passwordHash = await hashPassword(newPassword)
  await pool.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [passwordHash, args.userId])
  await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [args.userId])

  const companyId = await activeCompanyFor(user.id)
  const { token } = await createSession(user.id, {
    ip: args.ip ?? undefined,
    ua: args.userAgent ?? undefined,
  })
  await audit({
    kind: 'password_change',
    userId: user.id,
    companyId,
    ip: args.ip,
    userAgent: args.userAgent,
    detail: { email: user.email },
  })

  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.display_name,
      isAdmin: user.is_admin,
    },
    companyId,
  }
}
