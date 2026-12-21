# 本机 Cumora Server 生命周期

## 概述

桌面用户选择“本机作为服务器”时，Cumora Desktop 管理本机 Cumora Server 进程：先逐项配置并检测 PostgreSQL、Redis 的连接地址，再填写管理员邮箱和数据目录；依赖就绪后执行数据库迁移、启动并验证 Server，之后按用户设置在桌面应用启动时恢复 Server。PostgreSQL 和 Redis 可以运行在本机或其他可达机器上；Cumora Server 进程绑定 loopback，仅当前设备可访问。Web/PWA 不具有启动本机进程的权限，仍连接已运行的 Cumora Server。

macOS 桌面版可在用户启用安装选项后，通过 Homebrew 安装并启动缺少的本机 PostgreSQL/Redis 服务，并在 PostgreSQL 实例中创建配置的数据库。远程服务必须由管理员预先准备并开放网络访问；应用不会远程安装、升级或卸载服务。其他操作系统会检测已有依赖并给出恢复说明。

## 用户故事

### US1 - 配置并启动本机 Server（P1）

用户在桌面客户端选择本机作为服务器，输入或确认 PostgreSQL、Redis 地址和管理员邮箱；应用检查依赖、运行迁移并启动本机 Server。

**验收场景**

1. Given 数据库和 Redis 可访问，When 用户保存有效配置，Then 迁移成功、Server 只监听 loopback、健康检查通过并进入账号初始化。
2. Given PostgreSQL 或 Redis 不可用，When 启动本机 Server，Then 界面指出具体失败的依赖，不更改已保存配置且允许重试。
3. Given 端口被占用，When 启动，Then 不终止或控制占用端口的进程，并提示用户改端口或使用已有 Server。
4. Given Server 迁移失败，When 启动，Then 不报告为运行中，不继续启动服务进程并保留诊断日志。
5. Given PostgreSQL 与 Redis 位于不同或远程机器，When 用户逐项检测并确认地址，Then 本机 Server 使用这些连接；不可达的远程依赖显示错误，且不提供本机安装操作。

### US2 - 管理运行状态与重启（P1）

用户可以看到本机 Server 状态、停止或重启。已启用自动启动时，Cumora Desktop 启动后恢复该 Server。

**验收场景**

1. Given Server 正在运行，When 用户查看状态，Then 展示端口和健康状态。
2. Given Server 正在运行，When 用户选择停止，Then 子进程退出且本机 API 不再响应。
3. Given Server 配置启用自动启动，When Desktop 再次启动，Then Server 完成 readiness 后应用连接它。
4. Given 用户关闭窗口但应用留在托盘，Then Server 保持运行；用户明确退出应用时 Server 有序停止。

## 功能需求

- **FR-001**：只有 Electron 桌面客户端 MUST 提供本机 Server 进程管理；Web/PWA MUST 继续提供连接已运行 Server 的方式。
- **FR-002**：Server 配置 MUST 保存在当前操作系统用户目录，并设置仅用户可读写的文件权限。
- **FR-003**：PostgreSQL 和 Redis 必须在 Server 进程启动前通过连通性检查；macOS 用户启用依赖安装后，桌面端 MUST 尝试安装并启动缺少的本机服务，再次验证连通性。
- **FR-004**：数据库迁移成功之前 MUST NOT 启动 API Server。
- **FR-005**：本机 Server MUST 只监听 loopback，不暴露到局域网。
- **FR-006**：管理员邮箱 MUST 作为本机 Server 的管理员 allowlist 配置；密码由正常注册流程创建。
- **FR-007**：API ready 且健康检查通过后，客户端才可保存本机 Server 为活动连接。
- **FR-008**：配置、迁移或端口失败 MUST 可恢复，且不得杀死或覆盖既有服务进程。
- **FR-009**：用户明确退出桌面应用时 MUST 有序停止由本应用启动的 Server 子进程；Server 子进程崩溃时桌面状态 MUST 更新为失败。
- **FR-010**：本机 Server 生成稳定的 `AGENT_RUNTIME_SECRET`，本地上传数据写入用户目录；重启不得轮换密钥或丢失数据。
- **FR-011**：初始化界面 MUST 允许分别配置 PostgreSQL 与 Redis 地址并逐项检测；只可对不可达的本机依赖提供自动安装，远程服务由管理员预先准备。

## 非目标

- 自动升级或卸载现有 Postgres、Redis 系统服务。
- 让浏览器/PWA 跨越浏览器沙箱启动本机进程。
- 在本机没有 Kubernetes/managed worker 时承诺服务器托管 Agent 算力。
- 本机 Server 以局域网服务或公网服务方式监听。

## 成功标准

- **SC-001**：依赖已就绪时，桌面用户可在初始化页完成 Server 配置和启动，无需手动执行项目命令。
- **SC-002**：数据库、Redis、迁移或端口异常都能显示准确的恢复指引，且不会遗留一个误报健康的本机 Server。
- **SC-003**：自动启动启用后，桌面应用重启可以重新连接同一数据库和同一活动连接。
- **SC-004**：本机 Server 在非 loopback 地址上的连接请求无法建立。
- **SC-005**：用户可对 PostgreSQL、Redis 分别填写连接地址并查看检测结果；已就绪的服务可复用，数据库缺失时可单独创建，本机缺少的服务可按平台能力安装。

## 假设

- 首期桌面构建携带可运行的 Server 代码和生产依赖。
- macOS 本机依赖自动安装需要 Homebrew、网络可用和用户启用该选项；数据库账号需要允许创建数据库。其他平台或远程服务由用户提供可达的 Postgres/Redis 连接。
- 本机托管 Agent 算力需由配对 Computer 提供；Kubernetes 服务器算力仅在配置有效 managed runtime 的 Server 上提供。
