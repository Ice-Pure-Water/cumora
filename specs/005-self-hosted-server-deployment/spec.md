# 可自托管部署 Cumora Server

## 概述

让用户可以把现有 Cumora Server 部署在自己控制的 Linux 主机或容器平台上，并让桌面端、Web/PWA 和 Computer 连接该实例。服务端仍使用 Cumora 代码和数据模型；目标是独立运行和部署，不依赖 Cumora 官方托管 API、官方算力或官方模型网关。

首期以单主机 Docker Compose 为正式支持路径。桌面端“本机作为 Server”也采用同一单服务器成员规则；保留 GKE 多工作区部署作为另一种模式。Postgres、Redis、本地文件存储可随 Compose 启动，也可连接用户已有服务；邮件、对象存储、推送、模型网关和分析等集成保持可选。

## 用户故事

### US1 - 在自有主机上启动 Cumora（P1）

部署者在自有主机配置必要环境变量并启动 Compose 服务，随后可通过自己的域名访问 Cumora Web/API，并在桌面端加入该 Server。

**验收场景**

1. Given 一台满足 Docker Compose 要求的 Linux 主机，When 部署者按文档配置密钥、管理员邮箱和公开 URL 并启动服务，Then Server 健康、数据库迁移完成，Web 和 API 可通过同一公开来源访问。
2. Given 初次启动且 Postgres/Redis 尚未就绪，When Compose 启动，Then migration service 等待依赖健康后执行迁移；迁移失败时 Server 不进入可用状态并返回可诊断日志。
3. Given 用户重启或升级容器，When 服务恢复，Then Bot、账号、模型配置和上传文件仍保留。
4. Given 桌面端或 PWA 指向自托管 URL，When 用户登录并打开工作区，Then 客户端和 WebSocket 只连接该 Server。

### US2 - 不依赖官方托管算力运行 Bot（P1）

没有 Kubernetes 的部署默认使用本机或远程 BYOA Computer 执行 Bot。

**验收场景**

1. Given 首次初始化的 Compose 部署，When 创建账号和工作区，Then 托管执行默认关闭，Bot 等待本地 Computer，不分配到不可用的 Cloud Computer。
2. Given 部署者配对一台 Computer，When Bot 被分配到该 Computer，Then Bot 经自托管 Server 收到消息并由该 Computer 执行。
3. Given 部署者显式启用并配置 Kubernetes runtime，When 其选择 Server 托管执行，Then Server 使用该部署者自己的集群；没有配置时显示可恢复错误。

### US3 - 管理外部集成和更新来源（P1）

部署者能够区分 Cumora 核心服务与可选第三方服务，并可关闭不需要的更新检查。

**验收场景**

1. Given 邮件、R2/S3、APNs/FCM、sub2api、PostHog 未配置，When Server 启动，Then 核心登录、工作区、消息和 BYOA Computer 能力可用，未配置的集成不阻断启动。
2. Given 部署者关闭更新检查或配置自己的检查源，When用户查看 Computer 版本，Then Server 不请求 Cumora 官方服务或 npm 官方注册表。
3. Given Computer 配对命令由自托管客户端生成，When 部署者执行该命令，Then 命令使用当前自托管 Server URL，不回退到 `api.cumora.ai`。

### US4 - 以服务器为唯一成员边界（P1）

自托管 Server 有一个 Owner 和一组成员；成员通过邀请加入当前 Server，并在其中参与对话。自托管产品界面不创建或切换工作区。

**验收场景**

1. Given 一个空白自托管 Server，When `CUMORA_ADMIN_EMAILS` allowlist 中的用户首次成功注册，Then 该用户成为 Server Owner，系统创建唯一 Server 成员范围，不创建个人工作区。
2. Given Server 已有 Owner，When 新用户未持有邀请链接而注册，Then 注册被拒绝并提示向 Server Owner 获取邀请。
3. Given Owner 创建邀请且新成员接受，When 邀请完成，Then 新成员加入当前 Server、成为成员参与者，并可进入服务器对话；不会创建新的 Server 或工作区。
4. Given 用户已登录自托管 Server，When 查看顶部导航和成员管理，Then 显示 Server 名称、成员与邀请操作，不显示工作区切换、创建或删除操作。
5. Given 非自托管的多工作区 Server，When 用户切换或创建工作区，Then 既有行为保持不变。

## 功能需求

- **FR-001**：项目 MUST 提供可复现的 Docker Compose 部署文件，至少包含 Cumora Server、Postgres、Redis 和一次性数据库迁移步骤。
- **FR-002**：Server readiness MUST 依赖成功的 schema 验证和健康的数据库；Compose MUST 在迁移成功后才启动 Server。
- **FR-003**：Compose MUST 持久化 Postgres 数据和本地上传文件；升级或重启不得轮换 `AGENT_RUNTIME_SECRET` 或丢失这些数据。
- **FR-004**：自托管生产启动 MUST 拒绝公开的开发密钥，并提供生成和保存稳定密钥的步骤。
- **FR-005**：自托管初始部署 MUST 默认关闭 Server 托管执行，且只在尚未被管理员修改时应用该默认值；后续重启和升级 MUST 保留管理员设置。
- **FR-006**：部署者 MUST 能配置管理员邮箱、外部公开 URL、数据库、Redis、上传目录、CORS 来源和 Server 监听地址。
- **FR-007**：Web/API 同源部署 MUST 支持 WebSocket 反向代理；桌面端和 BYOA Computer MUST 能以自托管 Server origin 配对和登录。
- **FR-008**：当可选第三方集成未配置时，核心 Server MUST 可启动；文档 MUST 说明各集成的外部数据流和必需配置。
- **FR-009**：Computer 版本检查 MUST 可关闭或指向部署者配置的版本源；关闭后不得向官方 npm registry 发请求。
- **FR-010**：BYOA Computer 的配对命令 MUST 显式携带当前 Server URL；手工 CLI 使用方式 MUST 说明 `--server`，并避免用户误连官方 API。
- **FR-012**：文档 MUST 覆盖首次部署、管理员初始化、域名/TLS、更新与迁移、数据库和上传备份、恢复及故障诊断。
- **FR-013**：首期部署 MUST 能使用 Compose 内置 Postgres/Redis，也 MUST 支持通过环境变量连接外部 Postgres/Redis。
- **FR-014**：首期自托管 MUST 不要求 Kubernetes；启用 Server 托管执行属于后续由部署者自行配置 Kubernetes runtime 的可选能力。
- **FR-015**：自托管单服务器模式 MUST 将一个 Server 实例作为唯一成员与共享数据边界；客户端 MUST 不提供工作区创建、切换或删除。
- **FR-016**：空白 Server MUST 仅允许 `CUMORA_ADMIN_EMAILS` allowlist 中的用户完成首次注册；首个成功注册的 allowlisted 用户成为 Server Owner 并初始化唯一 Server 成员范围。
- **FR-017**：单服务器模式下，后续新用户注册 MUST 需要当前 Server 的有效邀请；邀请接受后加入当前 Server，不创建个人工作区或新的 Server 范围。
- **FR-018**：Server Owner MUST 能邀请、查看、提升和移除服务器成员；服务器成员可以参加其获准访问的服务器对话。
- **FR-019**：单服务器模式 MUST 禁止通过客户端创建或删除 Server 成员范围；现有多工作区模式保持原有行为。

## 非目标

- 重写或移除 Cumora Server、数据库结构、认证协议或客户端 API。
- 首期交付通用 Helm Chart、跨区域高可用、自动横向扩缩容或托管 Kubernetes。
- 将所有可选功能替换为内置服务；邮件、模型提供商、推送和对象存储仍由部署者按需选择。
- 提供官方运营的数据库、模型额度、Computer 或租户控制面。
- 首期自行托管桌面应用更新分发；桌面应用可以继续使用现有发行渠道，同时连接部署者自己的 Server。

## 成功标准

- **SC-001**：新部署者按单份 Compose 文档和 `.env` 模板，可在自有 Linux 主机启动健康的 Server，无需访问 Cumora 官方 API。
- **SC-002**：Compose 重启和升级后，账号、Bot 配置、模型设置与上传文件均可读回。
- **SC-003**：在没有 Kubernetes 的部署中，所有新建 Bot 默认等待 BYOA Computer，不触发 Server 托管执行。
- **SC-004**：桌面端和 PWA 可通过部署者域名完成登录、消息收发和 WebSocket 实时更新。
- **SC-005**：关闭 Server 版本检查后，可通过网络出站日志确认 Server 未连接 Cumora 官方 API 或 npm registry；启用的模型/邮件等第三方服务按配置访问。
- **SC-006**：备份恢复演练可恢复数据库、稳定密钥和上传文件，且已加密的模型密钥仍可解密。
- **SC-007**：自托管登录后只显示一个 Server 成员范围，邀请成员后其 `/auth/me` 结果仍指向同一个 Server，且客户端没有工作区切换/创建入口。
- **SC-008**：Server Owner 的邮箱来自首次部署的 allowlist；非受邀注册被拒绝，邀请接受会在当前 Server 中创建成员关系。

## 假设

- 首期部署主机运行 Docker Engine 和 Docker Compose v2；部署者负责域名、TLS 终止和主机防火墙。
- BYOA Computer 可运行在 Server 主机或其他设备，通过 HTTPS/WSS 连接公开 Server URL。
- Server 模型配置由部署者在管理员界面设置；若改用 BYOA，本地模型提供商凭据保留在配对 Computer 上。
- 项目 MIT 许可证允许部署者自行构建、修改和分发其部署版本；桌面更新源由部署者自行决定。
