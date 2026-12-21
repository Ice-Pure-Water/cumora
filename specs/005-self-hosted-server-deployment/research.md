# 调研：可自托管部署

## 目标理解

“自由部署”指继续使用 Cumora Server 代码，但允许用户把 Server 部署在自己控制的主机或容器平台上；桌面端、Web/PWA 和本机/远程 Computer 可连接该 Server。核心使用不依赖 Cumora 官方托管 API、官方模型网关或官方 Kubernetes 集群。

## 现有能力

- `server/docker/cumora-server.Dockerfile` 已构建 Node Server 和 React SPA；Server 可在同一来源提供 API、WebSocket、上传和 Web 页面。
- Postgres 是持久数据源，Redis 用于实时广播和调度。生产镜像以 `npm run server:start` 启动，数据库迁移由单独的 `npm run migrate` 执行。
- 已有 OrbStack 和 GKE Kubernetes 配置；GKE 指南依赖 GCP Cloud SQL、Memorystore、Workload Identity、Kubernetes Agent Pods 和 FUSE。
- 桌面端可启动本机 Server，也可加入现有 Server；Web/PWA 可连接已运行的 Server。BYOA Computer 协议支持指定 Server URL。
- 账号使用邮箱和密码；`CUMORA_ADMIN_EMAILS` 可提升自托管管理员。模型供应商配置保存在 Server 数据库，并由稳定的 `AGENT_RUNTIME_SECRET` 加密。
- 现有成员、邀请、Bot 和对话都以 company 为内部数据边界。自托管模式可保留一个内部成员容器并复用邀请接受流程；当前注册逻辑会为每个未受邀用户新建工作区，需改为 Server Owner bootstrap 与邀请加入。
- 本地文件上传可写服务器磁盘；R2/S3 兼容对象存储可选。邮件、推送、PostHog、sub2api 等均为可选集成。

## 发现的部署缺口

1. 仓库没有 Docker Compose 部署入口；Docker 镜像、迁移顺序、Postgres、Redis、持久卷和反向代理需用户自行拼装。
2. `server-policy.ts` 和 migration 0015 的服务器托管执行默认值为 `true`。没有 Kubernetes 的独立部署需先手工关闭托管执行，避免新 Bot 被分配到不可用的 Cloud 执行位。
3. Server 列出 Computer 时会请求 `https://registry.npmjs.org/cumora/latest` 检查 CLI 版本；自托管/离线部署尚无关闭或自定义检查源的配置。
4. `agent-cli` 未提供 `--server` 时默认连接 `https://api.cumora.ai`。桌面配对流程会使用当前 Server 地址，但手工部署说明必须明确传入自托管 URL。
5. Electron 自动更新代码指向官方 release feed；这不阻止现有桌面端连接自托管 Server。首期不要求部署者自行托管桌面更新，若需要自有客户端发行渠道再另行支持。
6. GKE 部署资料详尽但绑定 GCP；没有面向普通 VPS/NAS/单机 Docker 主机的一条龙安装、备份、升级和恢复说明。
7. 生产容器的默认监听地址为所有接口；将其公开部署需要反向代理/TLS、WebSocket 转发、允许来源和管理员邮箱等明确配置。
8. 当前产品显示 company/workspace 切换器并允许创建多个租户。自托管单服务器需要隐藏这些入口，并把服务器成员邀请、Owner 管理和对话参与作为产品概念。

## 推荐部署目标

首个正式自托管路径采用单主机 Docker Compose：Server/SPA、Postgres、Redis 和一次性 migration service；通过卷持久化数据库与上传文件；可选 Caddy/Traefik 负责 TLS。无 Kubernetes 时默认关闭 Server 托管执行，Bot 由一台或多台 BYOA Computer 执行。Postgres、Redis 和对象存储仍可替换为用户已有的服务。

通用 Kubernetes/Helm、可水平扩展多实例和离线镜像仓库作为后续阶段，避免首期同时维护多套部署编排。
