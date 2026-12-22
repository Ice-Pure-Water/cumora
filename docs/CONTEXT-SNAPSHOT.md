# Cumora 开发上下文快照

> 用途：在长会话被压缩后，从这里恢复项目当前状态、决策、已完成/未完成事项与验证证据。
>
> 更新日期：2026-12-21 · 分支 `feat/password-auth` · 基线 merge 提交 `b68c47a`（合并 upstream v0.21.0）
>
> 上游：`https://github.com/yetone/cumora.git`（`upstream/main` = `436fe79` / tag `v0.21.0`）

## 项目目标

让 Cumora 脱离“只能使用 Cumora Cloud 沙箱”的绑定模型，改为：

- **Bot** 是 Server 长期持久化的独立主体：身份、角色、Soul、记忆、能力标签、MCP 工具、Who can ask、并发/唤醒策略全部由 Server 保存；
- **Execution Resource** 是预配置的资源目录（Server / local / VPS），与 Bot 解耦，Bot 不绑定 Computer、项目或单一会话；
- **Task / Segment** 是统一任务模型：一条消息可创建多个 Bot Task，每个 Task 有多个可并发、可回退的 Segment；结果按 Delivery Target 回到发起用户/会话/客户端；
- **Coding** 收敛到同一 Task/Segment 模型，并保留旧 `coding_sessions` 兼容路径；
- 本机资源优先，Server / local / VPS 为同级选择。

## 当前仓库结构

- `shared/`：跨端类型（`task-execution.ts`、`coding.ts` 等）；
- `server/src/`：API、agents、computer daemon、runtime、db migrations；
- `src/app/`：React 前端（chat、panel、sections/agents、admin 等）；
- `docs/`：`BOT-ARCHITECTURE.md`、`IMPLEMENTATION-AUDIT.md`、`IMPLEMENTATION-TASKS.md`、`CONTEXT.md`、`docs/adr/`、`docs/research/orca-bot-capability-model.md`；
- `CONTEXT.md`：领域术语表（Bot、Execution Resource、Resource Catalog、Task、Segment、Project Context、Task Context、Requester 等）。

## 关键领域模型

- **Bot** = `participants` 行（kind=agent），附加：
  - `skills`（能力标签）、`who_can_ask`（everyone/admins/owner）、`max_concurrent_segments`（1-16）、`quiet_policy`（normal/quiet/paused）、`mcp_servers`（加密凭据）；
  - `engine`/`model`/`fastModel`/`providerProfile` 只是偏好，不绑定 Computer；
  - legacy `computer_id`/`engine_inherit` 仅兼容历史，新写路径已移除。
- **Execution Resource** = `execution_resources` 表：kind（server/local/vps）、enabled、priority、health、capabilities（engines/models）、owner。
- **Task** = `tasks` 表：requester_user_id、requester_client_id、conversation、project、primary_bot、delivery_target、status、coding_session_id（Coding 关联）。
- **Segment** = `task_segments` 表：kind（agent/coding）、resource_id、engine、model、lease、attempt、input_context、result、error。
- **Project Context** = `projects.context_rules / context_memory / context_task`，只随当前项目 Task 注入，不改 Bot 身份。

## 数据库 Schema 版本

当前 `MAX_SUPPORTED_SCHEMA_VERSION = 34`：

| 迁移 | 内容 |
|---|---|
| 0019-0023 | coding sessions / server policy 等（上游） |
| 0024 | `coding_sessions.model` |
| 0025 | `messages.execution_plan` |
| 0026 | `execution_resources` |
| 0027 | `tasks` + `task_segments` |
| 0028 | `projects.context_*` |
| 0029 | `tasks.requester_user_id/client_id` |
| 0030 | `tasks.coding_session_id`、`task_segments.kind` |
| 0031 | `participants.skills`、`who_can_ask` |
| 0032 | `participants.max_concurrent_segments` |
| 0033 | `participants.quiet_policy` |
| 0034 | `participants.mcp_servers` |

## 已完成且验证过的功能

1. **对话执行栏**（`src/app/chat/ExecutionBar.tsx`）：Engine/Model/Resource 选择，单聊与群聊按 Bot 独立 profile；修复 React 无限更新（内容比较后回传）。
2. **消息级执行计划**：`TaskExecutionPlan` 随消息持久化并进入 WS/history/inbox/prompt。
3. **Resource Catalog + fallback**（`server/src/execution-resource-fallback.ts`）：Resource 离线/禁用/能力不符时自动改派，fallback 链写入 `input_context.fallbacks`。
4. **Server Segment worker**（`server/src/tasks.ts`）：领 `server:managed` Segment、用 `modelOverride` 跑 Agent、回写 Task/Segment；lease 回收 + 每 Bot 并发上限。
5. **local/VPS daemon Claim**：`POST /api/execution/claim|heartbeat|result|runtime-token`，daemon 按 Segment Engine/Model 起 Runner。
6. **Who can ask 全链路**：scheduler 唤醒、消息→Task 创建、Coding 选 Bot 三处都鉴权。
7. **Bot Capability 界面**：Editor 可配 能力标签 / 谁可以 @ / 最大并发 / 唤醒策略 / MCP 工具（HTTP/stdio、密钥加密、keep 语义）；Profile 展示。
8. **Coding 收敛**：Coding launch 同一事务创建 `coding_sessions` + `tasks` + `kind='coding'` Segment；`finishWork` 回写 Task/Segment。
9. **上游 v0.21.0 融合**：`Merge remote-tracking branch 'upstream/main'`（b68c47a），包括 DetailsTab 替换 EditDialog、1:1 齿轮指向 person settings、版本号 0.21.0。

## 尚未完成（IMPLEMENTATION-TASKS.md 剩余）

- MCP 工具运行健康检查与凭据修复流程；
- workspace / inherited MCP 授权；
- Connectors / Notifications 设置分组；
- 旧 `participants.computer_id` 新写路径最终收口（当前仅兼容读取）；
- Coding 执行回执与 Task/Segment 状态同步边界细节；
- 完整浏览器/桌面验收（Chrome 已做过部分，本轮 merge 后需复跑）。

## 验证证据（最近一次）

- `npm run server:typecheck`：通过
- `npm run build`：通过
- 完整 Server 测试：1716 项，1709 通过 / 7 跳过
- 前端 + workers：490/490 通过
- 相关定向测试（agents-section、room-panel-tabs、router、schema-migrations、bot-mcp-servers）：通过
- DB migration：schema v34 已应用
- Electron 桌面端：`/Applications/Cumora.app`（v0.21.0 已由 merge 更新 package.json；最后一次实际打包在 merge 前，需重新 `npm run electron:build:mac`）
- Ego 网页验收：Agent Editor 显示新能力字段；对话执行栏可切换

## 常用命令

```bash
npm run migrate
npm run server:typecheck
npm run build
npm run test                      # 全量（server + frontend + workers）
npm run electron:build:mac
node --import tsx --test <file>   # 定向测试
```

## 注意

- 若继续开发，先执行 `git fetch upstream` 并检查是否再有上游推进；
- 重新打包桌面前先 `npm run electron:build:mac` 并安装到 `/Applications/Cumora.app`；
- 任何数据库结构改动必须追加 manifest + migrate.ts + migration 文件，并跑 schema-migrations 测试。
