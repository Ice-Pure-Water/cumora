# 手工验收：本机 Computer 可选连接

1. 新建或使用一个没有 Computer 的 Server 用户，确认登录后正常进入工作区。
2. 在 Bot 编辑器打开执行位置，确认 Server 托管资源和本地 Computer 按可用资源显示。
3. 用 Electron Desktop 打开“我 → 计算机”，点击“连接这台计算机”。
4. 有健康且可运行 Agent CLI 时，确认 Server 列表出现本机 Computer 且状态在线；初始 Bots 自动分配到它，并确认已安装对应平台的 OS 监督服务。
5. 退出 Cumora Desktop，确认 Computer daemon 仍在线；重启机器并登录后，确认服务自动恢复，daemon 崩溃后确认监督服务重新拉起。
6. 在桌面端停止服务后确认状态变为离线；再次启动时确认已安装并启动服务。切换到其他 Server 时确认旧 Server 的 daemon 停止。
7. 模拟没有 Agent 的设备：确认失败在配对前返回，不创建 Computer。
8. 检查另一 Server origin：确认其 token 不传给当前 daemon；切换回匹配 Server 后才恢复 daemon。
9. 让本地 Computer 离线发送一条消息，再重连，确认 inbox 中的消息被 catch-up。
10. 为 BYOA Agent 准备一个 due calendar event 或 active Kanban card，确认 idle scheduler 从 Server 发出定时 wake，daemon 使用本地 fast model 分类、再用本地主 Engine 执行。
11. 检查 `llm_calls`：BYOA agenda 分类记为该 Computer 的 `purpose=agenda`；同一 scheduled check 不应产生 Server agenda Model 调用。再用 managed Agent 验证仍使用 Server Model classifier。
12. 临时让 BYOA Computer 离线跨过一次 idle tick，随后恢复连接，确认后续 Server tick 可重发 agenda check；新到消息仍由 inbox catch-up 恢复。
13. 实施 Rust daemon 时按 `rust-port.md` 的 endpoint、字段、retry 和 claim contract 验收。
