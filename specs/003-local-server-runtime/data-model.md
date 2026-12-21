# 本机 Server 配置模型

本机配置文件位于 Electron userData，文件权限限制为当前 OS 用户。

| 字段 | 类型 | 约束 | 用途 |
|---|---|---|---|
| version | integer | 当前为 1 | 配置格式迁移 |
| databaseUrl | string | PostgreSQL URL | 本机 Server 的持久数据连接 |
| redisUrl | string | Redis URL | 实时事件与缓存连接 |
| port | integer | 1024–65535 | loopback API 端口 |
| adminEmails | string[] | 每项需为有效邮箱 | 首个管理员 allowlist |
| runtimeSecret | string | 随机生成，持久稳定 | 签发和校验 Agent runtime token |
| autoStart | boolean | 默认 true | Desktop 启动时恢复 Server |
| createdAt | ISO 时间 | 必填 | 初始化时间 |

运行态（pid、状态、错误）不作为权威持久配置；进程重启后通过健康检查重新发现。
