import { createHash } from 'node:crypto'

export const TASKS_AND_SEGMENTS_SQL = `
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  conversation_id TEXT,
  source_message_id TEXT,
  project_id TEXT,
  primary_bot_id TEXT,
  execution_plan JSONB NOT NULL DEFAULT '{}'::jsonb,
  delivery_target JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'waiting', 'completed', 'failed', 'cancelled', 'expired')),
  result JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, company_id) REFERENCES conversations(id, company_id) ON DELETE SET NULL,
  FOREIGN KEY (source_message_id) REFERENCES messages(id) ON DELETE SET NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
  FOREIGN KEY (primary_bot_id, company_id) REFERENCES participants(id, company_id) ON DELETE SET NULL
);

CREATE TABLE task_segments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL,
  resource_id TEXT,
  engine TEXT,
  model TEXT,
  required_capabilities JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'claimed', 'running', 'waiting', 'completed', 'failed', 'cancelled', 'expired')),
  lease_id TEXT,
  lease_expires_at TIMESTAMPTZ,
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  input_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  result JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (bot_id, company_id) REFERENCES participants(id, company_id) ON DELETE CASCADE,
  FOREIGN KEY (resource_id, company_id) REFERENCES execution_resources(id, company_id) ON DELETE SET NULL
);

COMMENT ON TABLE tasks IS 'Durable user-visible Bot work item with delivery target and child execution segments.';
COMMENT ON COLUMN tasks.id IS 'Stable Task identifier.';
COMMENT ON COLUMN tasks.company_id IS 'Workspace that owns the Task.';
COMMENT ON COLUMN tasks.conversation_id IS 'Conversation that originated the Task, when applicable.';
COMMENT ON COLUMN tasks.source_message_id IS 'Message that created the Task, when applicable.';
COMMENT ON COLUMN tasks.project_id IS 'Project context for this Task, not a Bot binding.';
COMMENT ON COLUMN tasks.primary_bot_id IS 'Bot responsible for this Task when one Bot is primary.';
COMMENT ON COLUMN tasks.execution_plan IS 'Task-level resource, Engine and Model choices.';
COMMENT ON COLUMN tasks.delivery_target IS 'Server-owned destination metadata for the final result.';
COMMENT ON COLUMN tasks.status IS 'Durable Task lifecycle state.';
COMMENT ON COLUMN tasks.result IS 'Merged Task result metadata and output references.';
COMMENT ON COLUMN tasks.error IS 'Terminal or user-visible Task error.';
COMMENT ON TABLE task_segments IS 'Independently claimable execution units for concurrent Task work.';
COMMENT ON COLUMN task_segments.id IS 'Stable Segment identifier.';
COMMENT ON COLUMN task_segments.task_id IS 'Parent Task identifier.';
COMMENT ON COLUMN task_segments.company_id IS 'Workspace that owns the Segment.';
COMMENT ON COLUMN task_segments.bot_id IS 'Bot whose context and permissions run this Segment.';
COMMENT ON COLUMN task_segments.resource_id IS 'Selected Resource; null while waiting for Resource resolution.';
COMMENT ON COLUMN task_segments.engine IS 'Engine selected for this Segment.';
COMMENT ON COLUMN task_segments.model IS 'Model selected for this Segment.';
COMMENT ON COLUMN task_segments.required_capabilities IS 'Capabilities a Resource must advertise before claiming.';
COMMENT ON COLUMN task_segments.status IS 'Segment lifecycle state.';
COMMENT ON COLUMN task_segments.lease_id IS 'Worker lease token for safe reclaim and completion.';
COMMENT ON COLUMN task_segments.lease_expires_at IS 'Lease expiry used to reclaim abandoned work.';
COMMENT ON COLUMN task_segments.attempt IS 'Number of claim attempts.';
COMMENT ON COLUMN task_segments.input_context IS 'Resolved Bot, Project, Task and Conversation context for execution.';
COMMENT ON COLUMN task_segments.result IS 'Segment result and execution receipt.';
COMMENT ON COLUMN task_segments.error IS 'Segment failure reason.';

CREATE INDEX tasks_company_status_idx ON tasks(company_id, status, updated_at DESC);
CREATE INDEX tasks_conversation_idx ON tasks(company_id, conversation_id, created_at DESC);
CREATE INDEX task_segments_queue_idx ON task_segments(company_id, status, created_at);
CREATE INDEX task_segments_resource_idx ON task_segments(company_id, resource_id, status, updated_at);
CREATE UNIQUE INDEX task_segments_active_lease_idx ON task_segments(lease_id) WHERE lease_id IS NOT NULL AND status IN ('claimed', 'running');
`

export function tasksAndSegmentsChecksum(): string {
  return createHash('sha256').update(TASKS_AND_SEGMENTS_SQL).digest('hex')
}
