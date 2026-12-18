# Cumora Server Helm chart

This chart deploys a single Cumora Server process with an external PostgreSQL and Redis service. It is a generic Kubernetes option for operators who already manage a cluster; Docker Compose remains the first supported self-hosted path.

The chart does not create credentials or database services. Create a Secret in the release namespace with these keys before installing:

- `DATABASE_URL`
- `REDIS_URL`
- `AGENT_RUNTIME_SECRET` (stable across restarts/upgrades)
- `CUMORA_ADMIN_EMAILS`

Example:

```bash
kubectl create namespace cumora
kubectl -n cumora create secret generic cumora \
  --from-literal=DATABASE_URL='postgres://cumora:REDACTED@postgres.example.net:5432/cumora' \
  --from-literal=REDIS_URL='rediss://:REDACTED@redis.example.net:6379' \
  --from-literal=AGENT_RUNTIME_SECRET="$(openssl rand -hex 32)" \
  --from-literal=CUMORA_ADMIN_EMAILS='admin@example.com'
helm upgrade --install cumora ./server/helm/cumora \
  --namespace cumora \
  --set image.tag=0.18.11 \
  --set env.serverName='My Cumora Server' \
  --set env.publicUrl='https://cumora.example.com' \
  --set ingress.enabled=true \
  --set ingress.host='cumora.example.com'
```

Set `env.publicHost` to a URL reachable by configured model providers when vision input must fetch uploaded images. By default it follows `env.publicUrl`. Keep `env.corsOrigins` restricted to additional cross-origin clients; same-origin ingress needs no broad CORS rule. The ingress controller must support WebSocket upgrades for `/ws`.

The default deployment uses one replica and a `ReadWriteOnce` PVC for local uploads. Keep one replica unless you have shared upload storage, highly available PostgreSQL/Redis, and have reviewed `docs/SELF_HOSTING_HA.md`. The chart runs migrations in an init container before starting the Server and uses `/api/livez` and `/api/health` probes.

## Provider values examples

- `examples/eks-values.yaml`: EKS with an existing ALB ingress controller and EBS CSI storage class.
- `examples/aks-values.yaml`: AKS with an existing ingress controller and managed-csi storage class.

These examples configure only the Cumora Server chart. They do not provision a database, Redis, ingress controller, DNS, TLS certificates, or BYOA Computer.
