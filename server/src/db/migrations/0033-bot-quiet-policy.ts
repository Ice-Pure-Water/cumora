import { createHash } from 'node:crypto'

export const BOT_QUIET_POLICY_SQL = `
ALTER TABLE participants
  ADD COLUMN quiet_policy TEXT NOT NULL DEFAULT 'normal'
    CHECK (quiet_policy IN ('normal', 'quiet', 'paused'));

COMMENT ON COLUMN participants.quiet_policy IS 'Bot-level wake policy: normal wakes for all messages; quiet only for direct mentions/quote-replies; paused for no autonomous wakes at all.';
`

export function botQuietPolicyChecksum(): string {
  return createHash('sha256').update(BOT_QUIET_POLICY_SQL).digest('hex')
}
