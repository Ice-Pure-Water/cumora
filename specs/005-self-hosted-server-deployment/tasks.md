# 实施任务：可自托管部署 Cumora Server

## Phase 1：Compose 最小部署路径（US1）

**验收**：空主机按一份 Compose 配置启动 Postgres、Redis、迁移和 Server；迁移失败时 Server 不提供 ready。

- [X] T001 [P] 新增 `server/docker/compose.selfhost.yaml`，默认从仓库源码构建 Server 镜像，定义 Server、Postgres、Redis 和 one-shot migration service、健康检查、依赖顺序及端口边界；允许部署者覆写为自有镜像仓库。
- [X] T002 调整 Server 镜像运行入口，使 migration service 与长期 Server service 使用同一版本镜像，并在迁移成功后启动 Server。
- [X] T003 新增 `.env.selfhost.example`，列出公开 URL、管理员邮箱、稳定 runtime secret、数据库/Redis 地址、托管执行默认值和可选卷配置。
- [X] T004 为 Postgres 和本地上传数据配置持久卷；确认 Redis 的持久化选择符合其 pub/sub 与 presence 用途。
- [ ] T005 加固容器权限和用户；验证非 root 运行时的上传目录权限，并保持现有 Kubernetes 镜像使用方式兼容。

## Phase 2：自托管默认行为和服务地址（US2/US3）

**验收**：没有 Kubernetes 时初始 Bot 等待本机 Computer；客户端和 Computer 均使用部署者 Server URL。

- [X] T006 在部署初始化路径应用 `managedExecutionEnabled=false` 默认值，只在尚无管理员修改时执行；覆盖新建工作区、Computer 配对和重启场景。
- [X] T007 在 `agent-cli` 支持/明确 `CUMORA_SERVER_URL` 或等效自托管配置；桌面/PWA 生成的 Computer 配对命令继续携带活动 Server URL。
- [ ] T008 验证 Composer、邀请、认证回跳和公开文件 URL 使用配置的公开 origin；为需要时提供精确 CORS 与 WebSocket 代理配置。
- [X] T009 将 npm daemon 版本检查做成可关闭或可配置源；Compose 自托管 profile 默认不访问 npm registry。

## Phase 3：安全、可恢复升级与文档（US1/US3）

**验收**：用户可以部署、备份、升级和恢复；可选集成不会成为核心服务的隐式依赖。

- [X] T011 更新 `.env.example`、`docs/EGRESS.md` 和自托管部署文档，说明核心/可选外部请求、管理员引导、模型配置和 BYOA URL。
- [X] T012 编写反向代理 TLS、域名、WebSocket、上传大小限制和 CORS 示例；首期至少提供 Caddy 或 Nginx 的可运行配置。
- [X] T013 编写版本化镜像升级、migration、回滚限制和数据库/上传/密钥备份恢复步骤。
- [ ] T014 验证 production secret gate、管理员 bootstrap、登录、默认关闭托管执行、外部 Postgres/Redis 和本地卷权限。

## Phase 4：端到端部署验收

- [ ] T015 [P] 在隔离 Docker 环境中从空卷启动 Compose，验证 migrate、readiness、健康检查和 SPA/API 同源访问。
- [ ] T016 从另一台设备或独立容器连接自托管 URL，验证登录、WebSocket、Computer 配对和本地 Bot 回复。
- [ ] T017 重启并升级 Compose 后读回用户、Bot、模型配置和上传文件；执行备份恢复演练。
- [ ] T018 在禁用更新检查和第三方集成时采集出站请求，确认核心功能不访问 Cumora 官方 API、npm registry、sub2api、Resend、R2 或模型供应商。
- [ ] T019 运行既有本机 Server 和 GKE/OrbStack 部署检查，确认官方托管部署默认值及现有本机流程未被意外覆盖。

## Phase 5：Server Owner 与成员邀请（US4）

**验收**：自托管模式只有一个 Server 成员范围；Owner 由配置邮箱初始化；后续用户通过邀请加入；客户端不暴露工作区概念。

- [X] T024 在环境配置和 `/auth/me` 能力中加入单 Server 模式与 Server 名称；默认多工作区模式保持不变。
- [X] T025 将首个 allowlisted 注册用户设为 Server Owner；Server 已有 Owner 后，注册必须提供当前 Server 邀请，并在接受后加入同一 Server。
- [X] T026 单 Server 模式拒绝 `POST /companies` 和 Server 删除；启动 bootstrap 将一个既有 company 映射为 Server，检测到多个时 fail closed，不自动合并数据。
- [X] T027 自托管客户端隐藏工作区切换/创建入口，显示 Server 名称及 Owner 的成员管理/邀请入口。
- [X] T028 邀请弹窗、预览、接受和成功页面使用 Server 与 Server 成员文案；被邀请者加入服务器共享对话。
- [X] T029 单 Server Owner 可查看成员、授予管理员角色、撤销成员访问；成员不能删除 Server。
- [X] T030 检查多工作区模式、个人本地空间和已有自托管单 Server 数据在该模式下的兼容边界。
- [X] T031 增加集成用例覆盖 Owner bootstrap、无邀请注册拒绝、邀请加入同一 Server、共享对话可见和禁止创建/删除成员范围。

## 后续阶段（首期不阻塞）

- [ ] T020 添加通用 Kubernetes/Helm 部署包和非 GKE 云厂商示例。
- [ ] T021 评估多 Server 副本、共享对象存储、作业选主和高可用 Postgres/Redis 的运维契约。
- [ ] T022 提供完全离线镜像导入、镜像签名和私有更新源的操作说明。
- [ ] T023 若部署者需要自行分发桌面客户端，再评估 Electron 自托管更新 feed；不作为自托管 Server 的前置条件。
