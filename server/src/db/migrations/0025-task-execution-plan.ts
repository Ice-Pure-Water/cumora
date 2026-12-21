import { createHash } from 'node:crypto'

export const TASK_EXECUTION_PLAN_SQL = `
ALTER TABLE messages
  ADD COLUMN execution_plan JSONB;
`

export function taskExecutionPlanChecksum(): string {
  return createHash('sha256').update(TASK_EXECUTION_PLAN_SQL).digest('hex')
}
