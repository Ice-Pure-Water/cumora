# 实施任务：可选本机 Computer 连接

## Phase 1：移除强制 Computer 配对（US2）

- [X] T001 [US2] 从 `src/App.tsx` 移除 Free tier 的 Computer onboarding gate，保留工作区可访问性。
- [X] T002 [US2] 移除过时的 `src/desktop/Onboarding.tsx` 和 `onboard.*` 翻译，不再把 Computer 配对作为 Server 初始化。
- [X] T003 [US2] 在 `tests/server-role-initialization.test.ts` 保护无 Computer 用户可进入工作区，并验证 Bot 编辑器仍有运行位置。

## Phase 2：可选一键 Computer 连接（US1）

- [X] T004 [US1] 在 `server/src/agents/computer/daemon.ts` 增加不发模型请求的 runnable-engine 检查入口。
- [X] T005 [US1] 在 `electron/computer-manager.cjs` 实现本机 daemon 配对、运行、自动启动和 Server origin 隔离。
- [X] T006 [US1] 在 `electron/main.cjs`、`electron/preload.cjs` 和 `src/lib/runtime.ts` 接入受限的 Computer IPC。
- [X] T007 [US1] 在 `agent-cli/build.mjs`、`package.json` 和 Electron Builder 里打包独立 agent-cli。
- [X] T008 [US1] 更新 `src/desktop/MeView.tsx`，将 Electron 的 Add Computer 行为改成“连接这台计算机”；Web 保留远程命令配对。
- [X] T009 [US1] 更新 `src/locales/en.ts`、`src/locales/zh-CN.ts` 的可选连接、Agent 检查和错误文案。
- [X] T010 [US1] 在 `server/src/__tests__/electron-computer-manager.test.ts` 覆盖本机 agent 检查、配对、Server 隔离和登录自启动设置。

## Phase 3：Bot 放置和最终验证（US1/US2）

- [X] T011 [US1/US2] 在 `server/src/__tests__/bot-execution-placement.test.ts` 验证 Server 与本地 Computer 两种执行放置及 fail-closed 路径。
- [X] T012 运行本次相关 focused tests、完整单测、完整集成测试、typecheck、lint、生产构建和 Electron 打包 smoke；修复新引入失败。

## Phase 4：服务器托管策略接入验证

**验收**：关闭服务器托管执行后，新工作区 Bot 等待本地 Computer；配对后 Bot 转到本机执行，托管目标分配被拒绝。

- [X] T013 在配置隔离的 `INTEGRATION_DATABASE_URL` 后运行 `server/src/__integration__/free-tier-limits.test.ts`，验证托管关闭时初始 Bot 待机、Computer 配对接手及拒绝托管目标。

## Phase 5：桌面本机 daemon 持续运行

**验收**：Electron 配对安装 OS 监督服务；服务状态和桌面操作一致；退出桌面不停止 daemon；切换 Server 时停止旧 origin 的服务。

- [X] T014 在 `electron/computer-manager.cjs` 将本机配对、自动启动、状态查询和停止/恢复接入现有 `--install-service`、`--status`、`--stop`、`--restart` CLI。
- [X] T015 更新 `spec.md`、`plan.md` 和 `quickstart.md`，记录 OS 监督服务生命周期及桌面退出后的运行语义。
- [X] T016 更新并运行 `server/src/__tests__/electron-computer-manager.test.ts`，覆盖 OS 服务安装、服务停止与恢复、模拟崩溃后的状态/重启及 Server origin 隔离；focused tests 通过。

## Phase 6：Server 调度、本地 agenda 推理与执行资源分离

**验收**：BYOA agenda 的时间触发由 Server 发起；任务数据由 Server 提供；分类与实际执行使用本地 Computer 资源；Cloud placement 保持原行为。

- [X] T017 在 `server/src/agents/idle.ts` 区分 BYOA 与 managed placement；BYOA idle tick 只发送 Server scheduled wake，不调用 Server agenda classifier。
- [X] T018 在 `server/src/agents/agenda.ts` 抽出共享 classifier prompt builder，并新增无 Server runtime 依赖的 `server/src/agents/agenda-verdict.ts` parser。
- [X] T019 在 `server/src/agents/runtime/server.ts` 改造 `/agenda` 为只返回 classifier payload，新增 `/agenda/decision` 负责重读 agenda、去重并 claim stalls。
- [X] T020 在 `server/src/agents/computer/daemon.ts` 只响应 Server idle scheduled wake 检查 agenda；使用本机 classifier 和本地主 Engine；把 agenda cost 记为 `purpose=agenda`。
- [X] T021 更新 `CONTEXT.md`、`docs/BYOA.md`、`docs/COORDINATION.md` 和本规格，记录控制面/执行资源边界及资源隔离。
- [X] T022 将执行位置职责、BYOA agenda 调度规则及 API 工作项更新到 Rust 全面重构的 `spec.md`、`plan.md`、`tasks.md` 和 `contracts/agent-agenda.md`；不另设 Rust 迁移约定文档。
- [X] T023 新增 scheduler 轮转与 classifier prompt 单测；更新 Electron service lifecycle 单测。运行 `npm test`：1812 pass、7 skipped、0 failed；`npm run server:typecheck` 与 `npm run typecheck` 通过。
- [X] T024 使用隔离数据库 `cumora_test_agenda` 运行 `agent-idle-agenda.test.ts`（15 pass）与 `runtime-server.test.ts`（36 pass），验证 Server agenda 路由不调用模型、positive decision 重读最新任务及 `purpose=agenda` ledger。第一次直接运行遗漏项目默认 `EMAIL_DOMAIN`，按集成脚本配置为 `cumora.local` 后重跑通过。
