# 实施计划：服务器初始化与连接

## 技术背景

- 客户端：React + TypeScript，Vite/PWA、Electron 和移动壳共用登录页。
- 服务器配置：`src/api/client.ts` 在模块加载时读取 `cumora.serverUrl`；切换 Server 必须保存后重载。
- Server readiness：`GET /api/health`。
- 语言：`src/locales/en.ts` 与 `src/locales/zh-CN.ts`。
- UI 沿用登录界面的现有设计 token 和控件。
- 首期本地个人空间只保存稳定客户端身份；本地工作区内容存储为后续独立能力。

## 架构决策

1. 新增初始化状态帮助模块，统一保存 Server 模式、完成状态和设备本地空间 UUID。
2. 在 `AuthScreen` 中，未完成初始化的新客户端先呈现连接选择器；已完成客户端沿用现有登录表单和 Server switcher。
3. 本机 Server 和远程 Server 使用同一验证流程：规范化 origin → 请求健康端点 → 成功后原子保存 → 清旧认证态 → 重载。
4. Server 检查或存储失败时保留之前配置，错误通过页面内状态说明。
5. Server 初始化模式仅描述当前激活连接（`local` 或 `remote`），不是用户权限或用户类型。

## 数据与状态

- `cumora.serverSetup.v1`: `{ mode, origin, completedAt }`。
- `cumora.localWorkspaceId.v1`: 设备本地稳定 UUID。
- 现有 `cumora.serverUrl`: 实际 API 连接源；继续由 `api/client.ts` 使用。
- 不在 Server 切换时清理本地空间 UUID。

## 文件结构

- `src/lib/server-setup.ts`: URL 规范化、健康检查、本地初始化元数据。
- `src/components/ServerSetupScreen.tsx`: 两种连接方式、校验状态、错误恢复。
- `src/components/AuthScreen.tsx`: 首次初始化与现有登录/切换流程衔接。
- `src/locales/en.ts`, `src/locales/zh-CN.ts`: 初始化界面文案。

## 验收

- 本机 Server 可用时初始化并进入登录界面。
- 本机 Server 不可用时显示启动说明和重试。
- 远程地址成功检查后进入登录界面；无效地址不会覆盖先前设置。
- 重载后 Server mode 和本地 workspace UUID 持久；切换 Server 会清掉 Server-scoped token。
- 未初始化的新客户端可执行两种路径；已有有效会话继续进入原应用。

## 风险与限制

- 远程 Server 的跨域策略不正确时，浏览器无法区分 CORS 与网络错误；界面应提示检查 Server 的客户端来源设置。
- 首期“本机作为服务器”连接已运行的 Server；不负责系统依赖安装和后台服务启停。
- 首期本地空间没有内容编辑功能；界面只说明已建立本地个人空间身份，不宣称已能离线管理服务器工作区内容。
