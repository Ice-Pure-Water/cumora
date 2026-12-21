# 实施计划：本机 Cumora Server 生命周期

## 架构

- 增加生产 Server 编译产物 `server-dist/`，由 Electron Builder 打包。
- Electron main process 管理两个短生命周期命令：迁移进程和 Server 进程。Server 启动后通过 `127.0.0.1` readiness 检查；main 退出时只停止自己创建的子进程。
- `electron/local-server.cjs` 封装配置读写、DB/Redis 检查、迁移、spawn、状态、退出清理；spawn 和 HTTP health 依赖注入以便单测。
- `electron/preload.cjs` 只暴露 `status/start/stop/restart` 窄接口；main 对 IPC sender 与参数做校验。
- 本机配置存放于 `app.getPath('userData')/local-server.json`，权限 `0600`；上传目录和稳定 runtime secret 同属 userData。
- 后端新增 `HOST` 与上传目录环境项；普通服务器的现有监听默认保持不变，本机 manager 显式设置 `HOST=127.0.0.1`。
- 本地 Server 自动启动只在 Desktop 设置启用时运行；隐藏到托盘不退出，明确 quit 时先停止子进程。
- PWA local mode 继续要求一个已运行 Server；Browser 不尝试调起 Electron IPC。

## 依赖边界

- PostgreSQL 与 Redis 地址分别保存、逐项检测，可指向本机或网络可达的远程机器；Cumora Server 本身仍只监听 loopback。
- macOS 上用户启用本机依赖安装时，manager 用 Homebrew 安装/启动 Postgres 16 与 Redis，并在可达的 PostgreSQL 实例中创建配置数据库；仅对本机地址执行软件安装，不升级已安装公式、不使用 Docker。
- Windows/Linux 检测已有依赖，缺失时给出恢复指引，不调用管理员提权或自动运行系统包管理器；远程服务不可达时提示网络/权限问题，不提供本机安装按钮。
- 本机 Server 不默认提供 Kubernetes managed Agent；它维持账号、知识库、调度、持久队列和转发，Agent 使用配对的本地 Computer。

## 包与运行时

- 增加 `server:build`，使用独立 build tsconfig 输出 ESM JS 到 `server-dist/`。
- Electron package files 与 asar unpack 配置确保子进程可读取 Server 构建产物和生产依赖。
- Electron `ELECTRON_RUN_AS_NODE=1` 启动打包 Node 代码，并以应用 userData 作为工作目录。
- 配置数据库 URL、Redis URL、端口、管理员邮箱；首次成功配置后保存并自动迁移。

## 测试策略

- 使用注入的 fake spawn、health client 和临时配置目录测试 manager 的依赖检查、迁移顺序、端口冲突、启动/停止、自动启动配置和权限文件。
- 单测环境不启动真实 Postgres/Redis；本机集成验收再使用当前本地依赖验证真实 migrations 与 API readiness。
