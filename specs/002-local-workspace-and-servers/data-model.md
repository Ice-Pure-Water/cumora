# 数据模型

## ServerConnection（客户端本地）

| 字段 | 类型 | 规则 |
|---|---|---|
| id | UUID/string | 本地稳定标识 |
| name | string | 用户可读名称，长度 1–80 |
| mode | `local` / `remote` | Server 部署位置 |
| origin | HTTP(S) origin | 唯一，规范化后比较 |
| createdAt | ISO 时间 | 首次保存时间 |
| lastConnectedAt | ISO 时间或 null | 最近一次成功健康检查时间 |

连接认证 token 以规范化 origin 为隔离键保存；连接目录不包含 token 字段。

## LocalNote（设备本地 IndexedDB）

| 字段 | 类型 | 规则 |
|---|---|---|
| id | UUID | 主键 |
| workspaceId | UUID | 当前设备个人本地空间分区键 |
| title | string | 1–240 字符 |
| body | string | 最多 1 MiB |
| createdAt | ISO 时间 | 创建时间 |
| updatedAt | ISO 时间 | 每次保存更新 |
| serverCopies | 发布副本列表 `{serverOrigin, documentId, publishedRevision, publishedAt}` | 可选，按 Server origin 和本地内容版本去重，最多保留最近 20 条引用 |

Server workspace/company ID 与 `workspaceId` 不可互换。Server 文档是发布时的独立副本；`serverCopies` 不代表双向同步。
