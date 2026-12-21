import { createHash } from 'node:crypto'

export const EXECUTION_RESOURCES_SQL = `
CREATE TABLE execution_resources (
  id TEXT NOT NULL,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('server', 'local', 'vps')),
  source TEXT NOT NULL CHECK (source IN ('server', 'computer', 'coding_server')),
  source_id TEXT NOT NULL,
  owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  priority INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 10000),
  health TEXT NOT NULL DEFAULT 'unknown' CHECK (health IN ('unknown', 'online', 'offline', 'busy', 'error')),
  capacity JSONB NOT NULL DEFAULT '{}'::jsonb,
  capabilities JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, source, source_id)
);

COMMENT ON TABLE execution_resources IS 'Server-owned catalog of preconfigured Server, local and VPS execution resources.';
COMMENT ON COLUMN execution_resources.id IS 'Stable resource identifier used by Task Segments and execution plans.';
COMMENT ON COLUMN execution_resources.company_id IS 'Workspace that owns and can use the resource.';
COMMENT ON COLUMN execution_resources.kind IS 'Execution category: Server runtime, local Computer or VPS Computer.';
COMMENT ON COLUMN execution_resources.source IS 'Existing subsystem that supplies the resource record.';
COMMENT ON COLUMN execution_resources.source_id IS 'Identifier in the source subsystem, such as a Computer or coding server ID.';
COMMENT ON COLUMN execution_resources.owner_user_id IS 'User whose paired local resource this is, when applicable.';
COMMENT ON COLUMN execution_resources.name IS 'User-facing resource name.';
COMMENT ON COLUMN execution_resources.enabled IS 'Whether new Task Segments may select this resource.';
COMMENT ON COLUMN execution_resources.priority IS 'Selection priority; lower values are preferred after explicit local defaults.';
COMMENT ON COLUMN execution_resources.health IS 'Last known scheduler health state.';
COMMENT ON COLUMN execution_resources.capacity IS 'Resource concurrency and capacity metadata.';
COMMENT ON COLUMN execution_resources.capabilities IS 'Advertised Engine, Model, tool, file and credential capabilities.';
COMMENT ON COLUMN execution_resources.last_seen_at IS 'Last heartbeat or successful catalog refresh time.';

CREATE INDEX execution_resources_select_idx
  ON execution_resources(company_id, enabled, priority, kind, health);
`

export function executionResourcesChecksum(): string {
  return createHash('sha256').update(EXECUTION_RESOURCES_SQL).digest('hex')
}
