# 实施任务：本地工作区与服务器连接

## Phase 1：Server 连接目录与会话隔离（US1）

**验收**：添加多个 Server；健康检查失败不改状态；切换只使用目标 Server token；删除非活动连接不影响当前连接。

- [X] T001 [P] [US1] 扩展 `src/lib/server-setup.ts`，加入版本化 ServerConnection CRUD 和 origin 唯一校验。
- [X] T002 [US1] 在 `src/api/client.ts` 与 `src/stores/auth.ts` 实现按 origin 隔离 token 的加载、切换和登出。
- [X] T003 [US1] 更新 `src/components/AuthScreen.tsx`，显示已保存连接，支持添加、命名、切换和移除。
- [X] T004 [US1] 更新 `src/locales/en.ts` 与 `src/locales/zh-CN.ts` 的连接目录文案和错误状态。
- [X] T005 [US1] 在 `tests/server-setup.test.ts` 增加多连接持久化、规范化冲突、健康检查失败回滚和 token 隔离测试。

## Phase 2：个人本地笔记（US2）

**验收**：笔记在离线、切换 Server、登出和重启后可用；Server 请求不包含笔记内容。

- [X] T006 [US2] 在 `src/lib/local-workspace.ts` 实现按本地 workspace ID 分区的 IndexedDB 笔记仓储和输入校验。
- [X] T007 [US2] 在 `tests/local-workspace.test.ts` 覆盖笔记 CRUD、分区隔离、限长和存储错误。
- [X] T008 [US2] 在 `src/desktop/PersonalWorkspaceView.tsx` 提供个人本地笔记列表、新建、编辑、保存和删除。
- [X] T009 [US2] 在 `src/stores/app.ts`、`src/types.ts`、`src/desktop/Rail.tsx` 和 `src/desktop/DesktopApp.tsx` 添加个人空间导航。
- [X] T010 [US2] 在 `src/mobile/MobileApp.tsx` 添加移动端个人空间入口和视图。
- [X] T011 [US2] 在 `src/locales/en.ts` 与 `src/locales/zh-CN.ts` 增加个人空间和离线错误文案。

## Phase 3：跨边界保护（US1/US2）

**验收**：Server session 按 origin 隔离；本地笔记 CRUD 完全不依赖 Server API。

- [X] T012 [US1] 在 `tests/server-setup.test.ts` 验证移除/切换 Server 时认证与本地空间数据隔离。
- [X] T013 [US2] 在 `tests/local-workspace.test.ts` 验证笔记请求隔离，确认笔记仓储不依赖 API client。
- [X] T014 [US2] 更新 `README.md`、`specs/002-local-workspace-and-servers/quickstart.md` 和数据边界说明。

## Phase 4：显式发布本地笔记（US3）

**验收**：用户明确发布后，服务器工作区收到独立协作文档快照；未发布内容不发送，后续编辑不自动同步。

- [X] T016 [P] [US3] 扩展 `src/lib/local-workspace.ts` 和 `data-model.md`，按服务器 origin 保存本地笔记的发布副本引用。
- [X] T017 [US3] 在 `src/lib/local-workspace-share.ts` 实现带幂等 request ID 的服务器文档创建、Yjs 正文写入和持久化读回确认。
- [X] T018 [US3] 在 `tests/local-workspace-share.test.ts` 覆盖显式发布、幂等重试、不同服务器隔离、正文读回和网络失败不删除本地原件。
- [X] T019 [US3] 在 `src/desktop/PersonalWorkspaceView.tsx`、`src/locales/en.ts` 和 `src/locales/zh-CN.ts` 增加“发布副本到当前服务器”入口、发布状态和服务器文档跳转。

## Phase 5：最终验证

- [X] T020 执行 `npm test`、`npm run test:integration`、前端/Server typecheck、lint、生产构建和 Electron `--dir` 打包验收，并修复本次变更引入的失败。
