import { createHash } from 'node:crypto'

export const CODING_SESSION_MODEL_SQL = `
ALTER TABLE coding_sessions
  ADD COLUMN model TEXT;
`

export function codingSessionModelChecksum(): string {
  return createHash('sha256').update(CODING_SESSION_MODEL_SQL).digest('hex')
}
