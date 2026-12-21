# Orca Bot 能力模型参考

> 来源仓库：`https://github.com/stablyai/orca`
>
> 读取提交：`82309c225bc7ca46782c3883c07abf3bc47562ba`
>
> 本文只记录对 Cumora Bot 设计有直接帮助的源码事实，不复制 Orca 的项目绑定设计。

## 核心模型

Orca 将 Bot 作为长期存在的独立主体。Bot 有自己的 home folder，运行在一个 Computer/Host 上；Bot 的聊天、自动化、连接器和工具都围绕 Bot 配置运行。Bot 不等同于某一个项目或某一次 coding session。

主要证据：

- `src/shared/bots/bot-record-schemas.ts`：Bot 记录包含 `agent`、`launch`、`permissionMode`、`hostId`、`folder`、`members`、连接器、`skillProjects`、`lookAround`、`tidyUp` 和 memory 相关状态。
- `src/renderer/src/components/bots/settings-view/BotSettingsRoot.tsx`：设置根页面把 Agent and model、Permissions、Computer、Active、Soul、Memory、Connectors、Who can ask、Tools、Skills、Sharing、Notifications 分成独立能力区。
- `src/renderer/src/components/bots/settings-view/BotComputerPage.tsx`：Computer 页面只描述 Bot 的运行位置、账户和 Bot folder；项目绑定不是 Computer 的替代物。

## Bot 的基础配置

### Agent 与 Model

`BotLaunchSchema` 保存 Bot 后续新聊天使用的 `model` 和其他 session options。模型和 session options 属于 Bot 的 Agent 配置，切换 Agent 会清理不适用的选项。

证据：

- `src/shared/bots/bot-launch.ts`
- `src/renderer/src/components/settings/bots/BotGeneralSettings.tsx`

Cumora 应采用：

- Bot 保存 `engine`/Agent CLI、主模型和模型选项；
- Coding、普通对话、被 @ 的任务都读取同一份 Bot 能力配置；
- Coding 入口只允许选择执行资源，不要求把 Bot 绑定到项目。

### Role/Soul/Memory

Orca 把 Bot 的长期行为拆成：

- Agent：使用哪类 Agent CLI 和模型；
- SOUL.md：Bot 是谁、做什么、如何表达、不能做什么；
- MEMORY.md：长期事实和偏好；
- topic memory files：较长的主题材料。

证据：

- `src/shared/bot-soul.ts`
- `src/shared/bot-memory-lines.ts`
- `src/renderer/src/components/settings/bots/BotSoulAndMemoryBodies.tsx`
- `src/renderer/src/components/bots/settings-view/BotSettingsSubpage.tsx`

Cumora 应采用：

- `role`、`systemPrompt` 和 `bio` 作为 Bot 基本角色配置；
- 增加/明确一份 Bot identity/instructions 配置，表达职责范围、工作方式、限制和默认行为；
- 记忆归 Bot 自己所有，项目专属知识写入 Bot 记忆或 Bot 基本配置；
- 不在 Coding 表单写项目级 Bot 配置。

## Bot 能力来源

### Tools

Orca 将工具分成三层：

1. Bot 自己配置的 MCP tools；
2. Owner Agent 继承的工具；
3. 可选的 Host MCP servers。

Bot Tools 页面会显示工具、状态、登录/密钥缺失、重新检查、编辑和删除。Bot 自己的工具可以是 HTTP server 或本地 executable，并且凭据与 Bot 的工具记录分开管理。

证据：

- `src/shared/bot-tools.ts`
- `src/renderer/src/components/settings/bots/BotToolsSection.tsx`
- `src/shared/bot-runtime-capabilities.ts`

Cumora 应采用：

- Bot 工具列表和工具状态独立于 Coding 项目；
- 工具配置包含名称、类型、endpoint/command、认证状态和启用状态；
- 资源提供者只提供执行能力，Bot 决定是否拥有/继承某个工具；
- 未登录、失效或不可用的工具应在 Bot 设置中可见并能修复。

### Skills

Orca 区分 Bot 自己的 skills 和从项目读取的 skills。项目只作为 skill 来源之一，而不是 Bot 的身份或唯一工作范围。

证据：

- `src/renderer/src/components/settings/bots/BotSkillsSection.tsx`
- `BotSchema.skillProjects`

Cumora 应采用：

- Bot 可以有独立 Skill 列表；
- 项目知识如果需要注入，应记录为 Bot 的可选 skill source 或记忆来源；
- 不把 `projectId` 作为 Bot 的必填绑定字段。

### Connectors / Who can ask

Orca 把外部入口和权限独立出来：Slack、Linear、GitHub、Discord、Telegram、Lark，以及 Who can ask。Bot 的参与方式可以是 Bot chat、群聊、连接器消息或自动化，而不是只从一个项目启动。

证据：

- `src/shared/bots/bot-record-schemas.ts`
- `src/renderer/src/components/bots/settings-view/BotSettingsRoot.tsx`
- `src/renderer/src/components/settings/bots/BotGeneralSettings.tsx`

Cumora 应采用：

- Bot 作为独立参与者出现在会话成员、@ mention、自动化目标和外部连接器入口；
- 被 @ 时优先处理当前消息上下文；
- 没有被 @ 时由会话路由/角色匹配决定是否参与；
- 访问权限单独维护，不以 project membership 代替 Bot 权限。

## 自动参与方式

Orca 的 Bot 不是一次性工具调用。Bot 有 Home Chat、items、memory upkeep、look around、connector chat 和共享能力。Bot 的状态、历史和待处理事项都是长期对象。

证据：

- `src/renderer/src/components/bots/settings-view/BotSettingsRoot.tsx`
- `src/shared/bot-quiet-result.ts`
- `src/shared/bot-runtime-capabilities.ts`

Cumora 应采用：

- 让 Bot 在普通会话中通过 @ 直接参与；
- 让 Bot 通过角色能力参与自动化和任务路由；
- 让 Bot 记忆与配置跨任务复用；
- Coding 仅作为 Bot 可以调用的一类执行能力，不成为 Bot 的身份容器。

## 对当前 Cumora 的落地顺序

1. 先修资源发现：Server 和所有 local/VPS Computer 汇总 Engine 与 Model catalog，前端不能依赖当前 Bot 的 computer 才能显示资源。
2. Coding 表单只保留 Engine 和 Model；当前会话消息作为任务上下文，项目和任务说明从入口移除。
3. Bot 取消项目绑定语义；如果数据库保留兼容字段，读取时忽略其执行含义，项目级要求转入 Bot 的 Soul/基本配置/Memory。
4. 完善 Bot 设置分组：角色与基础指令、Engine/Model、Permissions、Tools、Skills、Memory、Connectors、Who can ask、Computer。
5. 建立 Bot capability resolver：用 role、system prompt、tools、skills、memory 和当前消息匹配合适 Bot；被 @ 的 Bot 直接获得最高优先级。
6. 让 Coding、普通对话、自动化和 connector 入口都调用同一个 resolver，避免 Coding 单独维护 Bot 选择逻辑。
