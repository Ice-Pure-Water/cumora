import { createHash } from 'node:crypto'

export const BOT_MCP_SERVERS_SQL = `
ALTER TABLE participants
  ADD COLUMN mcp_servers JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN participants.mcp_servers IS 'Bot-owned MCP server definitions; secrets are sealed at rest and masked in API responses.';
`

export function botMcpServersChecksum(): string {
  return createHash('sha256').update(BOT_MCP_SERVERS_SQL).digest('hex')
}
