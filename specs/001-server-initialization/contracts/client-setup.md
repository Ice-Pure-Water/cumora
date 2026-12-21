# 客户端初始化契约

## 本地持久化

- `cumora.serverUrl`: 当前服务器 API origin（沿用现有约定）。
- `cumora.serverSetup.v1`: `{ mode: "local" | "remote", origin: string, completedAt: string }`。
- `cumora.localWorkspaceId.v1`: UUID 字符串。

## Server 地址

- `local` 模式默认 `http://localhost:5181`，允许用户在本机自托管端口不同时修改。
- `remote` 模式必须为 HTTP(S) origin，不包含 userinfo、path（根路径除外）、query 或 fragment。
- 连接成功条件：`GET {origin}/api/health` 返回 2xx。
- timeout、非 2xx、解析错误或浏览器网络/CORS 错误不得更改现有 Server 配置。

## 成功切换

1. 先完成新 origin 健康检查。
2. 保存 setup 记录和 `cumora.serverUrl`。
3. 清除旧 Server 的认证 token 与认证用户状态。
4. 重载应用，使 API/WS origin 在模块初始化时更新。

## 失败响应

初始化页显示针对用户的错误信息，并允许修改地址或重试。不得把服务器响应中的内部错误细节直接呈现给用户。
