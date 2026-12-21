import { createHash } from 'node:crypto'

export const PARTICIPANT_CAPABILITIES_SQL = `
ALTER TABLE participants
  ADD COLUMN skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN who_can_ask JSONB NOT NULL DEFAULT '{"mode":"everyone"}'::jsonb;

COMMENT ON COLUMN participants.skills IS 'Bot-owned capability tags independent of workspace skill files.';
COMMENT ON COLUMN participants.who_can_ask IS 'Access policy controlling which users may @-ask and start Tasks with this Bot.';
`

export function participantCapabilitiesChecksum(): string {
  return createHash('sha256').update(PARTICIPANT_CAPABILITIES_SQL).digest('hex')
}
