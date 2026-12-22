# 工程导览

[对局架构与维护指南](GameArchitecture.md)按应用、核心引擎、命令时序和角色扩展说明模块关系。工坊、房间与语音的本地测量和复测步骤见[性能与可靠性验证](../../records/validation/release/runtime-20261222.md)。

服务端源码按接口、应用逻辑和基础设施分层。按目录查找业务与测试，见[服务端目录导航](../../../apps/server/README.md)。

普通房间的一次操作从 Web 发出，经 HTTP 或 WebSocket 进入服务端。服务端校验操作者，由房间管理器处理成员和准备状态；开局后，对局会话调用规则引擎，再按查看者返回可见结果。[通信与说书人接入](CommunicationAndStorytellerDevelopment.md)

| 要查的行为 | 源码入口 |
| --- | --- |
| 启动服务、装配应用与网络端口 | [启动入口](../../../apps/server/src/main.ts) · [服务端组合](../../../apps/server/src/server.ts) · [应用层](../../../apps/server/src/application/create-application.ts) |
| 网页发送什么命令，协议允许哪些字段 | [房间适配器](../../../apps/web/src/features/game/adapter/createRemoteAdapter.ts) · [协议包](../../../packages/protocol/src/) · [WebSocket 网关](../../../packages/communication/src/ws.ts) |
| 建房、成员、说书人转交、开局 | [房间管理器](../../../packages/room/src/room-manager.ts) · [对局会话](../../../packages/room/src/game-session.ts) |
| 阶段推进、角色能力与规则裁决 | [核心引擎](../../../packages/core/src/engine/) · [角色注册表](../../../packages/characters/src/registry.ts) · [可信插件契约](TrustedPluginArchitecture.md) |
| 哪些事实入日志、谁能看到 | [日志模型](Logging.md) · [事件契约](../../../packages/core/src/journal/) · [服务端视图映射](../../../apps/server/src/application/rooms/view-mapper.ts) |
| 账号、持久存储与重连 | [账号包](../../../packages/accounts/src/) · [存储适配](../../../packages/persistence/src/) · [生命周期与迁移边界](../../guides/operations/Runtime.md#生命周期与迁移边界) |
| 谁能注册、准入插件契约与后台启停 | [注册准入插件契约与启停接口](RegistrationAdmission.md) · [操作指南](../../guides/operations/RegistrationAdmission.md) |
| AI 玩家、AI 说书人与模型请求 | [按调用职责查源码](../ai/README.md) |

## 设计背景

[核心架构草案](../../design/engine/Architecture.md)解释夜晚顺序、白天事件和死亡结算为什么分开处理。[工程结构设计](../../design/platform/ProjectStructure.md)保留长期目录规划和带日期的实施补记；查找现有模块时从上表进入。
