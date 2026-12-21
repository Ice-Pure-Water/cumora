# 实施任务：服务器初始化与连接

## 实施顺序

```text
T001 → T002 → T003 → T004 → T005 → T006
```

所有任务属于一个可独立验收的用户故事：新用户先选择 Server，再进入认证。任务顺序串行，因为后续 UI 依赖状态和连接 helper。

## Phase 1：首次初始化与服务器连接（US1/US2/US3）

**目标**：新客户端能选择本机 Server 或已有 Server，健康检查成功后再登录；本地个人空间身份在 Server 切换时保持稳定。

**独立验收标准**：本机运行的 Server 能通过本机流程连接；有效远程 origin 能连接；不可用地址不会覆盖当前 Server；选择后登录页和现有 Server switcher 正常工作；本地空间 UUID 跨 Server 切换不变。

- [X] T001 [P] [US1] 在 `src/lib/server-setup.ts` 实现初始化状态、本地空间 UUID、origin 规范化和健康检查。
- [X] T002 [US1] 在 `src/components/ServerSetupScreen.tsx` 构建“本机作为服务器 / 加入已有服务器”初始化界面、地址输入、连接进度和恢复错误。
- [X] T003 [US1] 在 `src/components/AuthScreen.tsx` 将首次初始化接入登录流程，保存成功后清理 Server-scoped 会话并重载。
- [X] T004 [P] [US1] 在 `src/locales/zh-CN.ts` 与 `src/locales/en.ts` 补充完整初始化及错误文案。
- [X] T005 [US2] 在 `src/components/AuthScreen.tsx` 保持已初始化用户的现有 Server switcher 可用，并让手工切换同步初始化模式记录。
- [X] T006 [US3] 更新 `README.md` 与 `specs/001-server-initialization/quickstart.md`，说明本机 Server 首期要求已安装并运行。
- [X] T007 [US1] 在 `tests/server-role-initialization.test.ts` 验证没有配对 Computer 也能进入工作区，Bot 执行位置仍可按 Agent 配置。
