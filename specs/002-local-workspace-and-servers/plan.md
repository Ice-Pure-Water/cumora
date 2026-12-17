# 实施计划：本地工作区与服务器连接

## 技术背景

- React/TypeScript 客户端共用于 Web、Electron 和原生壳。
- 当前 Server origin 与认证 token 是单一 localStorage 项；API module 在加载时固定当前 origin。
- 个人本地工作区 ID 已存在，但笔记内容尚无本地持久层或入口。
- Server 文档 API 和 Bot 工作区均按 server/company 隔离。

## 决策

1. 使用版本化的本地连接目录保存 `{id, name, mode, origin, createdAt}`；只有当前连接的 token 投影到兼容旧版的活动 token 键。
2. 切换 Server 前验证健康；提交成功后写入目标 token、清理活动 user/workspace stores，再重载，防止租户数据闪现。
3. 个人笔记使用 IndexedDB，所有 CRUD 都以设备本地 workspace ID 为分区键，不调用 Server API。
4. `PersonalWorkspaceView` 作为独立导航入口，在线状态不影响其读写。
5. 显式发布本地笔记时，通过当前 Server 创建一个普通协作文档，并使用 Yjs 文档会话写入发布快照；Server 副本与本地原件互不自动同步。
6. storage API 采用异步、可注入 IndexedDB factory，测试使用 fake-indexeddb，不访问真实用户数据。

## 文件触点

- `src/lib/server-setup.ts`：连接目录、活动连接和本地空间访问层。
- `src/api/client.ts`, `src/stores/auth.ts`：按 origin 恢复和清理认证态。
- `src/lib/local-workspace.ts`：IndexedDB 笔记仓储及每台 Server 的发布副本记录。
- `src/lib/local-workspace-share.ts`：显式发布笔记快照到当前 Server 的协作文档。
- `src/desktop/PersonalWorkspaceView.tsx`, `src/mobile/MobileApp.tsx`, `src/desktop/Rail.tsx`, `src/stores/app.ts`, `src/types.ts`：本地空间 UI 和导航。
- `src/locales/en.ts`, `src/locales/zh-CN.ts`：多语言文案。
- `tests/server-setup.test.ts`, `tests/local-workspace.test.ts`：连接隔离与本地 CRUD 测试。

## 安全和失败边界

- token 仅按规范化 Server origin 保存和恢复。
- 不将本地笔记加入 API payload、诊断日志或 Server workspace store。
- 连接切换失败不得变更 token、活动连接或 origin。
- IndexedDB 打开/写入失败显示本地保存错误，不降级到远程 API。
