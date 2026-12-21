# 实施任务：本机 Cumora Server 生命周期

## Phase 1：Server 构建产物与监听边界

**验收**：打包构建可包含 Server 运行代码；默认部署行为不变；本机模式可指定 loopback 和独立数据目录。

- [X] T001 [P] 在 `server/src/env.ts`、`server/src/index.ts`、`server/src/storage.ts` 增加可选 HOST / 上传目录配置，并保持默认环境兼容。
- [X] T002 在 `server/tsconfig.build.json`、`package.json` 和 `package.json` 的 electron-builder `files/asarUnpack` 中配置 server-dist 构建与打包。
- [X] T003 在 `server/src/__tests__/server-host-config.test.ts` 验证默认 host、loopback host 和上传目录解析。

## Phase 2：本机 Server manager（US1/US2）

**验收**：依赖检查、迁移、启动、健康检查、停止和重启按契约执行；故障不误报健康且不影响外部进程。

- [X] T004 [P] 在 `electron/local-server.test.cjs` 先覆盖配置权限、DB/Redis 探测、迁移顺序、端口冲突、启动/停止和恢复。
- [X] T005 在 `electron/local-server.cjs` 实现 userData 配置、依赖检查、迁移 runner、API runner、readiness、状态和有序停止。
- [X] T006 在 `electron/preload.cjs` 与 `src/lib/runtime.ts` 暴露并类型化受限的 server status/start/stop/restart IPC。
- [X] T007 在 `electron/main.cjs` 注册 sender 校验、自动启动和退出清理；隐藏窗口保持进程运行。

## Phase 3：用户初始化与诊断（US1/US2）

**验收**：桌面用户可输入本机依赖配置并启动 Server；PWA 明确说明需手动启动后连接。

- [X] T008 在 `src/components/ServerSetupScreen.tsx` 增加桌面本机 Server 配置和状态控制，保留浏览器已有 Server 连接路径。
- [X] T009 在 `src/locales/en.ts` 与 `src/locales/zh-CN.ts` 增加依赖、迁移、端口和启动失败文案。
- [X] T010 在 `README.md` 与 `specs/003-local-server-runtime/quickstart.md` 记录依赖准备、自动启动语义和诊断流程。

## Phase 4：集成验收（US1/US2）

- [X] T011 在 `server/src/__integration__/local-server-runtime.test.ts` 使用隔离 Postgres/Redis 验证迁移和健康启动顺序。
- [X] T012 执行 focused tests、完整 `npm test`、完整 `npm run test:integration`、typecheck、lint、server build 和生产构建；修复本次变更引入的失败。
- [X] T013 在 `src/desktop/MeView.tsx` 提供本机 Server 状态、启动/停止/重启和自动启动设置，并在 `src/locales/en.ts`、`src/locales/zh-CN.ts` 增加文案。
- [X] T014 使用 electron-builder `--dir` 验证 Server 产物、依赖与本机启动 bridge 能正确进入桌面包。

## Phase 5：本机依赖接管（US1）

**验收**：macOS 用户启用 Homebrew 选项后，缺少服务可以自动安装/启动，且数据库缺失时自动创建；不自动升级/卸载现有服务。

- [X] T015 在 `electron/local-server.cjs` 实现可选 Homebrew Postgres/Redis 安装、服务启动和本地数据库创建。
- [X] T016 在 `server/src/__tests__/electron-local-server.test.ts` 覆盖依赖探测失败触发、取消安装、安装后再次探测和数据库创建错误。
- [X] T017 更新 `specs/003-local-server-runtime/spec.md`、`plan.md` 和 `README.md` 说明 macOS 自动依赖安装及 Windows/Linux 前置依赖边界。

## Phase 6：分步依赖配置与远程服务（US1）

**验收**：桌面用户可逐项填写并检测 PostgreSQL 与 Redis 地址；已存在的本机或远程服务能复用；缺少数据库可单独创建；只对本机缺少的依赖提供平台支持范围内的安装。

- [X] T018 更新 `spec.md`、`plan.md` 和 `README.md`，记录远程依赖连接、安装边界及分步初始化流程。
- [X] T019 在 `src/components/ServerSetupScreen.tsx` 提供一键本机部署和 PostgreSQL、Redis、Server 分步设置；仅为不可达本机依赖显示安装操作。
- [X] T020 在 Electron Server manager 和 `server/src/__tests__/electron-local-server.test.ts` 支持并覆盖远程依赖地址校验与本机安装边界。
