# Rust 重构同步说明：Bot 服务与执行资源分离

本文记录本次 TypeScript 实现的运行边界与 wire contract，供并行 Rust 重构逐项移植。Rust 版本必须保持 Server 与本地 Computer 的行为一致；不要只照搬 daemon 进程管理而漏掉 agenda 调度和模型资源边界。

## 不变量

1. Bot 身份、成员共享对话、消息、任务数据、日历事件、定时触发、状态、权限、任务去重和 stalled-conversation claim 属于 Cumora Server。
2. Bot 的 execution placement 决定推理和工具调用资源。`cloud` placement 使用 Server 配置的 Model/Provider；`local`/`vps` placement 使用配对 Computer 的本地 Engine/Model/Provider。
3. BYOA 的 Server 可以查询并整理 agenda 数据，但不得调用 Server Model 做 agenda 分类；agenda 分类、主模型推理及工具执行都在对应 Computer 上完成。
4. 独立 Server BYOA agenda scheduler（默认每 60 秒）是本地 Agent agenda 的唯一时钟来源。BYOA daemon 不得再启动自有 agenda interval。daemon 的 quiet/check throttle 只是重复唤醒保护，不拥有调度时间。
5. Server 不静默把本地执行失败切换成 Cloud Model。Computer 离线时由后续 Server scheduler tick 重新评估；共享聊天消息仍以 Server 数据为准，daemon reconnect 后 catch-up。
6. Server 执行的 Cloud agenda classifier 和现有 deterministic fallback 保持原样；BYOA 本地分类失败 fail-closed，等下一次 Server tick，不调用 Server Model fallback。

## TypeScript 变更对应关系

- `server/src/agents/idle.ts`：独立 `startByoaAgendaScheduler` 默认每 60 秒运行，使用 advisory lock 和每批 20 个的 cursor 分页向 `local`/`vps` Agent 发 `idleReason: "server agenda schedule tick"`；它不调用 Server agenda Model classifier。较慢的 managed idle scheduler 继续负责 `cloud` placement 与 Server-side agenda classifier。
- `server/src/agents/agenda.ts`：`buildAgendaClassifierRequest()` 产生与 Cloud classifier 相同的 `instructions`/`input`，但构建过程不调用模型。Cloud 继续调用 `classifyAgendaActionable()`。
- `server/src/agents/runtime/server.ts`：BYOA agenda GET 只准备数据与分类 prompt；positive decision POST 在 Server 重新读取任务，并原子 claim stalled conversation。
- `server/src/agents/computer/daemon.ts`：收到指定 idle wake 后请求 agenda、使用本机 `adapter.classify()` 和本机 fast model 判定，positive 后请求 Server finalize，再用本地主 Engine 执行。Inbox triage 的成本记录仍用 `purpose=inbox-triage`；agenda 本地分类用 `purpose=agenda`。
- `server/src/agents/agenda-verdict.ts`：纯 parser 模块，无 DB/Redis/Server imports，可由 standalone agent runtime 复用或在 Rust 中按同一规则实现。

## HTTP contract

所有请求仍通过现有 Agent runtime JWT；`agentId`、`companyId`、Computer assignment 从 JWT 和 Server 当前数据库状态解析，不接受客户端指定身份。

### `GET /runtime/agenda`

无任务时返回：

```json
{ "actionable": false, "reason": "empty agenda" }
```

有任务时返回：

```json
{
  "actionable": true,
  "instructions": "...",
  "input": "...",
  "counts": { "cards": 1, "events": 0, "stalls": 1 }
}
```

该 endpoint 只查询当前 Agent 可见的 Kanban、日历和 stalled conversations，并构造 classifier prompt；禁止在此调用 LLM。

### `POST /runtime/agenda/decision`

请求：

```json
{ "actionable": true, "focus": "one-line focus", "reason": "short factual reason" }
```

`focus` 必须非空且最多 240 字符。`actionable=false` 可直接返回 no-op。Positive decision 后 Server 必须重新查询最新 agenda，避免执行已经完成或已消失的任务；stalled conversations 只保留成功获得 Server-side NX claim 的项目。成功返回：

```json
{
  "actionable": true,
  "focus": "one-line focus",
  "brief": "...",
  "counts": { "cards": 1, "events": 0, "stalls": 1 }
}
```

若 agenda 已变空、stall 已被其他 Agent claim 或 Server 读取失败，不应伪报 actionable brief。

### `POST /runtime/triage`

向现有本地 triage usage payload 增加可选 `purpose`：`inbox-triage` 或 `agenda`。缺省保持 `inbox-triage` 兼容。usage 写入 `llm_calls.purpose` 必须反映实际本地任务类型；Server 不据此补做任何 inference。

## Rust parity 验收清单

- [ ] Cloud/managed idle tick 仍使用 Server Model classifier；BYOA agenda scheduler 不产生 Server agenda LLM call，并按轮转页覆盖所有 BYOA Agents。
- [ ] BYOA scheduled wake 使用固定 `idleReason` 字符串 `server agenda schedule tick`，不新增本地 agenda interval。
- [ ] Rust daemon 解析 agenda verdict：只接受明确 true/false；positive 必须有非空 focus；畸形结果 fail-closed。
- [ ] Positive decision 后 Server 重新读取 agenda；完成的 card/event 不会因旧 payload 被执行。
- [ ] 并发 Agent 针对同一 stalled conversation 时最多一个获得 `claimStallNudge`。
- [ ] 本地 agenda classifier usage 记为 `purpose=agenda`，并附 daemon version、engine source、model、usage 和 latency。
- [ ] 本地分类失败不会触发 Cloud Model fallback；下一次 Server idle tick 可重试。
- [ ] Computer 离线时不丢消息 inbox；上线后正常 catch-up，Server 后续 BYOA agenda tick 可重新触发 agenda。

## 当前未完成

Rust parity 需要在 Rust 重构分支完成并由对应运行时验证。本仓库当前 agenda 变更的自动化回归测试尚未更新或运行；见同目录 `tasks.md` 的待办项。
