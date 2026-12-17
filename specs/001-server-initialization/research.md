# 调研与决策

## 当前实现

- 登录页已有 Server switcher：`src/components/AuthScreen.tsx`，有 Local Dev 预设和自定义 URL。
- Server origin 存在 `cumora.serverUrl`；`setServerOrigin` 会清除当前 token，需重载页面，见 `src/api/client.ts`。
- `GET /api/health` 返回数据库 readiness，可用于服务器连接检查，见 `server/src/api/router.ts`。
- 服务器 API 允许配置跨域来源；远程健康检查失败时应显示网络或跨域检查失败，不能覆盖已保存地址。
- 普通密码注册在服务器端创建个人服务器工作区。该工作区不等同于本次规格定义的个人本地空间。
- Electron 尚未内嵌 Cumora Server 启动器；自托管文档要求外部 Postgres、Redis 和手动启动。

## 决策

### 决策 1：首次连接作为登录前步骤

**决定**：首次启动且未完成服务器初始化的客户端先展示两个服务器选项；检查成功后保存设置并重载到现有认证流程。

**理由**：认证 token 属于单一服务器；必须先确定 Server，再安全地登录。

**备选方案**：登录后再切换 Server。会造成首次登录服务器未确定，且需要处理已发往错误 Server 的 token。

### 决策 2：首期健康检查使用现有 readiness endpoint

**决定**：请求目标 Server 的 `/api/health`，仅在 2xx 后保存连接。

**理由**：复用现有 API，不增加服务器端协议；可检查数据库 readiness。

**备选方案**：仅检查 TCP/静态版本 endpoint。不能说明 Cumora Server 已准备好提供工作区和 Bot 服务。

### 决策 3：本机 Server 首期要求服务已运行

**决定**：本机选项连接 `http://localhost:5181`（允许改端口）；若连接失败，提供可执行的启动指引和重试。

**理由**：现有 Electron/浏览器客户端没有启动 Postgres、Redis 或 Server 子进程的生命周期管理。伪造“自动启动”会给用户错误预期。

**后续**：单独设计 Server 安装、服务管理、升级和数据库生命周期。

### 决策 4：个人本地空间先有稳定身份标识

**决定**：客户端首次成功初始化时创建设备本地 UUID，并保存在浏览器/桌面本地存储；Server 切换不清除此值。

**理由**：建立本地空间身份边界，不与任何服务器的用户或 workspace ID 混用。

**后续**：独立设计本地内容、文件存储、索引、备份以及选择性共享。

## 未覆盖的高层能力

多 Server 连接列表、本机 Server 自动安装、个人本地知识内容及同步协议、Server/Local 混合 Agent-Model Provider 路由都超出本首期。
