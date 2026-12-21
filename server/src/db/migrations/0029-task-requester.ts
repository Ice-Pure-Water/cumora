import { createHash } from 'node:crypto'

export const TASK_REQUESTER_SQL = `
ALTER TABLE tasks
  ADD COLUMN requester_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN requester_client_id TEXT;

COMMENT ON COLUMN tasks.requester_user_id IS 'User who initiated the Task; a Bot can serve many requesters concurrently while each Task keeps its own owner.';
COMMENT ON COLUMN tasks.requester_client_id IS 'Client or channel that initiated the Task, such as a browser, desktop, phone or connector.';
`

export function taskRequesterChecksum(): string {
  return createHash('sha256').update(TASK_REQUESTER_SQL).digest('hex')
}
