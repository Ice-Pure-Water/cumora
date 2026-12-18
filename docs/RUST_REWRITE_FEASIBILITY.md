# Cumora 全项目 Rust 重构可行性

## 结论

**技术上可行，但不是把 TypeScript 换成 Rust 的局部重构，而是一次覆盖服务端、Web UI、桌面壳、移动端和执行器的长期产品重写。** 当前仓库没有 `Cargo.toml` 或 `.rs` 文件，所有 Rust 基础设施、构建链和发布链都要从零建立。

如果“整个项目”表示所有一方业务逻辑最终都采用 Rust，目标可以实现；如果表示仓库里不再出现 TypeScript、JavaScript、Swift、Java、SQL、YAML、HTML/CSS 或平台配置，则不现实也没有必要。浏览器、应用商店、容器编排和数据库本来就要求这些平台格式。Rust 可覆盖业务逻辑，平台仍需要 WebAssembly/DOM 绑定、原生桥接或部署配置。

建议采用**新旧实现并行、按接口逐步替换**的迁移方式。第一阶段重写 Cumora Server 主进程并保持 HTTP、WebSocket、数据库和 Computer 协议兼容；前端 Rust 化、Electron 替换、移动端和 Worker 迁移分阶段决策。不要一次性删掉当前 Node Server，也不要重建数据库。

## 当前项目范围

下表按当前 `0.18.11` checkout 统计，代码量是规模参考，不等于移植工期。

| 区域 | 现状 | Rust 可行性 |
|---|---|---|
| Server 业务代码 | 约 167 个生产 TS 文件、7.7 万行；含测试共 407 个文件、12.7 万行 | 可完整重写，工作量最高的一块 |
| Web/PWA 前端 | React/TypeScript，174 个文件、约 5.1 万行 | 可用 Rust → WebAssembly 框架重写，但属于 UI 框架迁移 |
| Electron 桌面壳 | 7 个 JS/CJS 文件、约 3.5 千行；管理本机 Server、Computer、IPC、更新、托盘和窗口 | Rust 无法直接替换 Electron 主进程；需换 Tauri 等桌面运行壳 |
| BYOA Computer daemon | npm 包入口约 36 行；实际 daemon 是 Server 源码内约 5.2 千行 TypeScript，打包到 npm CLI | 可重写为跨平台 Rust CLI，但需保持运行协议和本机执行行为 |
| FUSE Agent workspace | Go，8 个源文件、约 1.9 千行，依赖 Linux FUSE 和系统调用 | 可移植到 Rust，但需重新验收挂载、权限和容器能力 |
| Cloudflare Workers | 5 个 TypeScript 源文件、约 1.2 千行，分别处理入站邮件与 R2/CDN 请求 | 可编译为 Rust/Wasm，但受 Worker runtime binding 和部署方式约束，可独立迁移 |
| iOS/Android | Capacitor UI 加 Swift/Java 原生桥接 | 可用 Rust 重写共享业务层；系统权限、推送、签名和原生构建仍需要平台桥接/配置 |
| Marketing website | 静态 HTML、CSS、图片和字体 | 没有必须迁移到 Rust 的业务逻辑，资源应保留原格式 |

关键规模：`server/src/api/router.ts` 约 7.4 千行，`agents/turn.ts` 约 3.7 千行，`agents/scheduler.ts` 约 1.3 千行，`db/migrate.ts` 约 3.1 千行。当前有 167 个 Server 单元测试文件、70 个集成测试文件；最近一次运行报告 1,815 个单测中 1,808 通过、7 跳过，集成套件 461 项中 455 通过、6 跳过。

仓库依赖边界也很明确：Server 使用 Express、`pg`、ioredis、`ws` 和 OpenAI SDK；前端使用 React、Tiptap、Yjs、Capacitor；Agent 镜像由 Server 通过 `kubectl` 调度；FUSE helper 使用 Go。项目没有 Rust crate 或 Cargo workspace。

## 哪些可以用 Rust 重写

### 1. Cumora Server 主进程：可以，适合作为第一阶段

HTTP 路由、认证、成员/邀请、Bot 配置、对话、文件、搜索、Board、Calendar、管理接口、后台调度和 WebSocket 服务都可以由 Rust 实现。常见候选技术包括 Tokio + Axum、SQLx/Postgres、Redis 客户端和 Tokio WebSocket。现有 Docker 部署也可换成 Rust 二进制镜像。

更重要的是保持现有接口：桌面端和 Web 的请求集中在 `src/api/client.ts`，Computer/runtime 另有请求协议，WebSocket 类型在 `WsEvent` 中。服务端 API 当前没有生成式 OpenAPI；`docs/API.md` 明确 TypeScript 类型是主要接口定义。因此开始迁移前，应先把 HTTP、WebSocket、认证、错误码、分页和 runtime payload 固化成语言无关的契约与样例。

### 2. Agent 调度与 LLM turn：可以，但风险最高

Scheduler、turn orchestration、重试、幂等、取消、流式模型响应、工具调用、Redis fan-out 和 PostgreSQL transactional outbox 都能在 Rust 中实现。难点在于行为时序和故障语义：重复投递不能生成重复消息，Redis 故障不能丢数据库事务，流式响应需保持 tool-call 状态，Agent 被撤销/移租户后旧 runtime token 必须立即失效。

现有实现把这些逻辑分布在 `scheduler.ts`、`turn.ts`、`inbox-triage.ts`、`runtime/*` 和 `realtime-outbox.ts`。移植时不能只验证正常消息回复，还要按现有集成用例覆盖并发邀请/移除、重试、断连、SSE wake、租户隔离和 outbox 顺序。

### 3. BYOA Computer daemon：可以

daemon 主要通过 HTTP、SSE、子进程和本地配置文件工作，Rust 能提供跨平台 CLI。需要保持以下兼容：`--pair` / `--server`、设备 token、心跳、wake/steer 流、runtime JWT、每个 Bot 的会话恢复、日志、服务安装/升级、Engine CLI 调用约束，以及当前 `~/.cumora/computer.json` 等配置的读取与升级。

这不是移植 36 行的 `agent-cli/src/cli.ts`；发布包在 `agent-cli/build.mjs` 中把 `server/src/agents/computer/daemon.ts` 打包进 CLI，daemon 本体约 5.2 千行。

### 4. Go FUSE helper：可以

`agent-fuse` 规模较小，Rust 有 Linux FUSE crate 可供实现。它属于 Agent Pod 文件系统协议的一部分，移植时要按挂载时序、权限/能力、错误恢复、文件 rename/write 语义和容器 seccomp/AppArmor 逐项验收。只要托管 Kubernetes Agent 仍是支持范围，就不能把它当作纯粹的语言替换。

## 哪些需要换运行平台或保留非 Rust 层

### Web/PWA 前端：可 Rust 化，但需要完整 UI 重写

浏览器端可采用 Dioxus/Leptos 等 Rust → WebAssembly 框架。现有 React 不是可机械转换的业务层：聊天、虚拟列表、Tiptap/ProseMirror 编辑器、Yjs 同步、Markdown/代码/图表渲染、通知和移动手势都要重做或建立 JavaScript interop。HTML、CSS、图片、字体仍然是浏览器资源格式；Rust/Wasm 最终也必须通过浏览器 DOM 和 Web API 工作。

因此“前端改 Rust”能实现，但它属于视觉与交互全面重建，不是后端迁移的顺带工作。应先挑聊天消息、编辑器、离线同步等代表性垂直切片做原型，再确定框架和发布策略。

### Electron：不能保留现有 Electron 运行时同时做到主进程全 Rust

`electron/main.cjs` 依赖 Electron/Node API，注册窗口、托盘、IPC、协议、更新、Loopback auth、LocalServerManager 和 ComputerManager。可选路径是保留 Electron（Rust Server 与 JS 桌面壳并存），或用 Tauri 替换 Electron 并把本机进程管理迁入 Rust。后一种是桌面平台迁移，需要重新验证自动更新、系统托盘、深链、权限和本机 Server 生命周期。

### iOS / Android：可以共享 Rust 核心，原生接缝仍在

Rust 可以通过 UniFFI、C ABI 或 Tauri mobile 承载共享业务逻辑，但 APNs/FCM 注册、应用生命周期、权限提示、签名和 App Store/Play 打包仍需要 Apple/Android 平台工程配置，必要时保留少量 Swift/Java 桥接。不能把平台清单和签名工具链“改写成 Rust”。

### Cloudflare Workers：技术上可移植，单独决策

`email-gate` 和 `r2-gate` 是独立部署的 Worker，不是 Cumora Server 进程的一部分。Rust/Wasm 可作为候选，但要重新处理 Cloudflare 的邮件、R2、环境变量、请求限制和本地测试接口。它们是可选外部集成，优先级低于 Server 主进程和 Computer daemon。

## 不需要“改成 Rust”的内容

- PostgreSQL migration 是版本化 SQL，并由不可变 checksum 管理。Rust Server 应继续执行现有 SQL migration，不能编辑旧 migration 或重建 schema；只有新版本才追加新 migration。
- Docker Compose、Kubernetes、Caddy、GitHub Actions、Xcode/Gradle manifests、`.env`、`Cargo.toml` 本身、OpenAPI/JSON 协议文件、HTML/CSS、图片字体和文档继续使用其平台格式。
- PostgreSQL、Redis、LLM Provider、Resend、Cloudflare、APNs/FCM 是外部系统；Rust 只能替换 Cumora 侧调用实现，不能把这些服务本身重写成 Rust。
- 若“整个项目 Rust”定义为仓库里一个非 Rust 文件都不保留，这个目标没有工程收益，也无法替代浏览器、App Store、数据库和容器平台所要求的资源/配置格式。

## 主要迁移风险

1. **协议漂移**：没有完整 OpenAPI；`/api` 与 `/runtime` 有不同认证方式，WebSocket 事件还带租户/收件人约束。需先列出端点、payload、错误状态和事件顺序。
2. **数据库兼容**：迁移账本和 checksum 不可变，已部署用户数据要保留。Rust 版必须复用现有表、索引、事务边界和 SQL migration。
3. **Agent 运行时语义**：`turn.ts` 与 `scheduler.ts` 处理 durable inbox、重试、流、tool-call、token/cost ledger 和 Computer 离线。功能正确比语言性能更关键。
4. **两个实现共用数据库**：迁移期间旧 Node 与新 Rust 不能同时拥有同一写路径或同时运行后台 scheduler；每个路由/worker 必须有唯一 owner，切换要可回滚。
5. **桌面/移动发行**：Rust Server 的 Docker 镜像不自动替换 Electron、PWA、iOS 或 Android；若决定全项目 Rust，需要独立做桌面壳和移动端迁移计划。
6. **Rust 并不会消除外部依赖**：模型 API、推送、邮件、对象存储、Kubernetes 等依然是可选或必需的运行环境。

## 建议的全项目迁移路线

1. **协议冻结**：为 REST、WebSocket、Computer/runtime、错误和幂等语义建立 OpenAPI/JSON Schema 与黄金 payload。现有 TypeScript client 作为对照，不改数据库 schema。
2. **Rust Server 骨架**：新建 Rust workspace，先实现配置、health/readiness、数据库连接、原 SQL migration runner 和 Docker Compose；以兼容测试连接现有客户端。
3. **身份与 Server 成员域**：移植密码 hash 验证、session、Owner bootstrap、Server 邀请和 single-server mode；确保旧账号可登录、同一个 Server scope 不丢历史。
4. **同步与内容接口**：按对话/参与者、Board、Docs、Calendar、附件和 Admin 接口分片替换；每一片只由 Node 或 Rust 一个实现写入。
5. **实时与任务运行时**：移植 Redis outbox、WebSocket、Scheduler、Agent turn/stream、runtime JWT、Computer 管理及可选 Kubernetes orchestration。这是项目主要技术风险和工期集中区。
6. **Computer CLI 和 FUSE**：稳定 Server/runtime 接口后，独立发布 Rust daemon；再根据托管 Agent 的产品需求决定 Go FUSE 是否同阶段移植。
7. **前端与平台壳**：如果仍要求整个产品 Rust，选择 Dioxus/Leptos 等做 Web/Wasm 原型，再决定 Tauri 桌面和移动端共享 Rust 核心/原生桥接。不能把这部分视为 Server 重写的附属任务。
8. **Workers 和收尾**：只有仍需要 Cloudflare email/R2 gate 时再移植 Rust/Wasm；完成跨平台构建、更新/回滚、API/WS parity 后逐步移除 Node/Go 运行实现。

## 可行性判断与工期数量级

- **只重写 Server 后端**：高可行，接口和数据层可保留；仍是多季度的大型迁移，Agent runtime 与实时语义决定主要风险。
- **Server + BYOA daemon + FUSE**：可行，但需要跨平台二进制发布和 Linux FUSE 验收。
- **整个产品（含 UI、Electron、iOS/Android）都转 Rust**：技术上可行，属于多个平台的重建项目，工作量和体验回归风险显著高于 Server 重写。应先完成协议冻结和 1–2 个代表性 UI 原型，再给出可信排期。
- **严格要求所有文件都是 Rust**：不建议也没有实际可行意义；SQL、YAML、HTML/CSS、平台签名/清单、资源文件和第三方接口仍必须按各自生态格式存在。

按当前代码规模作**早期数量级估算**：只做 Server 与 BYOA daemon 的行为等价迁移，预计需要数个工程师月到一年左右的团队工作；若同时重建 React UI、Electron 壳和 iOS/Android 客户端，应按一年以上的跨平台项目规划。这个范围还未包含完整 API 清点、UI 原型验证和逐项迁移拆分，不应当作交付承诺。

## 一手源码依据

- 架构和部署：[`README.md`](../README.md)、[`server/docker/cumora-server.Dockerfile`](../server/docker/cumora-server.Dockerfile)、[`server/k8s/gke.md`](../server/k8s/gke.md)
- Server 启动和后台任务：[`server/src/index.ts`](../server/src/index.ts)、[`server/src/agents/scheduler.ts`](../server/src/agents/scheduler.ts)
- HTTP/WebSocket 与 DB contract：[`server/src/api/router.ts`](../server/src/api/router.ts)、[`src/api/client.ts`](../src/api/client.ts)、[`docs/API.md`](./API.md)
- Turn、Computer/runtime：[`server/src/agents/turn.ts`](../server/src/agents/turn.ts)、[`server/src/agents/computer/daemon.ts`](../server/src/agents/computer/daemon.ts)、[`server/src/agents/runtime/server.ts`](../server/src/agents/runtime/server.ts)
- Migration 兼容：[`server/src/db/migrate.ts`](../server/src/db/migrate.ts)、[`server/src/db/migrations/manifest.ts`](../server/src/db/migrations/manifest.ts)
- UI 与编辑器：[`src/main.tsx`](../src/main.tsx)、[`src/components/DocumentEditor.tsx`](../src/components/DocumentEditor.tsx)、[`src/lib/yjsSession.ts`](../src/lib/yjsSession.ts)
- Desktop、Agent CLI、FUSE 与 Workers：[`electron/main.cjs`](../electron/main.cjs)、[`electron/local-server.cjs`](../electron/local-server.cjs)、[`agent-cli/src/cli.ts`](../agent-cli/src/cli.ts)、[`agent-cli/build.mjs`](../agent-cli/build.mjs)、[`agent-fuse/go.mod`](../agent-fuse/go.mod)、[`workers/email-gate/src/index.ts`](../workers/email-gate/src/index.ts)、[`workers/r2-gate/src/index.ts`](../workers/r2-gate/src/index.ts)
- Native wrappers：[`ios/App/App/MainViewController.swift`](../ios/App/App/MainViewController.swift)、[`android/app/src/main/java/io/cumora/app/MainActivity.java`](../android/app/src/main/java/io/cumora/app/MainActivity.java)
