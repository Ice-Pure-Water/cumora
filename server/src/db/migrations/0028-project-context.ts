import { createHash } from 'node:crypto'

export const PROJECT_CONTEXT_SQL = `
ALTER TABLE projects
  ADD COLUMN context_rules TEXT NOT NULL DEFAULT '',
  ADD COLUMN context_memory TEXT NOT NULL DEFAULT '',
  ADD COLUMN context_task TEXT NOT NULL DEFAULT '';

COMMENT ON COLUMN projects.context_rules IS 'Project-wide rules and technical constraints injected into Tasks in this project; does not modify Bot identity.';
COMMENT ON COLUMN projects.context_memory IS 'Project-owned memory and background knowledge injected only for Tasks in this project.';
COMMENT ON COLUMN projects.context_task IS 'Default Task Context applied to new Tasks in this project unless overridden by the current request.';
`

export function projectContextChecksum(): string {
  return createHash('sha256').update(PROJECT_CONTEXT_SQL).digest('hex')
}
