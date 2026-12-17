import { createHash } from 'node:crypto'

export const SERVER_POLICY_SQL = `
INSERT INTO app_settings (key, value, updated_at, updated_by)
VALUES (
  ('cumora' || '.server_policy.v1'),
  '{"managedExecutionEnabled":true,"limits":{"companiesPerUser":null,"agentsPerCompany":null,"humansPerCompany":null},"sub2apiGroupId":null}'::jsonb,
  NOW(),
  'migration-0015'
)
ON CONFLICT (key) DO NOTHING;

-- Managed execution is a Server capability by default. Make its Computer
-- available to every existing workspace and place only agents that have no
-- explicit host; existing local Computer assignments remain untouched.
INSERT INTO computers (id, company_id, name, kind, available_engines, status)
SELECT 'cloud-' || c.id, c.id, 'Cumora Cloud', 'cloud', '["managed"]'::jsonb, 'online'
  FROM companies c
ON CONFLICT (id) DO NOTHING;

UPDATE participants p
   SET computer_id = 'cloud-' || p.company_id,
       engine = 'managed'
 WHERE p.kind = 'agent'
   AND p.computer_id IS NULL
   AND p.company_id IS NOT NULL;
`

export function serverPolicyChecksum(): string {
  return createHash('sha256').update(SERVER_POLICY_SQL).digest('hex')
}
