# Cumora Bot / Resource / Task 实施任务

依据：[IMPLEMENTATION-AUDIT.md](./IMPLEMENTATION-AUDIT.md)

任务按依赖顺序排列。每个阶段完成后必须通过对应验证，才能进入下一阶段。

## Phase 0 — 稳定现状

- [ ] P0.1 固定 ExecutionBar 无限更新回归测试。
- [ ] P0.2 修复和更新 Agent placement 旧测试，让测试明确区分兼容字段和新 Bot 语义。
- [ ] P0.3 把全量测试拆成可运行的分组，记录超时测试和失败原因。
- [ ] P0.4 真实打开桌面端对话页面，确认无 `Maximum update depth exceeded`、无 API 400/500。

验收：前端 build、Server typecheck、ExecutionBar 回归测试和真实对话页面通过。

## Phase 1 — Resource Catalog

- [ ] P1.1 新增 Server-owned `execution_resources` 表，保存 resource id、type、name、enabled、priority、health、capacity、capabilities 和 config metadata。
- [ ] P1.2 把 Server Resource、local Computer、VPS Computer、现有 coding_servers 投影到统一 Resource Catalog。
- [ ] P1.3 新增 Resource API：list、detail、enable/disable、set default priority、health、Engine/Model inventory。
- [ ] P1.4 资源目录确定默认策略：当前用户自己的本机 Resource 优先，其次 VPS/local，Server Resource 为同级候选。
- [ ] P1.5 `GET /execution-resources` 改为读取 Resource Catalog，不再拼接 coding projects。
- [ ] P1.6 添加 Resource Catalog 单元和集成测试。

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

- [ ] P6.1 增加 Server-owned Bot Home、Soul、Identity、Memory 统一存储。
- [ ] P6.2 增加 Bot-owned MCP tools 和 workspace/inherited MCP grants。
- [ ] P6.3 增加 Bot Skills 与 Project Skills 分离。
- [ ] P6.4 增加 tool health、credential status 和 repair flow。
- [ ] P6.5 增加 Who can ask、connector access 和 task permission model。
- [ ] P6.6 增加 Bot concurrency policy、quiet policy 和 task inbox。
- [ ] P6.7 对齐 Orca 风格 Bot Settings：Agent/Model、Permissions、Soul、Memory、Tools、Skills、Connectors、Notifications。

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

本批次从 P0.1、P0.2、P1.1、P1.2、P1.3 开始，完成后再进入 Task/Segment 数据模型。旧 `participants.computer_id` 在 Resource Catalog 和 Segment Claim 完成前保留兼容，不直接删除。
