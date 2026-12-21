# Electron 本机 Server bridge

## Renderer → main

- `server:status` → `{ mode: 'unsupported' | 'stopped' | 'starting' | 'running' | 'failed', origin?: string, detail?: string }`
- `server:start(config)` → `{ ok: true, origin, autoStart }` 或 `{ ok: false, code, detail }`
- `server:stop` → `{ ok: true }` 或 `{ ok: false, code }`
- `server:restart` → 与 start 相同的结果
- `server:start-saved(force)` → 使用受限保存在 userData 的配置启动或恢复本机 Server
- `server:set-auto-start(enabled)` → 持久化是否在 Cumora Desktop 启动时恢复 Server

Main MUST 验证调用来自主窗口 renderer；仅接受预期字段，限制数据库和 Redis URL 的协议，所有监听地址固定 loopback。

## Server 子进程顺序

1. 校验配置文件和本地 URL。
2. 检查 Postgres 和 Redis 可达。
3. 运行 `server-dist/migrate-bin.js` 并要求退出码 0。
4. 启动 `server-dist/index.js`，设置 loopback host、port、稳定密钥、管理员 allowlist 和 userData 上传目录。
5. 轮询 `/api/health`；成功才返回 `running`。
6. 任一步失败时终止本次创建的子进程、保留配置，向 renderer 返回可读错误。
