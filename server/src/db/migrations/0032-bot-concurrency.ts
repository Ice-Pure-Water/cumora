import { createHash } from 'node:crypto'

export const BOT_CONCURRENCY_SQL = `
ALTER TABLE participants
  ADD COLUMN max_concurrent_segments INTEGER NOT NULL DEFAULT 4
    CHECK (max_concurrent_segments BETWEEN 1 AND 16);

COMMENT ON COLUMN participants.max_concurrent_segments IS 'Maximum active Task Segments this Bot may run concurrently across resources and users.';
`

export function botConcurrencyChecksum(): string {
  return createHash('sha256').update(BOT_CONCURRENCY_SQL).digest('hex')
}
