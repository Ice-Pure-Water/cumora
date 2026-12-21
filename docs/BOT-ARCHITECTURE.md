# Cumora Bot Architecture

## Decision summary

Cumora Bot is a server-owned, long-lived participant. The Server persists the Bot's identity, Soul, instructions, memory, Skills, MCP configuration, permissions, connector links, task history and conversation history. Execution is a separate concern.

A Bot can use two peer categories of Execution Resource.

- **Server Resource** uses the Server's managed runtime, configured model provider and server-side tools.
- **Local/VPS Resource** uses a paired Computer's detected Engine, Model catalog, local files, local credentials and local tools.

A Bot does not select or retain one resource. Every Task Segment chooses a resource at runtime. The Bot's configuration influences whether a resource is eligible, and the task can explicitly request a resource when the user needs one.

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

### Execution Resource

An Execution Resource is a runtime capacity record. It is not a Bot.

| Resource | Server Resource | Local/VPS Resource |
|---|---|---|
| Durable owner | Cumora Server | Paired Computer daemon |
| Models | Server model directory | Detected local catalog |
| Tools | Server tools and configured MCP | Local CLI, local MCP, local files and credentials |
| Files | Server-managed workspace | Selected local filesystem or repository |
| Credentials | Server provider credentials | Credentials remain on the Computer |
| Availability | Server health and worker capacity | Online state and daemon capacity |
| Persistence | Server | Server records metadata, Computer executes |

Resources advertise capabilities and capacity. They never receive ownership of a Bot.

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
- delivery target
- requested capability
- project context, if any
- status and lifecycle timestamps
- result and error
- child Execution Segments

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

1. Explicit user choice for this Task
2. Required capability
3. Bot's preferred Engine and Model
4. Tool and credential requirements
5. File and repository locality
6. Resource availability and current capacity
7. Permission and trust policy
8. Cost or latency preference
9. Fallback policy

### Resource selection policy

The default policy is:

- Server and local/VPS resources are peers in one pool.
- The user may choose a specific resource for a Task.
- If no resource is chosen, prefer the resource with the required capabilities and the lowest current load.
- Prefer local execution when the Task requires local files, local credentials or a local-only MCP tool.
- Prefer Server execution when the Task only needs server tools and the Server model directory provides the requested Model.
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

## 3. Bot participation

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

## 4. Concurrency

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

## 5. Bot capabilities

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

## 6. Cumora and Orca capability fusion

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

## 7. Migration from the current model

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

## 8. Example flows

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

## 9. Acceptance criteria

- Bot Configuration contains only Bot-wide identity, behavior, model preferences, capabilities and permissions.
- Project Configuration contains project rules, repository metadata, project Skills and project memory.
- Task Context contains temporary requirements for one request.
- A newly created Bot has no Computer placement.
- Bot settings do not contain a Computer assignment control.
- Bot memory, Soul, Skills, tools and configuration survive Computer disconnection.
- A Bot can be mentioned in multiple conversations at the same time.
- Multiple Tasks for one Bot can execute concurrently up to configured limits.
- Server and local/VPS resources appear as peer choices when they advertise compatible capability.
- A Task can switch or retry on another eligible resource without changing the Bot.
- Every result returns to the person, group or connector that created the Task.
- Old coding sessions remain readable and controllable.
- Resource health and Engine/Model discovery remain in Computer/Resource administration, not Bot identity.
