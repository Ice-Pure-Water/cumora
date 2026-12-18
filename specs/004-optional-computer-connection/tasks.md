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
- [ ] T016 更新并运行 `server/src/__tests__/electron-computer-manager.test.ts`，覆盖 OS 服务安装、退出后保活语义、停止/恢复、崩溃/重启状态和 Server 切换。
