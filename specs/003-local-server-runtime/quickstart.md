# 本机 Server 验收

## 单元场景

- Postgres/Redis 不可达：manager 返回准确依赖错误，不启动迁移或 API 子进程；远程地址不可达时不提供本机安装操作。
- 分步设置分别检测 PostgreSQL、Redis；确认的远程地址可供本机 Server 使用，已连接但缺数据库时仅创建数据库。
- migration 子进程失败：API 子进程未启动。
- 端口冲突：当前外部进程仍存活，manager 返回冲突状态。
- 健康检查成功：状态变为 running；stop 后子进程被回收。
- autoStart 开启：读取 userData 配置后按 migration→API 顺序启动。
- 保存配置后重启 manager：runtime secret、数据库和端口不变。

## 本机集成

1. 使用测试数据库与 Redis（可放在本机或各自可达的测试机器），在 Cumora Desktop 选择“本机作为服务器”。
2. 先运行一键设置，确认已有服务会复用；再选择分步设置，分别输入并检测 PostgreSQL 和 Redis 地址。
3. 用一个尚不存在的数据库名检测 PostgreSQL，确认可以单独创建数据库后继续到 Redis 步骤。
4. 填写管理员邮箱并启动 Server，预期健康检查成功，客户端连接 `http://127.0.0.1:<port>` 并可注册管理员账号。
5. 退出应用，再启动；若自动启动开启，Server 与相同数据库恢复。
6. 检查 `127.0.0.1` 可访问且局域网网卡地址无法访问。
7. 让迁移失败或端口被占用，确认 UI 明确显示错误并且外部进程未被结束。
