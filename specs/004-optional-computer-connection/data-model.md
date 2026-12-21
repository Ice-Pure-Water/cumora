# 资源模型

## Computer

由当前 Server 管理的 Bot 执行主机。`cloud` 表示服务器托管执行；`local`/`vps` 表示用户配对 Computer。每台记录只属于一个 workspace/Server company。

## Bot execution assignment

每个 Bot 持有一个 `computerId`（Server/Computer）及与该 host 兼容的 Agent Engine / Model 配置。该指派不改变 Bot 身份、工作区、durable inbox 或服务器端任务状态。

## 本机 daemon settings

设备本地保存配对 Server origin、Computer ID 和 daemon credential；桌面 manager 另保存自动启动偏好。Server origin 改变时，manager 只启动匹配当前 Server 的 paired daemon。
