# Server egress

The server does not have one shared HTTP client. Four call sites leave the
process, and they do not enforce the same checks. There is no `guard-*.mjs`
that fails CI when a fifth call site appears. This page is the contract each
one actually implements.

| Caller | Destination control | SSRF checks | Redirects | Bounds |
| --- | --- | --- | --- | --- |
| `server/src/og.ts` | Caller-supplied `http(s)` URL | DNS lookup, `BlockList`, connect to a resolved public address | Manual, each hop re-checked | 6s, 1 MB, 5 redirects, Redis cache |
| `server/src/agents/image-fetcher.ts` `fetchImageBytes` | Caller-supplied image URL | Same shape as `og.ts`: reject the answer set if any address is non-public, then connect to a validated address | Manual, each hop re-checked | 5s, 10 MB, 5 redirects, content-type allowlist; failures are cached and dropped |
| `server/src/agents/skills.ts` | Operator `SKILLHUB_URL` only. An agent cannot pass an install URL | None. No DNS or IP check | `redirect: 'error'` | 10s timeout; 100 files, 256 KB each |
| `server/src/agents/computer/registry.ts` | Fixed `https://registry.npmjs.org/cumora/latest` version metadata | Fixed public host | Fetch default redirect handling | One lookup per process per hour; disabled with `CUMORA_DISABLE_DAEMON_VERSION_CHECK=true` |

`router.ts` comments that centralizing fetches would let one place enforce
size, time, and SSRF checks. That central client does not exist. New outbound
calls should follow `og.ts` / `fetchImageBytes` unless the destination is an
operator-configured base URL, and even then a redirect must not be able to
leave that host.

`mirrorAvatar` is the odd one out: the provider URL is not chosen by an
end user today, and a failure must not block sign-in, but the fetch itself
has no private-network check.
