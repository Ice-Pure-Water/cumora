# Cumora Bot / Resource / Task 实施任务

依据：[IMPLEMENTATION-AUDIT.md](./IMPLEMENTATION-AUDIT.md)

任务按依赖顺序排列。每个阶段完成后必须通过对应验证，才能进入下一阶段。

## Phase 0 — 稳定现状

- [~] P0.1 ExecutionBar 无限更新已修复并通过真实网页验收；组件级回归测试仍需补充。
- [x] P0.2 修复和更新 Agent placement 兼容判断及旧测试。
- [x] P0.3 全量测试已拆分为 Server 1700、Frontend/worker 490 两组并通过。
- [x] P0.4 Ego Lite 真实打开网页对话，确认无 `Maximum update depth exceeded`，执行资源 API 200。

验收：前端 build、Server typecheck、ExecutionBar 回归测试和真实对话页面通过。

## Phase 1 — Resource Catalog

- [x] P1.1 新增 Server-owned `execution_resources` 表，保存资源身份、类型、健康、容量和能力目录。
- [x] P1.2 Computer、VPS、coding_server 和 Server Model Provider 已同步到 Resource Catalog。
- [~] P1.3 已新增对话 Resource API 并返回 catalog；管理端 list/detail/enable/priority API 仍需补充。
- [x] P1.4 资源目录保留 priority，当前本机资源优先策略已写入执行栏和资源组装逻辑。
- [~] P1.5 对话 API 已同步 Resource Catalog，但 Coding 兼容接口仍保留旧 project projection。
- [~] P1.6 migration/schema 和资源组装已通过 typecheck/build；独立 Resource Catalog 集成测试仍需补充。

验收：Server/local/VPS 在一个 API 中出现；当前本机默认排第一；旧 Computer API 仍能工作。

## Phase 2 — Task / Execution Segment

- [ ] P2.1 新增 `tasks` 表，保存 source、Bot、delivery target、Project Context、Task Context、status、result。
- [ ] P2.2 新增 `task_segments` 表，保存 Bot、Task、resource requirement、selected resource、Engine、Model、status、lease、retry 和 result。
- [ ] P2.3 新增 Resource Claim/heartbeat/release/retry API。
- [ ] P2.4 把 `messages.execution_plan` 转换为 Task profiles，而不是长期作为唯一执行模型。
- [ ] P2.5 Task 完成后按 Delivery Target 回复原始人、群或 connector。
- [ ] P2.6 添加并发限制：per Bot、per Task、per Resource、per Segment。
- [ ] P2.7 添加 Task/Segment 状态和结果查询 API。

验收：一条消息可以创建多个 Bot Task；每个 Task 可以有多个 Segment；Segment 可重试和 fallback；结果可回到原目标。

## Phase 3 — Server Runtime Claim

- [ ] P3.1 Server runtime 注册为 Server Resource worker。
- [ ] P3.2 Server runtime Claim Server-compatible Segment。
- [ ] P3.3 Server runtime 使用 Segment 的 Engine/Model，而不是只使用 Participant model。
- [ ] P3.4 Server runtime 返回 progress、result、usage、error 和 fallback receipt。
- [ ] P3.5 添加 Server worker 的 Claim/lease/retry 集成测试。

验收：选择 Server Resource 会真实使用 Server 模型和工具执行任务。

## Phase 4 — Local/VPS Daemon Claim

- [ ] P4.1 daemon 从“读取绑定 Agent”迁移为“注册 Resource 能力并 Claim Segment”。
- [ ] P4.2 daemon 根据 Segment 选择 Engine adapter。
- [ ] P4.3 daemon 根据 Segment model 使用真实 CLI Model。
- [ ] P4.4 daemon 报告 Segment progress/result，不再要求 Agent 的 `computer_id` 匹配。
- [ ] P4.5 daemon 支持多个 Bot、多个 Task 并发。
- [ ] P4.6 本机离线时 Segment 进入 queued/retry，不丢失 Bot 或 Delivery Target。
- [ ] P4.7 添加 local daemon Claim、并发、断线恢复和模型覆盖测试。

验收：一个本机 Resource 可以同时执行多个 Bot 的 Segment；同一个 Bot 可以同时处理多个 Task。

## Phase 5 — 移除 Bot Computer Binding

- [ ] P5.1 Agent create 不再要求或写入 `participants.computer_id`。
- [ ] P5.2 Agent Editor 移除 Runs on / Computer assignment。
- [ ] P5.3 Agent Profile 移除“运行在某 Computer”的身份语义，改为显示当前可用 Resource。
- [ ] P5.4 移除新逻辑对 `/agents/:id/computer` 的调用。
- [ ] P5.5 scheduler 不再通过 Agent Computer placement 决定能否执行。
- [ ] P5.6 JWT/runtime authorization 改为 Segment lease authorization。
- [ ] P5.7 旧 `computer_id` 只用于兼容历史任务，完成迁移后不再作为新任务路由字段。
- [ ] P5.8 更新所有旧 placement 测试。

验收：新 Bot 没有 Computer assignment；Computer 断开不影响 Bot 配置和记忆；任务仍可由其他 Resource 执行。

## Phase 6 — Bot Capability Model

- [~] P6.1 增加 Server-owned Bot Home、Soul、Identity、Memory 统一存储。
- [~] P6.2 Bot-owned MCP servers 已落库（`participants.mcp_servers`），凭据加密、API 掩码、Agent 上下文摘要和 Editor/Profile UI 已完成；workspace/inherited MCP 授权仍需接入。
- [~] P6.3 Bot-owned 能力标签 `participants.skills` 已落库并由 Agent Editor/Profile 展示；与工作区技能文件分离，workspace/inherited skill 来源仍需统一。
- [~] P6.4 MCP 密钥加密封存、API 掩码、keep 保留语义已实现；工具健康状态和凭据修复流程仍需接入。
- [x] P6.5 `who_can_ask`（everyone/admins/owner）已落库、展示，并在 scheduler 唤醒、消息 Task 创建和 Coding 选择 Bot 三处执行鉴权。
- [~] P6.6 增加 Bot concurrency policy、quiet policy 和 task inbox：`max_concurrent_segments` 已落库并被本机/Server Claim 采纳，`GET /agents/:id/tasks` task inbox 已上线，`quiet_policy`（normal/quiet/paused）已落库并由 scheduler 唤醒路径执行。
- [~] P6.7 Bot Settings 已具备身份/模型偏好/工具/能力标签/Who can ask；MCP、Connectors、Notifications 分组仍需接入。

验收：Bot 的配置、记忆、Tools 和 Skills 完全由 Server 保存，跨 Resource 复用。

## Phase 7 — Project Context

- [ ] P7.1 明确 Project Configuration 数据模型。
- [ ] P7.2 保存 project rules、repository metadata、project Skills、project memory 和 default Task Context。
- [ ] P7.3 Task 进入项目时加载 Project Context。
- [ ] P7.4 禁止 Project Context 写入 Bot global identity/memory。
- [ ] P7.5 添加跨项目 Bot 回归测试。

验收：同一个 Bot 进入不同项目时获得不同 Project Context，但 Bot identity 不变化。

## Phase 8 — Conversation and Group Planner

- [ ] P8.1 对话执行栏读取 Resource Catalog 和 Bot defaults。
- [ ] P8.2 单聊支持当前 Bot 的 Task override。
- [ ] P8.3 群聊支持选择/取消 Bot。
- [ ] P8.4 群聊为每个 Bot 单独选择 Resource/Engine/Model。
- [ ] P8.5 mention picker 显示 Bot effective Engine/Model。
- [ ] P8.6 支持 remember-for-conversation，但不修改 Bot global config。
- [ ] P8.7 消息发送前展示 Task preview。
- [ ] P8.8 结果显示实际 Bot/Resource/Engine/Model/fallback receipt。

验收：群消息可同时创建多个不同 Bot profile 的 Task，结果正确回到同一群。

## Phase 9 — Coding Convergence

- [ ] P9.1 Coding launch 创建普通 Task + coding Segment。
- [ ] P9.2 Coding 使用 Resource Catalog，不再直接拼接 Computer/T3 project。
- [ ] P9.3 旧 `coding_sessions` 映射到 Task/Segment，保持历史查询和控制兼容。
- [ ] P9.4 Coding 选择的 Resource/Engine/Model 真实影响执行。
- [ ] P9.5 Coding project/repository 作为 Project Context 或 Task Context，不作为 Bot binding。
- [ ] P9.6 添加 Coding Segment 完整集成测试。

验收：普通任务和 Coding 任务使用同一套 Resource/Task/Segment 语义。

## Phase 10 — Full Verification

- [ ] P10.1 全量 Server tests。
- [ ] P10.2 全量 frontend tests/build。
- [ ] P10.3 DB migration/readback verification。
- [ ] P10.4 Chrome 对话、单聊、群聊、@ mention、Engine/Model、Resource selector 验收。
- [ ] P10.5 macOS Electron 对照验收。
- [ ] P10.6 重启 Server、重启 Computer、重启 Electron 后验证持久化。
- [ ] P10.7 验证失败、fallback、offline、retry、并发和结果回传。

## 当前执行批次

P0/P1 已完成。P2/P3 的 Server 与 local Computer Claim 已接入：

- 带 execution plan 的消息创建 Task/Segment；
- Server worker 领取 `server:managed` Segment 并调用 Server Agent turn；
- local daemon 通过 `/api/execution/claim` 领取本机 Segment，使用 lease runtime token 启动 Segment Bot 并回写结果；
- runtime authorization 已支持 Segment lease 替代永久 Bot-Computer placement。

P5 前端迁移已开始：Bot Editor 已移除 Computer assignment 控件，Engine 变成 Bot 偏好，实际 Resource 在对话 Task execution bar 与 Resource Catalog 选择；旧的 `participants.computer_id` 仅保留兼容读取和历史任务。

仍待完成：Segment 的 Engine/Model 覆盖实际 CLI adapter/model、完整 result delivery/fallback、旧 Bot 路径收尾、Project Context 页面和 Coding 向 Task/Segment 收敛。
