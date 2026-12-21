# 实施计划：可选本机 Computer 连接

## 当前架构依据

- Server 的 `computers` 记录由配对 API 建立，Starter Agents 在成功配对时分配到 Computer。
- BYOA daemon 负责本地 Agent Engine；Server 负责 Computer 身份、runtime token、Bot 任务、共享状态和 durable 消息。
- Server 管理所有 Bot 的定时触发。托管 Bot 使用低频 idle scheduler 并在 Server 分类；BYOA 使用独立默认 60 秒 agenda scheduler，agenda 数据由 Server 提供，分类和执行在本地 Computer 完成。
- 计算机管理 UI 已支持连接、重连、引擎列表和远程命令。
- Electron 本机 Computer manager 使用打包的 agent-cli 安装 OS 监督服务；Web/PWA 保留远程命令配对。
- 应用启动时只恢复与本地 manager 记录的活动 Server origin 一致的 Computer。

## 决策

1. 不再在 `App.tsx` 对 Free 用户设置无 Computer onboarding gate。
2. Desktop 一键连接先运行 `agent computer --check-engines`；该检查只扫描安装、版本和安全运行策略，不发模型请求。
3. 通过检查后才请求 workspace pairing code，再由 Electron manager 执行 `--pair --install-service`；daemon 由 launchd、systemd --user 或 Windows Task Scheduler 常驻管理。
4. 配对成功由现有 Server API 创建 Computer 行并部署 Starter Agents；Server 在线状态是进入已连接 UI 的最终信号。
5. PWA 使用当前命令流程，因为浏览器不能启动设备进程。
6. Electron 状态从 CLI `--status` 读取；启动时恢复或重装服务，手动停止时移除服务，桌面退出不停止服务。切换 Server 时停止与旧 origin 配对的服务。
7. 独立 BYOA agenda scheduler（默认 60 秒、advisory lock、每批 20 个并用 cursor 轮转）只发送 scheduled idle wake，不调用 Server agenda model；本地 daemon 从 `/runtime/agenda` 获取分类请求，在本机分类后向 `/runtime/agenda/decision` 提交 verdict。
8. `/runtime/agenda/decision` 使用 JWT agent 身份重读任务、重新过滤已完成数据并在 Server Redis 上 claim stalled-conversation nudge；客户端不能提交任务正文或 conversation claim。
9. 本地 daemon 不再自行按时钟轮询 agenda。Computer offline 时 scheduled wake 可缺席；Server 后续 BYOA agenda tick 重新投递。聊天 inbox 仍通过 durable 数据和 reconnect catch-up 恢复。
10. Server 托管和 BYOA 本地运行仍通过现有每 Bot `computerId` 和 Engine 配置选择；两种 placement 使用各自 Model/Provider 资源，不静默跨侧回退。

## 测试触点

- `server/src/__tests__/electron-computer-manager.test.ts`：CLI 检查、pair spawn、server 隔离、auto-start。
- `tests/server-role-initialization.test.ts`：无 Computer 不阻断登录/工作区，AgentEditor 仍有运行位置配置。
- `server/src/__tests__/bot-execution-placement.test.ts`：Server host 与 local Computer 的放置策略。
- Electron `--dir` 构建和打包 CLI smoke test。
