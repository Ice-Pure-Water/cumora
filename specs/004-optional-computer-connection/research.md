# 现状调研

- `App.tsx` 原先用 Free tier + 无 paired Computer 显示阻断式 `Onboarding`；本次已移除此 gate。
- `ComputerKind` 实际包含 `cloud/local/vps`，managed pod 只允许 paid cloud/unassigned host；本地/VPS 走 BYOA daemon。
- `scheduler.ts` 对离线 BYOA 的 `message.new` 返回 durable defer；消息仍在数据库 inbox，daemon 重连后 catch-up，不创建 Server Pod。
- `ComputerManager` 启动桌面打包的 `agent-cli/dist/cli.js`，独立保存 OS login/autostart 状态和 active Server；daemon 的设备凭据仍在其本地配置文件。
- `--check-engines` 只做 PATH、版本和运行安全检查，不调用 Model Provider；Provider 登录仍由用户完成。
- 一键连接 UI 位于计算机管理页；PWA 继续显示手动命令，因为浏览器安全模型不允许启动进程。

## 决策

延续现有 Server durable inbox / BYOA daemon 设计，不新增 Bot task queue。Computer 是可选算力资源；Server 工作区和 Bot 状态始终属于当前 Server。
