# 客户端存储契约

## 服务器连接目录

- 多连接目录保存每台 Server 的名称、模式、origin 和时间戳。
- 活动 origin 单独持久化；旧 `cumora.serverUrl` 由活动连接派生以兼容当前 API client。
- token storage key 包含规范化 origin 的不可逆摘要。切换 Server 时只读取目标 origin 的 token。

## 本地笔记

- CRUD 只访问 IndexedDB `notes` object store。
- 记录必须带当前 `workspaceId`，列表查询必须按该 ID 过滤。
- 网络断开不改变 CRUD 结果。
- 笔记 CRUD 不调用 Server API、不上传附件、不写入 server workspace。
- 仅在用户显式发布时调用 Server 文档 API；发布动作创建独立的协作文档快照，并在本地记录对应 Server origin 和 document ID。
- 后续本地编辑不会自动发送；需要用户再次显式发布新的快照。
