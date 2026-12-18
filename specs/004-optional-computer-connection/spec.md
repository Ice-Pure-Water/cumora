# 可选的本机 Computer 连接

## 概述

Computer 是 Bot 可选的执行资源，不是用户初始化服务器的步骤。Bot 服务的身份、共享对话、定时触发、任务归属与状态由 Cumora Server 管理；Bot 执行配置决定 Agent Engine、Model/Provider 与工具调用使用服务器资源还是已配对的本地 Computer。用户可以在“我的 → 计算机”中一键连接当前设备；桌面端检查可用 Agent Engine，申请服务器配对并启动 daemon。没有本地 Computer 时，用户仍可登录、浏览工作区并使用服务器托管资源。

连接本地 Computer 需要至少一个受支持且符合安全运行策略的 Agent CLI。Cumora 不代替用户安装第三方 Agent 或代替用户登录其 Provider。

## 用户故事

### US1 - 可选连接本机执行资源（P1）

桌面用户可以在计算机管理中选择“连接这台计算机”，应用检查本机 Agent 并自动完成配对和 daemon 启动。

**验收场景**

1. Given 有健康、可运行的本机 Agent，When 用户连接这台计算机，Then 当前 Server 创建或更新 Computer 记录，daemon 报告在线。
2. Given 没有可运行的 Agent，When 用户连接，Then 不消耗配对码、不创建 Computer 行，并显示安装/登录提示。
3. Given 连接完成，When Desktop 退出、机器重启或 daemon 崩溃，Then OS 监督服务在登录时启动并在崩溃后恢复 daemon；Cumora Desktop 可查询、启动和停止该服务。
4. Given 用户切换到另一台 Server，When 原 Computer 属于另一台 Server，Then 不把原 daemon token 发给新 Server，也不把 Computer 迁移或复制过去。

### US2 - 没有本地 Computer 仍可使用 Server 工作区（P1）

没有配对 Computer 的用户仍然可以进入服务器工作区。若 Bot 没有可用执行资源，Bot 配置提示其需要选择服务器资源或连接本机 Computer。

**验收场景**

1. Given 用户已登录但没有 Computer，When 应用加载，Then 正常进入工作区，不显示阻断式 Computer 初始化页。
2. Given 用户将 Bot 放在本地 Computer，When Computer 离线，Then 服务器保留 durable 消息任务，待 Computer 重连后继续处理。
3. Given 用户将 Bot 放在有托管运行能力的 Server Computer，When 本地 Computer 离线，Then 服务器资源继续处理该 Bot。
4. Given 服务器管理员关闭托管执行，When 创建新工作区，Then 初始 Bot 保留在服务器且等待本地 Computer；配对后转由该 Computer 执行，且不能分配到托管 Computer。
5. Given Bot 放置在本地 Computer，When 到达服务器侧 idle/agenda 调度时间，Then Server 读取共享任务数据并唤醒 Computer；agenda 分类、模型推理和工具执行都使用该 Computer 的本地资源。

## 功能需求

- **FR-001**：配对 Computer MUST 是可选资源，不能阻止认证或工作区访问。
- **FR-002**：桌面“连接这台计算机” MUST 先检查本机可运行 Agent，再申请配对并启动 daemon。
- **FR-003**：没有可运行 Agent 或配对/启动失败 MUST 显示可恢复错误；配对失败不得显示成功状态。
- **FR-004**：本机 Computer 进程和配对凭据 MUST 由设备本地管理；配对凭据不得经过 renderer 再传给其他 Server。
- **FR-005**：本机 daemon 的自动启动配置 MUST 与活动 Server origin 匹配。
- **FR-010**：Electron 本机配对 MUST 安装现有 OS 监督服务（macOS LaunchAgent、Linux systemd --user、Windows Task Scheduler）；Cumora Desktop 退出 MUST NOT 停止该服务。
- **FR-011**：Electron MUST 通过服务状态命令报告实际运行状态，并通过服务 stop/restart 操作控制已安装服务；切换到不同 Server 时 MUST 停止旧 Server 对应的 daemon。
- **FR-012**：定时器、日历触发、共享任务状态、任务持久化和 Computer 唤醒 MUST 由 Server 管理；本地 Computer 离线时，Server 后续调度周期 MUST 重新评估并投递待处理工作。BYOA agenda scheduler 默认每 60 秒运行，可由 `BYOA_AGENDA_INTERVAL_MS` 调整或设为 0 关闭。
- **FR-013**：BYOA agenda 调度 MUST 由 Server 专用 scheduler 发起；Server MAY 查询和整理共享任务数据，但 MUST NOT 为 BYOA agenda 执行 Model 推理。agenda 分类、Model 推理和工具执行 MUST 在已选 Computer 上完成。
- **FR-014**：服务器托管 Bot 的 agenda 分类与执行继续使用服务器配置的 Model/Provider；本地与托管放置 MUST 使用各自资源，不得在故障时静默回退到另一侧消耗资源。
- **FR-006**：Server 管理的任务和 Bot 工作区状态必须保持服务器侧；Computer 是可替换的执行资源。
- **FR-007**：Server 托管和本地 Computer 两种 Bot 执行位置继续可在每个 Bot 配置中选择。
- **FR-008**：PWA 没有系统进程启动权限时 MUST 保留远程 Computer 配对命令流程。
- **FR-009**：服务器托管执行开关关闭时，初始 Bot MUST 等待可选本地 Computer；Computer 配对后 MUST 能接手这些 Bot，托管目标分配 MUST 被拒绝。

## 非目标

- 自动安装 Claude Code、Codex 或其他第三方 Agent CLI。
- 自动替用户登录第三方 Provider 或完成 OAuth/授权页面。
- 将配对 Computer 变成 Cumora Server 或 Server workspace。
- 移除现有远程 VPS/其他机器的命令配对支持。

## 成功标准

- **SC-001**：本机有可运行 Agent 时，用户无需复制终端命令即可完成 Computer 配对和 daemon 启动。
- **SC-002**：无 Computer 用户仍可使用主应用和 Server 托管的 Bot 资源。
- **SC-003**：本地 daemon 自动启动不会跨 Server 连接复用凭据。
- **SC-004**：服务器可在 Computer 离线期间保留消息任务并在重连后恢复。
- **SC-005**：桌面配对后的 Computer daemon 在退出 Cumora 和机器重启后仍由 OS 服务运行；桌面状态与服务实际状态一致。
- **SC-006**：BYOA 的 agenda/idle 定时唤醒由 Server 调度，但不产生 Server agenda 分类模型调用；本地分类与执行成本记在对应 BYOA Computer/Agent 的 ledger。
- **SC-007**：BYOA Computer 离线期间，Server 仍保留共享消息和任务状态；Computer 恢复后通过后续 Server 调度与 inbox catch-up 继续处理。
