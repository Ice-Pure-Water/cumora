# Cumora Compact Context Package
> Auto-generated compact context. 更新于 2026-12-22T01:14:15.511Z
> 分支 feat/password-auth · 上游 v0.21.0 已合并 · schema v34

## 领域术语（精简）
# Cumora Bot Context
Cumora Bot is a durable digital participant owned by the Cumora Server. It has an identity, role, instructions, memory, skills, tools, permissions and delivery connections, and can participate in many conversations and tasks over time.
## Bot identity and execution
**Bot**:
A long-lived participant with its own identity, behavior instructions, memory, skills, tools and access policy.
_Avoid_: Coding Bot, project Bot, computer-bound Bot
**Execution Resource**:
一个预先配置并登记到 Cumora Server 的执行能力单元，例如本机 Resource、VPS Resource 或 Server Resource。它拥有自己的 Engine、Model、工具、文件和容量声明，可以被多个 Bot 和 Task 使用。
_Avoid_: Bot host, Bot computer
**Resource Catalog**:
Server 保存的可用 Execution Resource 目录，包含资源身份、类型、能力、默认 Model、权限、健康状态和容量。资源先配置后使用，任务不会临时创建资源。
_Avoid_: Cloud/local mode
**Execution Pool**:
Resource Catalog 中当前允许参与调度的资源集合。用户的本机 Resource 默认排在第一位，Server Resource 与其他 local/VPS Resource 作为同级候选。
**Bot Configuration**:
The server-owned definition of a Bot's identity, behavior, model preferences, capabilities, permissions and delivery connections.
_Avoid_: Computer assignment, project configuration
**Task**:
A durable unit of work created from a conversation, mention, automation, connector event or user action. A Task has one source context, one or more execution segments and one delivery target.
_Avoid_: Coding session when the work is broader than coding
**Execution Segment**:
One independently runnable part of a Task. A Task may have multiple segments running at the same time or in sequence, and each segment chooses an Execution Resource at runtime.
_Avoid_: Agent session as the primary domain object
## Bot behavior
**Soul**:
The Bot's durable self-definition. It explains what the Bot is for, how it thinks and communicates, what it values and what it must never do.
_Avoid_: Project prompt
**Capability Bundle**:
The Bot's usable combination of tools, MCP servers, skills, memory scopes, model preferences and permissions.
_Avoid_: Engine assignment
**Skill**:
A reusable instruction and procedure package that gives a Bot or Project a specialized capability.
_Avoid_: Project-only behavior
**Bot Memory**:
Server-owned durable knowledge belonging to a Bot. It includes global facts, topics, conversation learnings and Bot-wide preferences that should travel across projects.
_Avoid_: Computer memory, project memory as the Bot's identity
**Project Context**:
项目自身的持久化工作规则、技术约束、目录信息、项目 Skill 和项目记忆。它可以被多个 Bot 和 Task 使用，但不改变 Bot 的身份。
_Avoid_: Bot project binding
**Task Context**:
一次具体任务携带的临时要求、输入材料、目标和约束。Task Context 的优先级高于通用 Project Context，但只对当前 Task 有效。
_Avoid_: Bot instruction
## Participation and delivery
**Mention**:
An explicit request for a Bot to participate in a conversation or work item. A direct mention has the highest routing priority.
_Avoid_: Assignment to a Computer
**Participation Decision**:
The Server's decision about whether a Bot should act, based on mentions, direct messages, role fit, permissions, current workload and coordination state.
_Avoid_: Computer selection
**Delivery Target**:
The person, group, card, email thread or connector destination that receives a Task result. It is captured when the Task is created and remains independent of the Execution Resource.
_Avoid_: Session owner
**Conversation Context**:
The server-persisted messages, attachments, participants, quoted items and relevant memory used to create or continue a Task.
_Avoid_: Local workspace
**Requester**:
The user and client channel that initiated a specific Task. One Bot can serve many Requesters in parallel, and each Task keeps its own Requester and Delivery Target.
## Boundaries
- A Bot is never bound to a Computer, Server, project or single conversation.
- An Execution Resource never owns a Bot's identity, memory or configuration.
- A Project owns its own persistent rules, technical constraints, directory metadata, Skills and project memory.
- A Task can add temporary requirements through Task Context.
- A Bot can participate in many projects without inheriting one project's rules globally.
- A Task selects resources at runtime. Different segments of the same Task may use different resources.
- The Server owns durable Bot configuration, conversations, tasks, memories, capability metadata and result delivery.
- A local/VPS Computer supplies execution capacity and local-only tools, credentials and files when selected for a segment.
- A Server Resource supplies server-side models, tools and managed execution when selected for a segment.
- 

## 架构要点
# Cumora Bot Architecture

## Decision summary

Cumora Bot is a server-owned, long-lived participant. The Server persists the Bot's identity, Soul, instructions, memory, Skills, MCP configuration, permissions, connector links, task history and conversation history. Execution is a separate concern.

A Bot uses resources from a preconfigured Resource Catalog. The catalog is owned by the Server and is available before a Task starts.

- **Server Resource** uses the Server's managed runtime, configured model provider and server-side tools.
- **Local Resource** is the user's own paired Computer and its detected Engine, Model catalog, local files, local credentials and local tools.
- **VPS Resource** is another paired Computer that the user or workspace makes available.

Server Resource and Local/VPS Resource are peer choices. The user's own Local Resource is the default when it is online and satisfies the Task requirements. A Server Resource can be selected explicitly or used by policy when the local resource is unavailable or lacks a required capability.

A Bot does not select or retain one resource. Every Task Segment chooses a resource from the preconfigured catalog at runtime. The Bot's configuration influences eligible capabilities, while the resource catalog determines where those capabilities can execute.

This is the boundary that combines Cumora's server persistence and conversation model with Orca-style Bot configuration and long-lived Bot home capabilities.

## 1. Domain model

### Bot

A Bot is a durable participant with these server-owned parts.

- Identity
  - name
  - role
  - short description
  - communication style
  - Soul / basic instructions
- Brain preferences
  - preferred Engine family
  - preferred Model or model profile
  - fast model preference
  - reasoning and response options
- Capabilities
  - Bot-owned MCP servers
  - workspace MCP grants
  - Skills
  - browser, files, messaging and other Cumora tools
- Memory
  - global facts
  - topic notes
  - conversation learnings
  - memory retrieved by the Server for the current Task
- Access policy
  - who can ask
  - tool scopes
  - execution permissions
  - connector permissions
- Participation
  - conversations where it is a member
  - @ mention delivery
  - automations and schedules
  - external connector entry points
- Operations
  - maximum concurrent Tasks
  - per-Task segment limits
  - notification policy
  - quiet / idle behavior

The Bot record contains no execution resource identity.

### Resource Catalog

Execution Resources are configured before they can run Tasks. The Server stores one catalog entry per resource.

Each entry contains:

- resource ID and display name
- resource type, such as Server, Local or VPS
- available Engines and Models
- MCP tools and local-only capabilities
- file and repository access declarations
- permission and trust policy
- online health and capacity
- default priority

The user's own Local Resource has the highest default priority. Server Resource and other Local/VPS Resources remain visible as peer choices. Resource configuration is separate from Bot configuration, so adding or removing a resource does not rewrite any Bot.

### Task

A Task is created from a user-visible request. The request can originate from:

- a direct message
- an @ mention
- a group conversation
- a quoted message
- a board card or document event
- an automation
- an external connector
- a Coding action

A Task stores:

- source conversation or connector event
- source message IDs and attachments
- Bot ID
- requester: the user and client channel that initiated the Task
- delivery target
- requested capability
- project context, if any
- status and lifecycle timestamps
- result and error
- child Execution Segments

### Shared Bot across users and clients

A Bot is one durable workspace participant, not a per-user or per-client session. Multiple users and clients can start Tasks with the same Bot at the same time.

- Each Task records its own `requester_user_id` and `requester_client_id`.
- Each Task keeps its own source conversation, Delivery Target and result.
- A Bot processes those Tasks concurrently up to its Segment limits.
- Results are delivered only to the Requester and Delivery Target captured at Task creation; the Bot does not assume the latest requester owns the Bot.
- A user's private conversation context is never injected into another user's Task. Only the Bot's own durable identity, memory and capabilities are shared.

### Execution Segment

A Segment is the unit claimed by a runtime. A Task can have multiple segments.

Examples:

- Server model analyzes a request while a local Computer runs tests.
- A Bot delegates documentation research to the Server and repository changes to a local Computer.
- A single coding request runs linting locally and asks a Server model to summarize the result.
- Multiple independent files or subtasks run concurrently on different resources.

A Segment stores the selected resource only for its own lifetime. When it completes, the result is returned to the Task and the resource is released.

## 2. Resource selection

### Selection inputs

The Resource Resolver evaluates:

1. Explicit resource choice for this Task
2. Required capability
3. Bot's preferred Engine and Model
4. User's own Local Resource availability
5. Tool and credential requirements
6. File and repository locality
7. Resource health and current capacity
8. Permission and trust policy
9. Cost or latency preference
10. Fallback policy

### Resource selection policy

The default policy is:

- Resources are configured in the Resource Catalog before Task execution.
- Server Resource and Local/VPS Resource are peer choices in one pool.
- The user's own online Local Resource is the default when it satisfies the Task requirements.
- The user may choose a Server Resource or another Local/VPS Resource for a specific Task.
- If no explicit resource is chosen, the Resolver tries the user's own Local Resource first, then compatible resources according to priority and availability.
- Prefer local execution when the Task requires local files, local credentials or a local-only MCP tool.
- Prefer Server execution when the user selects it or when the local resource cannot satisfy the required capability.
- If the preferred resource is unavailable, queue or select a compatible fallback according to the Task's permission policy.
- A fallback must be visible in Task history.
- A resource choice never changes Bot configuration.

### Engine and Model

Engine and Model are separate fields.

- Engine identifies the executable or runtime family.
- Model identifies the model inside that Engine or provider namespace.
- A Bot can have preferences for both, but preferences do not bind it to one resource.
- A Task may override either preference.
- The selected resource must advertise the requested Engine and Model before a Segment starts.
- A resource can expose the same Engine name as another resource. Resource ID remains the stable identity.

## 3. Resource configuration and task choice

### Resource administration

Resources are configured before Bot Tasks use them.

- **My Local Resource** is created from the paired local Computer and is the default resource for the current user.
- **VPS Resources** are paired and named by the user or workspace administrator.
- **Server Resources** are configured by the Server administrator with model providers, MCP tools, permissions and capacity.
- Each resource runs its own discovery and reports Engine/Model inventory to the Server.
- A resource can be paused, disabled or removed without deleting Bots, Projects or conversations.

The Resource administration surface is where users inspect pairing, health, Engine inventory, Model inventory, tools, credentials and capacity. Bot settings reference resource capabilities and preferences, but do not contain a Computer assignment.

### Task resource choice

The task composer or task detail can show the peer resources that satisfy the current requirement.

- `默认本机` uses the user's own Local Resource.
- `Server` uses a configured Server Resource.
- A named VPS or another Local Resource is selectable when available to the user.
- The choice applies to the current Task or Segment.
- Saving a choice does not move or rewrite the Bot.
- If the user does not choose, the Resolver uses the user's own Local Resource first, then the configured fallback policy.

This keeps the common path simple while preserving explicit Server execution when the user wants it.

## 4. Bot participation

### Explicit participation

An exact @ mention creates a high-priority Task for the mentioned Bot, subject to permission checks. A direct conversation with a Bot also creates a Task when a new user message arrives.

### Automatic participation

When a group message does not explicitly mention a Bot, the Server may create a Task only when:

- the Bot is a member of the conversation
- the Bot is permitted to act there
- the message fits the Bot's role and capabilities
- no other Bot has already claimed the concrete work
- the Bot's concurrency budget allows another Task

The Server should keep automatic participation conservative. One Bot should produce one concrete result unless the user explicitly asks for multiple opinions.

### Completion routing

Every Task captures its Delivery Target at creation. Completion sends the result to that target even when the execution resource changes or the Bot starts other Tasks.

- direct message goes back to the same direct conversation
- group request replies in the same group
- quoted request replies with the quote relationship
- card request posts a comment or update to the card
- connector request replies through the connector that originated it
- a multi-segment Task merges segment results before delivery when the user asked for one outcome

## 5. Conversation execution controls

Engine, Model and Resource need to be visible where a user starts work. Bot settings hold defaults, while the conversation controls hold the current Task choice.

### Conversation execution bar

The conversation header has an execution bar beside the room title or directly above the Composer. Its compact summary reads like:

```text
我的本机 · Codex · gpt-6.3-astra
```

Clicking it opens the current execution choices:

- Resource
  - 我的本机
  - Server
  - named VPS or other Local Resource
- Engine
- Model
- reset to Bot default

The bar stays visible in direct conversations and group conversations. It shows the effective default for the next Task, so the user can see the execution choice before typing.

### Direct conversation

A direct conversation with a Bot uses that Bot as the implicit Task target. The execution bar lets the user override the Resource, Engine and Model for the next Task. The override is stored with the Task and can optionally be remembered as a preference for this conversation.

Bot-wide defaults remain in Bot Settings. A conversation override do

## 任务清单（状态）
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


## 审计摘要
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

目标应该是 Codin

## Schema 迁移（manifest 尾部）
um)) throw new Error(`invalid migration checksum: ${migration.name}`)
  }
  if (MAX_SUPPORTED_SCHEMA_VERSION !== SCHEMA_MIGRATIONS.at(-1)?.version) {
    throw new Error('maximum supported schema version must match the manifest tip')
  }
  if (MIN_SUPPORTED_SCHEMA_VERSION < 1 || MIN_SUPPORTED_SCHEMA_VERSION > MAX_SUPPORTED_SCHEMA_VERSION) {
    throw new Error('invalid supported schema version range')
  }
}

assertManifestShape()

export class MigrationHistoryError extends Error {
  readonly code: 'schema_uninitialized' | 'schema_behind' | 'schema_ahead' | 'migration_history_invalid'

  constructor(
    code: MigrationHistoryError['code'],
    message: string,
  ) {
    super(message)
    this.name = 'MigrationHistoryError'
    this.code = code
  }
}

export interface MigrationHistoryState {
  currentVersion: number
  pending: readonly MigrationMetadata[]
}

/**
 * Validate that the persisted ledger is an exact, contiguous prefix of this
 * build's immutable manifest. Migrators may accept a pending suffix; normal
 * application startup requires the supported range to already be present.
 */
export function validateMigrationHistory(
  appliedRows: readonly AppliedMigration[],
  opts: { allowPending?: boolean } = {},
): MigrationHistoryState {
  const applied = [...appliedRows].sort((a, b) => a.version - b.version)

  if ((applied.at(-1)?.version ?? 0) > MAX_SUPPORTED_SCHEMA_VERSION) {
    throw new MigrationHistoryError(
      'schema_ahead',
      `database schema version ${applied.at(-1)?.version} is newer than this application supports (${MAX_SUPPORTED_SCHEMA_VERSION})`,
    )
  }

  if (applied.length > SCHEMA_MIGRATIONS.length) {
    throw new MigrationHistoryError(
      'schema_ahead',
      `database schema version ${applied.at(-1)?.version ?? 'unknown'} is newer than this application supports (${MAX_SUPPORTED_SCHEMA_VERSION})`,
    )
  }

  for (let i = 0; i < applied.length; i++) {
    const actual = applied[i]
    const expected = SCHEMA_MIGRATIONS[i]
    if (!expected || actual.version !== expected.version) {
      throw new MigrationHistoryError(
        'migration_history_invalid',
        `migration history is not a contiguous prefix at position ${i + 1}`,
      )
    }
    if (actual.name !== expected.name || actual.checksum !== expected.checksum) {
      throw new MigrationHistoryError(
        'migration_history_invalid',
        `migration ${actual.version} does not match immutable manifest metadata`,
      )
    }
  }

  const currentVersion = applied.at(-1)?.version ?? 0
  const pending = SCHEMA_MIGRATIONS.slice(applied.length)
  if (opts.allowPending) return { currentVersion, pending }

  if (currentVersion === 0) {
    throw new MigrationHistoryError(
      'schema_uninitialized',
      'database schema is uninitialized; run `npm run migrate` before starting the server',
    )
  }
  if (currentVersion < MIN_SUPPORTED_SCHEMA_VERSION) {
    throw new MigrationHistoryError(
      'schema_behind',
      `database schema version ${currentVersion} is behind the supported range ${MIN_SUPPORTED_SCHEMA_VERSION}-${MAX_SUPPORTED_SCHEMA_VERSION}; run ` +
        '`npm run migrate` before starting the server',
    )
  }
  if (currentVersion > MAX_SUPPORTED_SCHEMA_VERSION) {
    throw new MigrationHistoryError(
      'schema_ahead',
      `database schema version ${currentVersion} is newer than the supported range ${MIN_SUPPORTED_SCHEMA_VERSION}-${MAX_SUPPORTED_SCHEMA_VERSION}`,
    )
  }

  return { currentVersion, pending }
}


## 关键路由片段
panyId],
    )
    return res.json({ engines: resources.engines, agents, resources: resourceCatalog })
  })

  api.post('/execution/claim', async (req: AuthRequest, res: Response) => {
    const { companyId, computerId } = await auth.requireDevice(req)
    const rawEngines = Array.isArray(req.body?.engines) ? req.body.engines.filter((value: unknown): value i
---
claimed[0]
    if (!segment) return res.status(204).end()
    return res.json({ ...segment, leaseId })
  })

  api.post('/execution/segments/:id/runtime-token', async (req: AuthRequest, res: Response) => {
    const { companyId, computerId } = await auth.requireDevice(req)
    const leaseId = typeof req.body?.leaseId === 'string' ? req.body.leaseId : ''
    
---
quireCompany(req)
    res.json({ sessions: await listCoding(companyId, userId, String(req.params.id)) })
  })
  api.get('/conversations/:id/tasks', async (req: AuthRequest, res: Response) => {
    const { companyId, userId } = await auth.requireCompany(req)
    const { rows } = await pool.query(
      `SELECT t.id, t.company_id AS "companyId", t.conversation
---
pError(404, 'no active Agent is available to this requester in this conversation')
    return allowed.id
  }

  api.get('/conversations/:id/execution-resources', async (req: AuthRequest, res: Response) => {
    const { companyId, userId } = await auth.requireCompanyRole(req)
    const room = String(req.params.id)
    const agentId = await agentForRoom(compan

## 最近提交
75aeef1 merge upstream v0.21.0 and record context snapshot
b68c47a Merge remote-tracking branch 'upstream/main' into feat/password-auth
65fd739 enforce who can ask on task creation and show mcp credential status
436fe79 release: v0.21.0 (#420)
a0db4f7 add bot-owned mcp servers with sealed credentials
dc7c5c7 add bot quiet policy to wake routing and settings
a0504b2 add bot concurrency policy and task inbox
3149b88 apply who can ask to coding and inject bot capability tags
fc91093 enforce who can ask policy on Bot wake routing
7f279e2 persist bot capability tags and who can ask policy
1e4bda3 persist bot engine preference without computer binding
93c237d link coding sessions to tasks and segments
31c4ad4 add resource fallback resolver and task requester model
65d9192 add task queries, lease reclamation and execution plan tests
7b9ada5 apply segment model override and task project context
edbe191 add project context persistence and injection
9869786 record local claim and editor migration progress
59078cb migrate bot editor away from computer assignment

