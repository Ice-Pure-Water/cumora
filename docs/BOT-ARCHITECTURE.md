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

Bot-wide defaults remain in Bot Settings. A conversation override does not change those defaults.

### Group conversation

A group uses a task planner opened from the execution bar or a `Run with` control beside the Composer. The planner lists the Bots that can participate.

Each selected Bot has its own row:

```text
Bram   Engineer       我的本机 · Codex · gpt-6.3-astra
Iris   Designer       Server · managed · group/luna-deepseek
Atlas  Researcher     我的本机 · Pi · magpie/codex/gpt-6.3-astra
```

The user can change Resource, Engine and Model independently for each Bot. The resulting Task carries one execution profile per Bot.

When the user types an @ mention, the mention picker can show the Bot's effective Engine and Model as a secondary line. Selecting the Bot keeps its current profile. The user can open the planner to change it before sending.

If no Bot or profile is manually chosen, normal mention routing and Bot defaults apply. If multiple Bots are selected, the Server creates one Task per Bot and keeps their results associated with the same source message.

### Task payload

A user-visible message can carry an optional execution plan.

```ts
type TaskExecutionPlan = {
  botId: string
  resourceId?: string
  engine?: string
  model?: string
  rememberForConversation?: boolean
}
```

The plan is a Task override. It does not update the Bot's global configuration. The Server validates every row against the Resource Catalog and Bot permissions before creating Execution Segments.

### Result visibility

The completed result shows a compact execution receipt when a non-default choice was used.

```text
Bram · 我的本机 · Codex · gpt-6.3-astra
```

Task detail expands this receipt with Resource, Engine, Model, fallback events, duration and segment results. This makes Server fallback and resource switching visible to the user.

## 6. Concurrency

A Bot is a concurrent worker identity, not a single active session.

### Limits

Use independent limits for:

- maximum active Tasks per Bot
- maximum active Segments per Bot
- maximum active Segments per Resource
- maximum active model calls per Resource
- maximum active tool calls per Task

A waiting approval or a paused Task should not occupy a model execution slot. A local Computer going offline should release its resource lease while keeping the Segment queued or retryable.

### Coordination

The Server owns the durable task queue and claims. Resource workers use leases with heartbeats.

- `queued` means waiting for an eligible Resource.
- `claimed` means a Resource has accepted the Segment.
- `running` means the runtime is actively executing.
- `waiting` means approval, user input or another dependency is required.
- `completed`, `failed`, `cancelled` and `expired` are terminal states.

A stale lease can be reclaimed without changing the Bot or losing the Delivery Target.

## 7. Bot capabilities

### Soul and basic configuration

Use a Bot home owned by the Server. The conceptual structure follows Orca.

```text
bot/<bot-id>/
  SOUL.md
  IDENTITY.md
  MEMORY.md
  memory/
  skills/
  tools/
```

`SOUL.md` defines purpose, communication style, values and prohibitions. `IDENTITY.md` defines role, responsibilities and stable operating rules. `MEMORY.md` is a compact index of durable Bot facts. Longer Bot notes live under `memory/`.

Project-specific requirements belong in Project Context or Task Context. They do not become part of the Bot's identity, global memory or capability bundle.

### MCP tools

Tool ownership is separate from execution resources.

- Bot-owned MCP definitions are persisted on the Server.
- Server Resources execute server-compatible MCP tools.
- Local/VPS Resources can expose local-only MCP tools and local credentials.
- A Bot's capability bundle states which tool families it may use.
- Tool availability is checked per Segment against the selected Resource.
- Missing tools produce a clear queued or failed state with an alternate resource suggestion.

### Skills

Skills are reusable capability packages.

- Bot-owned Skills are available to every Task for that Bot.
- Workspace Skills are available where access policy permits.
- Project Skills are loaded when a Task enters the corresponding Project Context.
- Project knowledge can be represented as Project Context or a Project Skill, but the Bot remains independent of the project.
- Skill loading is part of Task context assembly, not Computer assignment.

### Memory

Memory belongs to the Bot and is retrieved by the Server when creating a Task. Project-specific knowledge belongs to Project Context or Project Skills and is retrieved only when the Task enters that Project.

- global Bot memory
- topic memory
- conversation memory
- task memory

Project memory is owned by Project Configuration and is loaded separately when the Task enters that Project.

The Server stores memory metadata and content. A local execution Segment receives only the memory context required for that Segment.

## 8. Cumora and Orca capability fusion

### Cumora contributes

- Server-owned conversations, messages and participants
- workspace membership and @ mention routing
- Server model provider configuration
- local/VPS Computer pairing and detected Engine/Model catalogs
- durable memory rows and project-aware memory scope
- shared Cumora CLI and tool surface
- Server-side task scheduling and result delivery
- BYOA concurrency controls and coordination safeguards

### Orca contributes

- Bot as a first-class durable object
- Soul and Memory as visible Bot settings
- Bot-owned and inherited MCP tools
- Skills as a separate capability group
- Who can ask and connector access controls
- Bot home and long-running task history
- memory upkeep and optional background behavior
- Bot settings organized into Agent/Model, Permissions, Computer/Resource, Soul, Memory, Tools, Skills, Connectors and Notifications

The Computer row should become a read-only runtime availability view. It should not be an assignment field in Bot settings.

Project configuration is a separate product surface. It owns repository metadata, project rules, project Skills, project memory and default Task context. A Bot can participate in many Projects without absorbing their rules globally.

## 9. Migration from the current model

### Product behavior

1. Remove Computer from Bot create/edit forms.
2. Remove the `Runs on` / `Computer` placement requirement from Bot settings.
3. Keep Engine and Model as Bot preferences, without requiring a host.
4. Keep the Computer inventory page for pairing, health, Engine discovery and resource administration.
5. Make Coding choose an Engine and Model for the current Task only.
6. Make ordinary conversation and @ mention execution use the Resource Resolver.
7. Preserve old `participants.computer_id` values for compatibility and historical sessions, but stop treating them as the Bot's authoritative placement.

### Data model transition

The current `participants.computer_id`, `participants.engine` and `participants.engine_inherit` fields are legacy placement fields. During migration:

- new Bot writes do not populate `computer_id`
- old Bot rows may continue to read for runtime compatibility during the transition
- new execution claims use Task Segment resource IDs
- old coding sessions retain their Computer ID because it identifies the historical execution
- a later migration can make Bot placement nullable-only or remove it after all daemon paths use Segment claims

### Runtime transition

Current BYOA daemon behavior reads assigned Agents from `/api/computers/me/agents`. The target behavior is:

- daemon registers its Resource capabilities and capacity
- daemon claims eligible Execution Segments from a resource queue
- claim response contains Bot ID, Task ID, Segment ID, context, model and tools
- daemon reports progress and result by Segment ID
- the Server runtime claims Server-compatible Segments through the same contract

This creates one runtime protocol for Server and local execution.

## 10. Example flows

### @ mention

1. A user writes `@iris review the onboarding flow` in a group.
2. Server persists the message.
3. Mention routing creates a Task for Iris and captures the group as Delivery Target.
4. Resource Resolver sees that Iris needs text analysis and has a preferred model, with no local-file requirement.
5. Server Resource claims the Segment.
6. Iris receives the group context, Soul, relevant memory, Skills and tool grants.
7. Result is persisted and posted to the original group.

### Local repository request

1. A user asks `@bram fix the failing tests` and provides a local repository context.
2. Server creates a Task with local-files capability.
3. Server Resource is ineligible because it cannot access the repository.
4. A local Computer advertising the required Engine and repository access claims the Segment.
5. Bram can continue other Tasks while this Segment runs.
6. Result and changed-file summary return to the same conversation.

### Mixed Task

1. A Bot receives a request to inspect a repository, compare external documentation and prepare a summary.
2. Segment A runs locally for repository inspection.
3. Segment B runs on Server for web/document analysis.
4. Segment C merges both results, using either resource.
5. One final response is delivered to the original person or group.

## 11. Acceptance criteria

- Bot Configuration contains only Bot-wide identity, behavior, model preferences, capabilities and permissions.
- Project Configuration contains project rules, repository metadata, project Skills and project memory.
- Task Context contains temporary requirements for one request.
- A newly created Bot has no Computer placement.
- Bot settings do not contain a Computer assignment control.
- Bot memory, Soul, Skills, tools and configuration survive Computer disconnection.
- A Bot can be mentioned in multiple conversations at the same time.
- Multiple Tasks for one Bot can execute concurrently up to configured limits.
- Server and local/VPS resources appear as peer choices when they advertise compatible capability.
- Resources are configured in the Resource Catalog before tasks use them.
- The user's own online Local Resource is the default resource.
- A Server Resource can be selected without changing Bot configuration.
- A named VPS or other Local Resource can be selected when available to the user.
- A Task can switch or retry on another eligible resource without changing the Bot.
- Every result returns to the person, group or connector that created the Task.
- Old coding sessions remain readable and controllable.
- Resource health and Engine/Model discovery remain in Computer/Resource administration, not Bot identity.
