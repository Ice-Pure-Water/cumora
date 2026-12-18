# 自托管 Server 的副本与高可用边界

## 当前支持范围

Docker Compose 和 Helm chart 默认部署一个 Server replica。单 replica 是当前正式支持的自托管形态。把 `replicaCount` 增大并不自动构成完整的高可用部署；需要满足下列共享依赖并验证后台任务的唯一 owner。

## 多副本共享依赖

所有 Server replica 必须使用同一 PostgreSQL、Redis、`AGENT_RUNTIME_SECRET`、管理员 allowlist 和公开 URL。上传使用本地磁盘时，所有 replica 必须看到同一个共享文件系统；否则应使用同一 R2/S3 bucket 和一致的 `R2_PUBLIC_BASE`。不能让每个 Pod 使用独立 `emptyDir` 存放上传数据。

Migration 必须在新 Server replica 接流量前完成。Compose 使用一次性 migration service；Kubernetes 部署应单独运行 migration Job，再 rollout 应用 replica。

## 后台任务 owner

应用内后台任务并非全部支持多个副本同时运行。部署者应以 [`server/k8s/gke.md`](../server/k8s/gke.md) 中的后台任务 ownership 表和当前实现为准。当前主要边界如下：

| 工作 | 多副本行为 | 运行要求 |
|---|---|---|
| PostgreSQL realtime outbox | `SKIP LOCKED` lease，支持多 worker | 所有副本共用同一数据库 |
| wake retry | Redis 原子 claim | 所有副本共用同一 Redis |
| background scanner | PostgreSQL advisory lock 选一个 tick owner | 所有副本共用同一数据库 |
| BYOA agenda scheduler | PostgreSQL advisory lock 选一个 tick owner；按 cursor 分页调度 | 所有副本共用同一数据库；Redis wake bus 共享 |
| managed idle scheduler | 当前每副本可能执行相同分类和唤醒 | 多副本部署需除一个副本外设置 `ENABLE_IDLE=false`，除非改用已验证的唯一调度 owner |
| FUSE pressure monitor | 多副本可能重复发告警 | 只在一个副本启用，或在实施 cluster-wide claim 后再扩展 |
| finished pod GC / offline computer sweep | 操作可重复，但可能重复扫描 | 评估 API/Kubernetes 负载后再扩容 |

## 可行的 HA 形态

1. 至少两个无状态 Server replica，使用滚动升级和 readiness gate。
2. 高可用 PostgreSQL，所有副本共享同一数据库和 migration ledger。
3. 高可用 Redis，保留 wake/pubsub 所需功能并使用共享连接配置。
4. S3/R2 或支持多节点读写的共享卷存储上传文件。
5. 稳定且一致的 runtime secret、公开 origin、OAuth 回调、CORS 和 Computer runtime URL。
6. 单独运行 migration Job；确认唯一运行的 schedule owner，并将无分布式 claim 的循环任务固定在一个副本。
7. 验证 rolling restart、Redis 故障、数据库 failover、outbox replay、Computer wake、duplicate scheduler suppression、上传读回和备份恢复。

以上是运维要求和现状边界，不代表本仓库已经交付完整 HA 支持。当前自托管发布的推荐配置仍为单 replica；扩成多副本前需完成目标数据库、Redis、存储和后台任务的真实故障演练。
