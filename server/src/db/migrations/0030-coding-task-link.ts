import { createHash } from 'node:crypto'

export const CODING_TASK_LINK_SQL = `
ALTER TABLE tasks
  ADD COLUMN coding_session_id TEXT REFERENCES coding_sessions(id) ON DELETE SET NULL;

ALTER TABLE task_segments
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent' CHECK (kind IN ('agent', 'coding'));

COMMENT ON COLUMN tasks.coding_session_id IS 'Legacy Coding session this Task mirrors; null for ordinary agent Tasks.';
COMMENT ON COLUMN task_segments.kind IS 'Segment kind: agent runs under the generic worker, coding runs under the Coding worker.';
`

export function codingTaskLinkChecksum(): string {
  return createHash('sha256').update(CODING_TASK_LINK_SQL).digest('hex')
}
