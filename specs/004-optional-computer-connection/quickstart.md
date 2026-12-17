# 手工验收：本机 Computer 可选连接

1. 新建或使用一个没有 Computer 的 Server 用户，确认登录后正常进入工作区。
2. 在 Bot 编辑器打开执行位置，确认 Server 托管资源和本地 Computer 按可用资源显示。
3. 用 Electron Desktop 打开“我 → 计算机”，点击“连接这台计算机”。
4. 有健康且可运行 Agent CLI 时，确认 Server 列表出现本机 Computer 且状态在线；初始 Bots 自动分配到它。
5. 模拟没有 Agent 的设备：确认失败在配对前返回，不创建 Computer。
6. 检查另一 Server origin：确认其 token 不传给当前 daemon；切换回匹配 Server 后才恢复 daemon。
7. 让本地 Computer 离线发送一条消息，再重连，确认 inbox 中的消息被 catch-up。
