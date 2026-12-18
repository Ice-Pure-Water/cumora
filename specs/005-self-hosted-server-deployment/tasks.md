# 实施任务：可自托管部署 Cumora Server

## Phase 1：Compose 最小部署路径（US1）

**验收**：空主机按一份 Compose 配置启动 Postgres、Redis、迁移和 Server；迁移失败时 Server 不提供 ready。

- [X] T001 [P] 新增 `server/docker/compose.selfhost.yaml`，默认从仓库源码构建 Server 镜像，定义 Server、Postgres、Redis 和 one-shot migration service、健康检查、依赖顺序及端口边界；允许部署者覆写为自有镜像仓库。
- [X] T002 调整 Server 镜像运行入口，使 migration service 与长期 Server service 使用同一版本镜像，并在迁移成功后启动 Server。
- [X] T003 新增 `.env.selfhost.example`，列出公开 URL、管理员邮箱、稳定 runtime secret、数据库/Redis 地址、托管执行默认值和可选卷配置。
- [X] T004 为 Postgres 和本地上传数据配置持久卷；确认 Redis 的持久化选择符合其 pub/sub 与 presence 用途。
- [X] T005 镜像已按 `node` 用户运行并设置上传目录 owner；隔离容器验证 `uid=1000(node)`、`/data/uploads` 为 `1000:1000` 且可写；GKE/OrbStack 镜像与迁移所有权测试通过。

## Phase 2：自托管默认行为和服务地址（US2/US3）

**验收**：没有 Kubernetes 时初始 Bot 等待本机 Computer；客户端和 Computer 均使用部署者 Server URL。

- [X] T006 在部署初始化路径应用 `managedExecutionEnabled=false` 默认值，只在尚无管理员修改时执行；覆盖新建工作区、Computer 配对和重启场景。
- [X] T007 在 `agent-cli` 支持/明确 `CUMORA_SERVER_URL` 或等效自托管配置；桌面/PWA 生成的 Computer 配对命令继续携带活动 Server URL。
- [X] T008 验证邀请 URL、`CUMORA_AUTH_DONE_URL`、`CUMORA_INVITE_BASE_URL` 和 `PUBLIC_HOST` 使用配置公开 origin；Caddyfile 配置与 Render 静态校验通过，WebSocket 直连握手通过。Composer 端到端、附件公开 URL 读取及经 Caddy 的完整代理链路未单独实测。
- [X] T009 将 npm daemon 版本检查做成可关闭或可配置源；Compose 自托管 profile 默认不访问 npm registry。

## Phase 3：安全、可恢复升级与文档（US1/US3）

**验收**：用户可以部署、备份、升级和恢复；可选集成不会成为核心服务的隐式依赖。

- [X] T011 更新 `.env.example`、`docs/EGRESS.md` 和自托管部署文档，说明核心/可选外部请求、管理员引导、模型配置和 BYOA URL。
- [X] T012 编写反向代理 TLS、域名、WebSocket、上传大小限制和 CORS 示例；首期至少提供 Caddy 或 Nginx 的可运行配置。
- [X] T013 编写版本化镜像升级、migration、回滚限制和数据库/上传/密钥备份恢复步骤。
- [X] T014 隔离部署实测：production dev secret 拒绝启动、自定义 secret 通过；Owner bootstrap/登录；初始托管执行默认关闭；外部 Postgres/Redis 上迁移与 readiness 200；卷权限 uid 1000 可写。

## Phase 4：端到端部署验收

- [X] T015 [P] 隔离 Docker 空卷启动 Compose：migration 完成、Postgres/Redis healthy、Server readiness 200、SPA/API 同源 200。
- [X] T016 独立容器完成登录、邀请加入与 WebSocket 握手；本机 daemon 配对后，starter Bot 用本机 Codex 在隔离会话中执行 `cumora reply` 并回复 `SELFHOST_BOT_REPLY_OK`。该验证使用了同一台主机上的独立容器和临时 daemon。
- [X] T017 重启与重新迁移后读回 Owner、seed participants、模型 provider 配置和上传 canary；`pg_dump` 导入恢复库并查询到 Owner，上传卷 tgz 恢复到新卷并可读。
- [X] T018 在 internal-only Compose 网络（外网不可达、可选集成未配置）运行，readiness 保持 200，外部 npm registry 不可达，`CUMORA_DISABLE_DAEMON_VERSION_CHECK=1`；未用主机抓包逐条审计出站域名，仅验证了隔离网络下核心启动/健康路径不依赖外网。
- [X] T019 运行 deployment/startup/migration 等既有 GKE/OrbStack 检查与本机 Server 检查：focused 123 项通过；`npm test` 1816 pass、7 skipped、0 failed；typecheck 通过。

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

- [X] T020 新增 `server/helm/cumora` 单副本通用 chart 与 EKS/AKS values 示例；`helm lint` 和两个 provider values render 通过。真实集群部署仍需环境验收。
- [X] T021 新增 `docs/SELF_HOSTING_HA.md`，记录多副本共享依赖、后台任务 owner 和当前不支持的 HA 边界；尚未承诺或实测 HA。
- [X] T022 在 `docs/SELF_HOSTING.md` 记录联网构建、镜像归档导入、cosign 签名验证及私有 registry 固定镜像的离线流程。
- [X] T023 确认 Electron 更新 feed 与 Server origin 解耦；标准自托管不需要自建客户端 feed，定制分发须在独立桌面构建中配置。
