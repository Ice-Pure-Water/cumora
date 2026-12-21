# 实施计划：可自托管部署 Cumora Server

## 架构

- 保留现有 Cumora Node Server、Postgres/Redis 数据层、React SPA、认证 API 和 BYOA Computer 协议；新增可复制的自托管发行方式。
- `CUMORA_SELF_HOSTED=1` 时，产品将整个 Server 实例作为唯一成员边界。桌面端本机 Server 和 Compose Server 都设置该模式；托管式多租户部署不设置。现有 `companies` 记录只作为兼容数据容器：一个有效 company 对应一个 Server，UI 和对外 API 语义称为 Server，不显示工作区切换/创建/删除。
- Server 在 readiness 前用 Postgres advisory lock 初始化自托管范围：拒绝多个非 personal company，给唯一既有范围应用 `CUMORA_SERVER_NAME`，并只在策略仍由 migration 默认值创建时关闭托管执行。
- 首次注册必须匹配 `CUMORA_ADMIN_EMAILS` 中的 allowlist；该用户成为唯一 Server Owner。此后新账号必须持有当前 Server 邀请，接受后加入同一成员集合，不创建个人工作区。
- Compose bootstrap 可把一个既有 company 指定为 Server 并设置展示名称；若发现多个非 personal company，迁移会失败并提示人工处理，不自动合并或丢弃已有对话。
- 以单主机 Compose 作为首个支持目标：`server`、`postgres`、`redis`、`migrate`。`migrate` 使用同一版本镜像运行 `npm run migrate`，完成后 `server` 才启动。
- Server 容器通过同源路径提供 `/api`、`/runtime`、WebSocket、上传和 SPA；建议前置 Caddy/Traefik 做 TLS、域名和 WebSocket 代理。
- Postgres 数据目录和本地上传目录使用命名卷或明确绑定卷。Redis 用于实时状态，不作为业务数据备份源。配置 R2/S3 后上传改用对象存储。
- Compose 默认禁用 Server 托管执行。默认值只在首次初始化时应用；管理员修改后持久保留。无 K8s 时 Bot 由本机或远程 Computer 执行。
- 服务端凭据集中由 `.env` / secrets 注入：`DATABASE_URL`、`REDIS_URL`、稳定的 `AGENT_RUNTIME_SECRET`、管理员邮箱和公开 URL。生产启动继续拒绝开发用密钥。
- Compose 默认从当前源码目录构建 Server 镜像，不要求拉取 Cumora 官方镜像仓库；部署者也可构建并推送到自己的镜像仓库，再用 Git tag/SHA 固定版本。升级步骤为备份 → 构建或拉取指定版本 → 完成 migration service → 启动 Server；失败时依据兼容性说明回滚镜像并恢复数据。

## 自托管模式与官方服务隔离

- 为 Computer 版本检查增加可关闭/可配置的源；官方发行保持当前默认行为，自托管 Compose 默认关闭 npm registry 检查。
- BYOA CLI 由 UI 和文档明确传入当前 Server URL；可以接受 `CUMORA_SERVER_URL` 环境变量，保留面向官方用户的既有默认值。
- 桌面应用的更新渠道与 Server 部署解耦；首期不要求用户自行托管桌面更新源。使用现有桌面应用时，用户仍可把连接地址指向自托管 Server。
- 将网络访问分成核心服务与可选集成，并更新 `docs/EGRESS.md`：模型 API、邮件、R2/S3、推送、分析只有配置后才调用；自托管默认路径不访问 Cumora 官方 API。

## 配置和初始化

- 新增 `server/docker/compose.selfhost.yaml` 与 `.env.selfhost.example`，明确必需项、默认值、端口、卷、健康检查、镜像版本和 secrets 用法。
- 公开 URL 用于邀请/认证链接；同源 SPA 部署默认不需要宽泛 CORS。只有拆分前端来源时才配置精确的 `CUMORA_CORS_ORIGINS`。
- 首次启动后由 `CUMORA_ADMIN_EMAILS` 中配置的 Owner 邮箱注册唯一 Server Owner。后续成员通过邀请加入当前 Server。模型供应商由管理员配置，BYOA 模式不要求 Server 保存模型 API 密钥。
- 上传默认走本地卷；R2/S3、邮件、APNs/FCM、sub2api、PostHog 保持 opt-in。文档逐项指出缺少配置时的产品行为和外部出站目标。

## 安全和运维

- Compose 不直接把 Postgres/Redis 暴露到公网；Server 端口默认只对宿主机或反向代理开放。
- Docker 镜像按最小运行依赖和非 root 用户加固，同时兼容当前 Kubernetes Agent Runtime；卷目录的 UID/GID 和上传写权限纳入验收。
- 提供健康检查、启动顺序和清晰的迁移日志。应用 readiness 依赖数据库可用；迁移服务失败必须阻止 Server 可用。
- 备份包括 Postgres、上传卷，以及稳定的 `AGENT_RUNTIME_SECRET` 和部署配置；对象存储需按其自身策略备份。提供可执行的恢复说明。
- 保留现有 OrbStack/GKE 文档；Compose 仍是普通单机/VM 的正式支持入口。另提供一个面向已有集群的单副本 Helm chart 和 EKS/AKS values 示例；多副本 HA 暂不支持，边界见 `docs/SELF_HOSTING_HA.md`。

## 数据模型

- 不新增业务表。服务器托管策略仍保存在 `app_settings`。
- 单 Server 模式继续使用一个内部 `companies` 行承载兼容的成员和数据边界；产品概念是 Server，客户端不暴露 company/workspace 切换。现有多工作区数据不会被自动合并。
- 需要明确“部署默认值”和“管理员已保存值”的区别，保证 Compose 首次初始化可关闭托管执行，而后续重启/升级不会覆盖管理员修改。
- Compose 配置、密钥和数据文件由运维卷管理，不写入客户端缓存或 Git。

## 验证策略

- 配置单独的 Docker Compose 集成环境，使用空数据卷走完 Postgres/Redis readiness、migration、Server health 和首个登录。
- 重启 Server 和 Compose 项目后读回用户、Bot、模型设置与上传文件；验证密钥未轮换。
- 从独立桌面端/PWA 连接自托管域名，验证登录、HTTP、WebSocket 和 BYOA Computer 配对。
- 在禁用 Server 版本检查和第三方集成时记录 Server 出站请求，确认无 Cumora 官方 API、npm registry、邮件、R2 或模型提供商请求。
- 运行原有 GKE/OrbStack 部署检查，保护现有 Kubernetes 部署不受 Compose 默认值影响。
