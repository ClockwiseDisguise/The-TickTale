# 工作区与依赖方向

根目录的 [pnpm 工作区](../../../pnpm-workspace.yaml)把三个应用和九个共享包放在一起。对局状态由主服务持有。浏览器可以复用规则做准备期预览，只有主服务能接收正式指令并提交结算。

## 应用边界

[Web](../../../apps/web/) 通过 HTTP 完成登录、资料和房间入口操作，再通过房间 WebSocket 收发命令、快照与回执。[主服务](../../../apps/server/src/application/)组合账号、房间、规则、模型和持久化能力。它按用户当前身份生成授权快照，所以两位玩家同时收到的内容可能不同。

[语音服务](../../../apps/voice-sfu/)单独转发音频。成员资格和发言范围由主服务确认，媒体会话有独立的连接和释放流程。语音重连期间，对局命令仍走原有连接。部署所需的证书、端口和故障处置见[语音指南](../../guides/operations/PublicVoice.md)。

## 沿一次操作定位代码

| 边界 | 入口与职责 |
| --- | --- |
| 消息进入房间 | [protocol](../../../packages/protocol/src/) 定义信封和数据校验，[communication](../../../packages/communication/src/) 负责连接和传输。 |
| 从座位到规则 | [room](../../../packages/room/src/) 确认操作者和待答问题，[core](../../../packages/core/src/) 推进阶段、结算并记录事实。[characters](../../../packages/characters/src/) 按插件契约提供具体能力。 |
| AI 代替玩家作答 | [content](../../../packages/content/) 提供角色、人设和规则资料，[llm](../../../packages/llm/src/) 组装输入并验证输出。答案仍须通过房间的资格检查。 |
| 身份和长期资料 | [accounts](../../../packages/accounts/src/) 管理账号和会话，[persistence](../../../packages/persistence/src/) 提供本地或外部存储实现。 |

## 哪些数据会留下来

本地开发默认使用 PGlite。独立部署可按[运行指南](../../guides/operations/Runtime.md)配置 PostgreSQL 和 Redis。正在运行的联机房间依赖服务进程，刷新网页后可以重连，服务重启会结束当时的内存对局。正式档案保存已写入的事件和参与信息，线下说书另有存档机制。

入口文件和常用测试见[源码导览](../../reference/platform/README.md)。早期目录草案保存在[历史归档](../../records/archive/design/platform/ProjectStructure.md)。
