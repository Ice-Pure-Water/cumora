# Cumora 产品领域

定义用户、工作区、服务器与 Bot 执行资源的边界，避免把数据归属、服务管理和模型执行混成一个概念。

## 用户与工作区

**个人本地工作区**：归用户所有、保留在用户本地 Cumora 环境中的工作空间。它独立于用户连接的任何服务器工作区。
_Avoid_: 服务器个人空间

**服务器工作区**：由 Cumora Server 保存和管理、可由授权成员共享知识与协作数据的工作空间。
_Avoid_: 本地工作区

**Cumora Server**：负责用户与服务器管理、服务器工作区和知识库，并在用户端执行能力与服务器能力之间中转信息的服务端。它可以运行在用户本机，也可以运行在远程主机。
_Avoid_: Bot 大脑

**服务器连接**：用户客户端到一个 Cumora Server 的连接关系；服务器运行在本机还是远程，不改变该关系的身份和能力语义。
_Avoid_: 用户角色

## Bot 与执行资源

**Bot 服务**：Bot 的身份、配置、持续触发和运行状态等产品能力；它不等同于具体 Agent Engine 或 Model。
_Avoid_: Agent

**Bot 执行配置**：为单个 Bot 选择的 Agent Engine、执行位置和 Model/Provider 资源。
_Avoid_: Bot 类型

**Computer**：承载 Bot 执行工作的主机资源。Cumora Server 上的 Computer 提供托管执行；配对 Computer 运行在用户本机或其管理的机器上。
_Avoid_: 工作区

**本地执行器**：运行在用户设备或其管理的 Computer 上，承载 Agent Engine、本地工具和本地 Provider 凭据的执行环境。
_Avoid_: 服务器工作区

**Bot 运行位置**：单个 Bot 选择的执行资源位置，当前为服务器托管或用户配对的本地 Computer。它独立于用户初始化时选择的服务器连接方式。
_Avoid_: 安装模式
