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

数据库和上传文件分别保存在 `postgres_data`、`cumora_uploads` 卷。`docker compose down` 不会删除这些卷。不要在需要保留数据时运行 `docker compose down -v`。

## 公网域名和 TLS

将 `.env.selfhost` 中的 `CUMORA_PUBLIC_URL` 改为 `https://cumora.example.com`，将 `CUMORA_PUBLIC_DOMAIN` 改成同一域名，并将 DNS A/AAAA 记录指向主机。开放 TCP 80/443 后运行：

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml --profile public up -d --build
```

Caddy 会为该域名申请和续期 TLS 证书，并把 HTTP、WebSocket 和 SPA 请求转发到 Cumora Server。Server 的宿主机端口仍绑定到 `127.0.0.1`，Postgres/Redis 不发布到公网。Caddy 的证书状态保存在 `caddy_data` 卷中。

若使用已有反向代理，保持 `/api`、`/runtime`、`/uploads` 和 WebSocket upgrade 请求转发到 Server，并在 `CUMORA_CORS_ORIGINS` 中只列出确实需要的额外客户端来源。打包 Electron 客户端使用 `app://cumora` 来源。

## 外部 Postgres/Redis

Compose 默认仍会启动本地 Postgres/Redis。若使用已有服务，将 `DATABASE_URL` 和 `REDIS_URL` 改为其连接地址，并确保 Compose 主机可以访问；不要把数据库端口暴露给公网。Postgres 用户需要创建 schema 和运行迁移的权限。

## Bot 和模型

Compose 自托管默认关闭 Server 托管执行，因此不需要 Kubernetes 或 Cumora Cloud。进入 **Me → Computers**，连接本机 Computer；远程机器可在 **Computers** 中复制包含自托管 Server URL 的配对命令。手工运行 CLI 时显式传入 `--server https://cumora.example.com`，也可设置 `CUMORA_SERVER_URL`。

BYOA 模式使用 Computer 上已有的本地 Agent 账号。若需要 Server 侧模型能力，在 Admin → Models 配置部署者自己的模型提供商和 API key；凭据由 `AGENT_RUNTIME_SECRET` 加密保存。未配置时不会自动转用 Cumora 官方模型额度。

邮件、R2/S3、APNs/FCM、sub2api 和 PostHog 都是可选集成；未设置相关配置时不会成为核心登录、消息和 BYOA 运行的前置条件。外部出站目标见 [`EGRESS.md`](EGRESS.md)。Server 的 Computer 版本检查在 Compose profile 中关闭；客户端更新渠道不影响连接自托管 Server。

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

## 状态检查

```bash
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml ps
docker compose --env-file .env.selfhost -f server/docker/compose.selfhost.yaml logs --tail=100 server migrate
curl http://127.0.0.1:5181/api/health
```

自托管 Server 只会为已配置的可选集成和 Computer 版本源发起相应请求；默认 Compose 不请求 Cumora 官方 API 或 npm daemon 版本检查。
