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
- People and Bots are both participants in the communication model. Bots reply to the captured Delivery Target after their work completes.
