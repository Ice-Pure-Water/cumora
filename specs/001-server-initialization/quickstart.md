# 手工验收：服务器初始化与连接

## 准备

1. 启动本机 Cumora Server 和 Web 客户端，打开登录页。
2. 使用一个新浏览器用户配置（无 Cumora localStorage）验证首次初始化。
3. 准备一个可访问的 Cumora Server URL 和一个不可访问的测试 URL。

## 本机作为服务器

1. 在初始化页选择“本机作为服务器”。
2. 确认默认地址为本机 API；启动检查。
3. 预期：检查成功后进入登录/注册页，当前 Server 显示为本机。
4. 关闭本机 Server 后重试；预期出现明确错误和重试入口。

## 加入已有服务器

1. 选择“加入已有服务器”，输入有效 HTTPS Server origin。
2. 执行连接检查。
3. 预期：成功后保存连接并显示认证页。
4. 输入无效 URL、带 path/query 的 URL、不可达 URL；预期拒绝保存并保留原连接。

## 切换和本地空间

1. 记录 `cumora.localWorkspaceId.v1` 的值。
2. 从登录页切换到另一台可用 Server。
3. 预期：页面重载；旧认证 token 清除；新 Server 地址生效；本地空间 ID 不变。
4. 使用旧 Server token 访问新 Server 的 `/api/auth/me` 应得到未认证响应。
