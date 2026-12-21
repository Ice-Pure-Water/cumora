# 自托管 Cumora Server

本指南在自有 Linux 主机上通过 Docker Compose 部署 Cumora Server。它继续使用 Cumora Server、数据库结构和客户端协议，但不要求连接 Cumora 官方 API、官方模型网关或官方 Kubernetes 集群。

自托管模式以整个 Server 作为唯一成员和共享对话边界：Owner 邀请成员加入当前 Server，客户端不显示工作区切换或创建。桌面端的本机 Server 也采用这一模式。本文首期部署路径使用单台主机、Postgres、Redis 和 BYOA Computer。模型服务、邮件、R2/S3、推送和分析均可选。

## 需要

- Docker Engine 和 Docker Compose v2
- 若要公开访问：一个指向主机的域名，防火墙开放 TCP 80/443
- 若要 Bot 执行：一台安装并登录受支持 Agent CLI 的本机或远程 Computer

## 首次启动

```bash
cp .env.selfhost.example .env.selfhost
openssl rand -hex 24
openssl rand -hex 32
```

将第一个值填入 `POSTGRES_PASSWORD` 和 `DATABASE_URL`，第二个值填入 `AGENT_RUNTIME_SECRET`。设置 `CUMORA_ADMIN_EMAILS`、`CUMORA_SERVER_NAME`，并确保首个 Owner 注册使用 allowlist 中的邮箱。首个 Owner 之后，新账号必须通过当前 Server 的邀请链接注册。`AGENT_RUNTIME_SECRET` 必须保存在安全位置并在升级后保持不变；它用于加密数据库中的模型供应商密钥。

在仓库根目录启动：

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml up -d --build
```

Compose 会启动 Postgres 和 Redis，执行一次性 migration/bootstrap，再启动 Server。初次运行后打开 <http://localhost:5181>，用 `CUMORA_ADMIN_EMAILS` 中配置的邮箱注册；该用户成为 `CUMORA_SERVER_NAME` 的 Server Owner。之后成员通过 Owner 创建的邀请加入同一个 Server，不会创建个人工作区。首次 self-host bootstrap 会关闭 Server 托管执行；管理员之后可在 Server 设置中修改，后续启动不会覆盖该选择。已有数据库只有一个非 personal company 时，它会作为 Server 的内部成员容器；发现多个时 bootstrap 会失败并要求先人工处理，不会自动合并对话或 Bot。

数据库和上传文件分别保存在 `postgres_data`、`cumora_uploads` 卷。`docker compose down` 不会删除这些卷。不要在需要保留数据时运行 `docker compose down -v`。Server 容器以镜像内的 `node` 用户（UID 1000）运行；命名上传卷首次创建时从镜像 `/data/uploads` 复制正确 ownership。若自行改为宿主机 bind mount，需先在宿主机把目录 owner/group 设为容器的 UID/GID（默认 `1000:1000`），并给目录最小写权限；不要用 root 运行 Server 来绕过权限错误。

## 公网域名和 TLS

将 `.env.selfhost` 中的 `CUMORA_PUBLIC_URL`、`PUBLIC_HOST` 都改为 `https://cumora.example.com`，将 `CUMORA_PUBLIC_DOMAIN` 改成同一域名，并将 DNS A/AAAA 记录指向主机。`CUMORA_PUBLIC_URL` 用于认证和邀请回跳；`PUBLIC_HOST` 用于生成模型可抓取的绝对上传 URL。开放 TCP 80/443 后运行：

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml --profile public up -d --build
```

Caddy 会为该域名申请和续期 TLS 证书，并把 HTTP、WebSocket 和 SPA 请求转发到 Cumora Server。Server 的宿主机端口仍绑定到 `127.0.0.1`，Postgres/Redis 不发布到公网。Caddy 的证书状态保存在 `caddy_data` 卷中。

若使用已有反向代理，保持 `/api`、`/runtime`、`/uploads` 和 WebSocket upgrade 请求转发到 Server，并在 `CUMORA_CORS_ORIGINS` 中只列出确实需要的额外客户端来源。打包 Electron 客户端使用 `app://cumora` 来源。

## 外部 Postgres/Redis

Compose 默认仍会启动本地 Postgres/Redis。若使用已有服务，将 `DATABASE_URL` 和 `REDIS_URL` 改为其连接地址，并确保 Compose 主机可以访问；不要把数据库端口暴露给公网。Postgres 用户需要创建 schema 和运行迁移的权限。

## 在已有 Kubernetes 集群使用 Helm

仓库附有 `server/helm/cumora` chart，面向已运行的 EKS、AKS 或其他标准 Kubernetes 集群。Chart 部署一个 Server replica，要求部署者预先提供 PostgreSQL/Redis、namespace Secret、Ingress controller 和上传 PVC；EKS/AKS values 示例位于 `server/helm/cumora/examples/`。首期正式支持仍是单机 Compose，Helm 不会替部署者创建数据库、Redis、TLS controller 或 Computer Engine。

## 离线镜像、签名和私有镜像源

离线部署应在联网的受控 builder 上构建固定 commit 和架构的 Server 镜像；Dockerfile 构建需要 npm registry 和 `dl.k8s.io`。离线主机只导入已经构建完成的镜像，不运行 `up --build`。

```bash
IMAGE=registry.example.net/cumora/server:0.18.11
ARCHIVE=cumora-server-0.18.11-linux-arm64.tar.gz
docker build -f server/docker/cumora-server.Dockerfile -t "$IMAGE" .
docker save "$IMAGE" | gzip > "$ARCHIVE"
cosign sign-blob --key cosign.key --bundle "$ARCHIVE.bundle" --tlog-upload=false "$ARCHIVE"
sha256sum "$ARCHIVE" > "$ARCHIVE.sha256"
```

通过独立可信渠道分发 `cosign.pub`。离线主机先校验文件摘要和签名，再导入：

```bash
sha256sum -c "$ARCHIVE.sha256"
cosign verify-blob --key cosign.pub --bundle "$ARCHIVE.bundle" "$ARCHIVE"
gunzip -c "$ARCHIVE" | docker load
docker image inspect "$IMAGE" --format '{{.Id}}'
```

若需要离线运行 Compose 内置依赖，还要分别导入固定版本的 Postgres、Redis 和（启用 public profile 时）Caddy 镜像。设置 `.env.selfhost` 中的 `CUMORA_IMAGE` 为已导入 tag，启动时省略 `--build`。私有 registry 部署则设置 `CUMORA_IMAGE` 为私有镜像 tag 或 digest，并配置集群的 pull secret；不要在生产配置中使用浮动的 `latest` tag。Helm 的私有镜像与 pull secret 可通过 chart values 配置。

以上流程签名和传递 Server 镜像；BYOA Computer 是独立设备服务，其 CLI/Engine 安装和 Provider 登录仍按该设备的供给策略准备。完全隔离网络的 Computer 需预先准备可运行的 Engine 和 daemon CLI。

## Bot 和模型

Compose 自托管默认关闭 Server 托管执行，因此不需要 Kubernetes 或 Cumora Cloud。进入 **Me → Computers**，连接本机 Computer；远程机器可在 **Computers** 中复制包含自托管 Server URL 的配对命令。手工运行 CLI 时显式传入 `--server https://cumora.example.com`，也可设置 `CUMORA_SERVER_URL`。

BYOA 模式使用 Computer 上已有的本地 Agent 账号。若需要 Server 侧模型能力，在 Admin → Models 配置部署者自己的模型提供商和 API key；凭据由 `AGENT_RUNTIME_SECRET` 加密保存。未配置时不会自动转用 Cumora 官方模型额度。

邮件、R2/S3、APNs/FCM、sub2api 和 PostHog 都是可选集成；未设置相关配置时不会成为核心登录、消息和 BYOA 运行的前置条件。外部出站目标见 [`EGRESS.md`](EGRESS.md)。Server 的 Computer 版本检查在 Compose profile 中关闭；客户端更新渠道不影响连接自托管 Server。

### 桌面客户端更新渠道

桌面应用的更新 feed 与 Server origin 分开。官方 Cumora 桌面应用仍从发行配置中的官方 feed 更新；连接自托管 Server 不会改变客户端更新源。当前没有在 Server 管理界面配置任意桌面更新源的能力。若部署者要分发自行构建的桌面客户端，需要在构建/签名流水线单独指定其 generic 或 GitHub update provider；这不是自托管 Server 的前置条件。

## 备份、升级和恢复

备份至少包含：

- Postgres 数据库（例如用 `pg_dump` 从 Postgres 容器导出）
- `cumora_uploads` 卷
- `.env.selfhost` 中的稳定 `AGENT_RUNTIME_SECRET` 和数据库连接配置
- 使用 Caddy 时的 `caddy_data` 卷（可重新签发证书，但保留可减少恢复等待）

停止 Server 写入后导出数据库：

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml stop server
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml exec -T postgres \\
  sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > cumora.sql
```

找出上传卷并打包：

```bash
UPLOAD_VOLUME="$(docker volume ls --filter label=com.docker.compose.volume=cumora_uploads --format '{{.Name}}')"
docker run --rm -v "$UPLOAD_VOLUME:/data:ro" -v "$PWD:/backup" alpine \\
  tar czf /backup/cumora-uploads.tgz -C /data .
```

恢复时先启动 Postgres 但不要启动 Server，重建空数据库并导入 SQL：

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml up -d postgres
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml exec -T postgres \\
  sh -c 'dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml exec -T postgres \\
  sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < cumora.sql
UPLOAD_VOLUME="$(docker volume ls --filter label=com.docker.compose.volume=cumora_uploads --format '{{.Name}}')"
docker run --rm -v "$UPLOAD_VOLUME:/data" -v "$PWD:/backup" alpine \\
  tar xzf /backup/cumora-uploads.tgz -C /data
```

恢复后再启动完整 Compose。备份文件应和 `.env.selfhost` 一起放在受保护的位置。

升级时先停止写入并备份，再拉取/构建固定版本，运行 Compose。migration service 成功后 Server 才启动：

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml up -d --build
```

若 migration 失败，查看 `docker compose logs migrate`，不要删除 Postgres 卷。回滚前检查该版本 migration 的兼容性；如果 migration 已改变 schema，按备份恢复数据库和上传卷后再回滚。

## 离线部署和私有镜像源

Dockerfile 构建阶段需要访问 npm registry 和 `dl.k8s.io`，因此应在可联网的受控 builder 上完成构建，再把固定版本镜像和校验信息传入隔离网络。不要在离线主机执行 `up --build`。

1. 固定 Git commit、平台架构和镜像 tag；生成镜像并记录 digest 与 SBOM。
2. 使用组织私钥签名镜像，传递镜像归档、签名 bundle 和独立保存的公钥。离线主机先用公钥验证签名与 digest，再导入镜像。
3. 同时预载 Compose 需要的 `postgres:16-alpine`、`redis:7-alpine`；使用 public profile 时也预载 `caddy:2-alpine`。
4. `.env.selfhost` 中将 `CUMORA_IMAGE` 设为导入的 tag 或私有 registry 的固定 digest，启动时不要传 `--build`。连接私有 registry 时，由运维配置私有 registry CA/凭据并固定 digest。
5. 断网运行时保持 `CUMORA_DISABLE_DAEMON_VERSION_CHECK=1`；可选集成和 BYOA 运行仍需各自可达的 Provider/服务，只有完全不配置时才不会请求它们。

Server 镜像可以从私有 registry 拉取，也可以通过 `docker save`/`docker load` 在网络隔离区传递。镜像签名校验公钥和 deployment manifest 应通过独立可信渠道分发，不能只依赖与镜像同一路径传输的 checksum 文件。

## 高可用和多副本边界

Compose 与本指南当前支持单个 Server replica。Helm chart 也默认单副本；把副本数调大前，需要共享 PostgreSQL、Redis 和 runtime secret，并为上传配置 R2/S3 或支持多节点的共享卷。Scheduler/后台任务的 leader 与 claim 行为并非全部支持多副本，必须按 [`SELF_HOSTING_HA.md`](SELF_HOSTING_HA.md) 的任务 ownership 表规划，不能只增加 Deployment replicas。通用 HA 契约与验证项见该文档；当前尚未完成多副本故障演练。

## 状态检查

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml ps
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml logs --tail=100 server migrate
curl http://127.0.0.1:5181/api/health
```

自托管 Server 只会为已配置的可选集成和 Computer 版本源发起相应请求；默认 Compose 不请求 Cumora 官方 API 或 npm daemon 版本检查。
