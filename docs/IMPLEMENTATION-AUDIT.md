# Cumora Bot/Resource 架构实现审计

审计基线：`51155a9`（包含对话执行栏的无限更新修复）

目标架构来源：

- [BOT-ARCHITECTURE.md](./BOT-ARCHITECTURE.md)
- [CONTEXT.md](../CONTEXT.md)
- [0001-separate-bot-identity-from-project-context.md](./adr/0001-separate-bot-identity-from-project-context.md)
- Orca 参考仓库：`stablyai/orca@82309c225bc7ca46782c3883c07abf3bc47562ba`

## 总结

当前实现已经完成了任务执行计划的第一段：对话 UI 可以选择 Engine/Model，消息保存 `execution_plan`，消息历史、WebSocket 和 Agent inbox 可以读取该计划。

资源实际执行仍沿用旧模型：Bot/Agent 通过 `participants.computer_id` 绑定 Computer，daemon 通过 `/api/computers/me/agents` 读取绑定 Agent，Server runtime 通过同一份 placement 决定执行位置。因此当前系统仍未完成“Bot 独立、Resource 预配置、Task Segment 动态 Claim”的目标。

## 已实现

- Server 持久化 Bot、对话、消息、记忆和配置。
- 本机 Computer Engine/Model discovery。
- Server Model Directory。
- Coding Engine/Model 选择器。
- 对话执行栏。
- 群组中按 Bot 维护 execution profiles 的 UI 初版。
- `TaskExecutionPlan` shared type。
- `messages.execution_plan` 持久化。
- `message.new` 和历史读取携带 execution plan。
- Scheduler wake/steer 携带 execution plan。
- Agent inbox 和 turn prompt 能看到当前 Bot 的执行偏好。
- Coding 任务使用当前会话上下文，不再要求任务说明输入。
- Orca 参考和 Bot/Project/Task/Resource 领域文档。
- React 无限更新错误的第一版修复：ExecutionBar 只有内容变化才回传计划。

## 未实现或只实现了表面

### 1. Resource Catalog

当前没有统一的 `resources` 领域模型和表。

现状：

- Server 模型在 `app_settings` / Model Directory 中；
- 本机和 VPS 在 `computers` 中；
- Coding Server 在 `coding_servers` 中；
- 三者没有统一 Resource ID、能力、健康、容量、优先级和权限模型；
- “我的本机默认优先”没有统一的 Server 端调度规则；
- Server Resource 不能和 Local/VPS Resource 通过同一套协议执行任务。

### 2. Bot 仍绑定 Computer

旧绑定仍广泛存在：

- `participants.computer_id`
- `participants.engine`
- `participants.engine_inherit`
- `POST /agents/:id/computer`
- Agent Editor 的 Runs on / Computer 设置
- daemon 的 `/api/computers/me/agents`
- `resolveAgentHost`
- runtime JWT 中的 `computerId`
- idle/scheduler 的 Computer placement 判定
- Coding 对 Agent Computer 的兼容查询

当前文档已经要求 Bot 不绑定 Computer，但代码和 UI 尚未迁移。

### 3. Task 和 Execution Segment 不存在

当前 `TaskExecutionPlan` 只是消息上的 JSON metadata。

缺少：

- `tasks` 表；
- `task_segments` 表；
- Segment lease、heartbeat、retry、capacity claim；
- Task delivery target；
- Task result 合并；
- Resource fallback 记录；
- Bot 并发 Task/Segment 限制；
- Server/local worker 共用的 Claim 协议。

### 4. 执行计划还没有真正改变执行资源

当前执行计划会进入 Agent prompt，但：

- Server runtime 仍按照 Agent placement 运行；
- local daemon 仍只领取绑定到自己的 Agent；
- `model` 没有覆盖当前本地 CLI 的实际模型；
- `resourceId` 没有参与 Claim；
- `engine` 没有参与 runtime adapter 选择；
- Server/local fallback 没有实现；
- 任务执行结果没有记录实际 Resource/Engine/Model。

### 5. 群组任务编排不完整

当前 ExecutionBar 会为会话 Bot 初始化 profile，但：

- 不能从群组中选择/取消选择 Bot；
- 不能设置每个 Bot 的 remember-for-conversation；
- 不能区分 Bot 默认值、对话默认值和单次 Task override；
- mention picker 没有显示 Bot 的有效 Engine/Model；
- 一条消息无法根据多个 Bot profile 创建多个独立 Task；
- 没有 Task planner 和执行预览。

### 6. Bot 能力模型不完整

当前有 `role`、`systemPrompt`、`bio`、`tools`、model 和 memory，但缺少 Orca 风格的独立能力层：

- Bot Home/Soul/Identity 的统一 Server 存储；
- Bot-owned MCP 配置；
- inherited/workspace MCP grants；
- Bot Skills 与 Project Skills 分离；
- Tool health、credential status、sign-in repair；
- Who can ask 的统一权限模型；
- Connector capability；
- Bot 的 item/task inbox；
- Bot 级并发策略。

### 7. Project Context 不完整

当前有 conversation `project_id` 和 project-scoped memory 辅助逻辑，但缺少：

- 项目规则文档的标准位置；
- Project Skills 目录和加载协议；
- Project Resource requirements；
- Project default Task Context；
- Project memory 与 Bot memory 的清晰查询边界；
- 项目上下文注入到 Task/Segment 的统一入口。

### 8. Coding 仍是特殊路径

Coding 仍然有自己的：

- coding_sessions；
- coding_work；
- coding_projects；
- T3 backend；
- local daemon claim；
- computer_id 约束。

目标应该是 Coding 生成普通 Task + 一个或多个 coding Segment，复用 Resource Catalog 和 Claim 协议。旧 Coding session 需要兼容读取和迁移。

### 9. 测试和错误

- `server:typecheck` 通过。
- `npm run build` 通过。
- Coding + schema migration 选定测试 35/35 通过。
- 全量 `npm test` 运行被超时终止，尚未取得稳定的全量结果。
- `tests/agents-section.test.ts` 仍有两条旧 managed/cloud placement 断言失败，说明测试模型和新 Bot 独立模型不一致。
- ExecutionBar 之前触发 React `Maximum update depth exceeded`，已修复为内容比较后回传，但还需要添加组件回归测试和真实对话页面验收。
- 还没有 Task/Segment、Resource Resolver、Resource Claim 的回归测试。

## 需要优先修正的逻辑风险

1. 在没有 Task/Segment 之前直接删除 `computer_id` 会让现有普通对话和 daemon 失去执行路径。
2. 只在 prompt 中传递 Engine/Model，不能保证实际 CLI 使用对应 Model。
3. 只在消息上保存 execution plan，不能支持多个 Bot 的并发 Task、重试、fallback 和结果合并。
4. 继续让 daemon 读取 `/api/computers/me/agents` 会阻止 Bot 脱离 Computer 绑定。
5. Server Resource 没有和 local worker 使用同一 Claim contract，无法实现同级选择。
6. Coding 继续维护自己的资源路径会导致普通 Task 和 Coding Task 的行为不一致。

## 目标完成标准

- 新建 Bot 不写 `participants.computer_id`。
- Bot 设置没有 Computer assignment。
- Resource Catalog 预先登记 Server/local/VPS 资源。
- 当前用户本机 Resource 是默认资源。
- Server/local/VPS 是同级资源。
- Task Segment 由符合能力的 Resource Claim。
- 一个 Bot 可以有多个并发 Task。
- 一条群消息可以给不同 Bot 生成不同 execution profile。
- Engine/Model 选择真实影响 runtime adapter 和模型调用。
- Coding 复用 Task/Segment/Resource 协议。
- 任务结果回复创建任务的人、群或 connector。
- 旧 session、旧 Bot 和旧 daemon 能平滑迁移或兼容读取。
