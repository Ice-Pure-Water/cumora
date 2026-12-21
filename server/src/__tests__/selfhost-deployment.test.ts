import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { load } from 'js-yaml'

type ComposeDocument = {
  'x-cumora-environment': Record<string, string>
  services: Record<string, {
    ports?: string[]
    security_opt?: string[]
    cap_drop?: string[]
    volumes?: string[]
    depends_on?: Record<string, { condition?: string }>
  }>
}

const root = resolve(process.cwd())
const composeText = await readFile(resolve(root, 'server/docker/compose.selfhost.yaml'), 'utf8')
const compose = load(composeText) as ComposeDocument
const dockerfile = await readFile(resolve(root, 'server/docker/cumora-server.Dockerfile'), 'utf8')
const caddyfile = await readFile(resolve(root, 'server/docker/Caddyfile.selfhost'), 'utf8')

test('self-host Compose uses the configured public origin for auth, invites, and model-fetchable uploads', () => {
  const env = compose['x-cumora-environment']
  assert.equal(env.CUMORA_AUTH_DONE_URL, '${CUMORA_PUBLIC_URL:-http://localhost:5181}/')
  assert.equal(env.CUMORA_INVITE_BASE_URL, '${CUMORA_PUBLIC_URL:-http://localhost:5181}/')
  assert.equal(env.PUBLIC_HOST, '${PUBLIC_HOST:-${CUMORA_PUBLIC_URL:-http://localhost:5181}}')
  assert.match(caddyfile, /reverse_proxy server:5181/)
})

test('self-host Compose keeps stateful services private and the Server loopback-bound', () => {
  assert.deepEqual(compose.services.server.ports, ['127.0.0.1:${CUMORA_BIND_PORT:-5181}:5181'])
  assert.equal(compose.services.postgres.ports, undefined)
  assert.equal(compose.services.redis.ports, undefined)
  assert.ok(compose.services.server.security_opt?.includes('no-new-privileges:true'))
  assert.ok(compose.services.server.cap_drop?.includes('ALL'))
  assert.ok(compose.services.server.volumes?.some((volume) => volume.endsWith(':/data/uploads')))
  assert.equal(compose.services.server.depends_on?.migrate?.condition, 'service_completed_successfully')
  const envKeys = Object.keys(compose['x-cumora-environment'])
  for (const optionalIntegration of ['RESEND_API_KEY', 'R2_ENDPOINT', 'SUB2API_ADMIN_KEY', 'POSTHOG_API_KEY', 'APNS_KEY_PATH', 'FCM_SERVICE_ACCOUNT_JSON']) {
    assert.equal(envKeys.includes(optionalIntegration), false, `${optionalIntegration} must remain opt-in`)
  }
  assert.equal(compose['x-cumora-environment'].CUMORA_DISABLE_DAEMON_VERSION_CHECK, '1')
})

test('the shared Server image runs non-root with writable upload ownership', async () => {
  assert.match(dockerfile, /RUN mkdir -p \/data\/uploads && chown node:node \/data\/uploads/)
  assert.match(dockerfile, /^USER node$/m)
  const gkeManifest = await readFile(resolve(root, 'server/k8s/cumora-server.gke.yaml'), 'utf8')
  assert.match(gkeManifest, /image: quay\.io\/yetoneful\/cumora-server:/)
})

test('production startup rejects the public development runtime secret', () => {
  const entry = "import('./server/src/env.ts')"
  const baseEnv: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' }
  // Keep the key present but empty so dotenv cannot repopulate the repository's
  // local development secret during this child process.
  baseEnv.AGENT_RUNTIME_SECRET = ''
  const rejected = spawnSync(process.execPath, ['--import', 'tsx', '-e', entry], {
    cwd: root,
    env: baseEnv,
    encoding: 'utf8',
  })
  assert.notEqual(rejected.status, 0)
  assert.match(`${rejected.stdout}${rejected.stderr}`, /AGENT_RUNTIME_SECRET is still the dev default/)

  const accepted = spawnSync(process.execPath, ['--import', 'tsx', '-e', entry], {
    cwd: root,
    env: { ...baseEnv, AGENT_RUNTIME_SECRET: 'selfhost-test-secret' },
    encoding: 'utf8',
  })
  assert.equal(accepted.status, 0, accepted.stderr)
})
