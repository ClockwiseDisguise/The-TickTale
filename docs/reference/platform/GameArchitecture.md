# 工程架构与源码导航

从一次“发牌后等待玩家选人”看分工。浏览器提交开局配置，主服务确认说书人和房间版本，房间会话运行规则。引擎提出问题后可以等待数分钟。期间其他人只能读取各自获准的状态，答题者可以唤醒原操作。选择结果、实际收到的消息和最终公开的事实可能在三个不同时间出现。

## 从问题找到入口

| 要追查的现象 | 先读的实现 | 对应契约 |
| --- | --- | --- |
| 网页连接、回执、断线或看不到待答问题 | [联机适配器](../../../apps/web/src/features/game/adapter/createRemoteAdapter.ts) → [网络客户端](../../../apps/web/src/shared/network.ts) → [WS 网关](../../../packages/communication/src/ws.ts) | [通信与主持](CommunicationAndStorytellerDevelopment.md) |
| 登录、注册、好友或权限 | [HTTP 路由](../../../apps/server/src/interfaces/http/routes/) → [账号服务装配](../../../apps/server/src/infrastructure/account-container.ts) → [账号域](../../../packages/accounts/src/) | [准入契约](RegistrationAdmission.md) · [好友界面](../ui/friends.md) |
| 能进房但不能操作 | [房间管理器](../../../packages/room/src/room-manager.ts) → [房间职务](../../../packages/room/src/lobby.ts) → [会话](../../../packages/room/src/game-session.ts) | [房间与命令](CommunicationAndStorytellerDevelopment.md) |
| 行动顺序、生死或能力问题 | [引擎入口](../../../packages/core/src/engine/game-engine.ts) → [阶段循环](../../../packages/core/src/engine/game-loop.ts) → [注册表](../../../packages/characters/src/registry.ts) | [引擎架构](../../design/engine/Architecture.md) · [可信插件](TrustedPluginArchitecture.md) |
| 谁收到信息、为何暂时看不到死讯 | [领域事件](../../../packages/core/src/journal/) → [送达索引](../../../packages/room/src/session/journal.ts) → [视图映射](../../../apps/server/src/application/rooms/view-mapper.ts) | [Journal](Logging.md) · [日志文案](../../guides/development/journal-copy.md) |
| 重启后能否找回、战绩为何没增加 | [记录器](../../../apps/server/src/application/records/) → [仓储](../../../packages/persistence/src/postgres/repositories/) | [存档、档案和战绩](archives.md) |
| 语音、部署、环境或数据迁移 | [主服务](../../../apps/server/src/server.ts) · [媒体转发](../../../apps/voice-sfu/src/table.ts) · [配置解析](../../../apps/server/src/infrastructure/env.ts) | [语音](../../guides/operations/PublicVoice.md) · [运行与发布](../../guides/operations/Runtime.md) |

## 三个应用和九个共享包

[pnpm 工作区](../../../pnpm-workspace.yaml)收录 `apps/*` 和 `packages/*`。图中实线表示主要包依赖，虚线表示跨进程通信。协议负责约束数据，HTTP 处理器和 WS 网关分别调用应用端口。

```mermaid
flowchart LR
    Web["apps/web"] -. "HTTP、/ws、/ws/voice" .-> Server["apps/server"]
    Web -. "WebRTC 音频" .-> SFU["apps/voice-sfu"]
    Server -. "内部控制连接" .-> SFU
    Web --> Protocol["protocol"]
    Web --> Core["core"]
    Web --> Characters["characters"]
    Web --> Content["content"]
    SFU --> Protocol
    Server --> Transport["communication"]
    Transport --> Protocol
    Protocol --> Core
    Server --> Accounts["accounts"]
    Accounts --> Core
    Server --> Room["room"]
    Room --> Core
    Server --> Characters
    Characters --> Core
    Characters --> Content
    Server --> LLM["llm"]
    LLM --> Content
    LLM --> Core
    Server --> DB["persistence"]
    DB --> Accounts
    DB --> Core
```

按各包 `package.json` 的 `dependencies` 列出全部**内部直接依赖**，省略第三方库、开发依赖和传递依赖。

| 单元 | 内部直接依赖 | 维护边界 |
| --- | --- | --- |
| [web](../../../apps/web/package.json) | characters、content、core、protocol | React 工作台、本地预设、规则预览、公开资料、网络和浏览器设备。正式状态以服务端授权响应为准 |
| [server](../../../apps/server/package.json) | 下列全部九个包 | 组合根，装配存储、认证、房间、模型、语音控制、投影和清理任务 |
| [voice-sfu](../../../apps/voice-sfu/package.json) | protocol | mediasoup 路由、收发传输和音频转发。成员资格由主服务判断 |
| [core](../../../packages/core/package.json) | 无 | 阶段、决策端口、领域状态、插件契约、结算、Journal。游戏规则通过注入端口使用随机源、时间和外部裁决 |
| [characters](../../../packages/characters/package.json) | content、core | 角色能力、相克处理、注册与公开展示辅助函数 |
| [content](../../../packages/content/package.json) | 无 | 图鉴、剧本、交互条款、Wiki、策略、人设和导演资料。公开资料与模型专用资产按调用入口区分 |
| [protocol](../../../packages/protocol/package.json) | core | Zod 信封、REST 和 DTO，复用领域文本约束和 Journal schema |
| [communication](../../../packages/communication/package.json) | protocol | WS 升级、校验、去重、连接订阅、错误转换，依赖应用端口 |
| [room](../../../packages/room/package.json) | core | 房间、席位、开局、单写队列、决策归属、公开投影和送达。宿主注入角色注册表 |
| [accounts](../../../packages/accounts/package.json) | core | 账号、会话、准入、好友、外观、模型设置、战绩和仓储接口 |
| [llm](../../../packages/llm/package.json) | content、core | 玩家输入、输出解析、说书人问题转换和模型客户端 |
| [persistence](../../../packages/persistence/package.json) | accounts、core | 内存适配器、PGlite、PostgreSQL、Redis 会话、迁移和记录分页 |

跨包使用各包显式 `exports`。阅读源码时可沿实现文件追踪，新增调用应走包公开出口。浏览器可用公开规则计算候选，不能根据本地预览推断未投递的身份、夜间动作或模型输入。

## 服务如何装起来

1. [main.ts](../../../apps/server/src/main.ts) 读取配置、启动监听并处理退出。[server.ts](../../../apps/server/src/server.ts) 的 `createServer` 创建或接收容器，组织启动恢复、定时清理和关闭。账号维护 CLI 不接管运行房间的崩溃恢复。
2. [账号容器](../../../apps/server/src/infrastructure/account-container.ts)选择存储、装配准入和仓储。[create-application.ts](../../../apps/server/src/application/create-application.ts)将注册表、房间仓库、模型、计时、记录器和订阅回调接到同一个 `RoomManager`。替换测试端口时保留这条调用链。
3. [HTTP handler](../../../apps/server/src/interfaces/http/handler.ts)处理同源、路由、限流及公开错误。房间 HTTP 和 WS 共用应用操作及房间约束。WS 在每条业务请求和推送时重新检查身份，房间变更只通知需要重新投影的连接。
4. [单设备服务](../../../apps/server/src/application/simulator/single-player.ts)为模拟和线下说书隔离运行实例，复用房间和规则端口。账号是控制者，操作中的 `actorId` 只在该实例内选视角。见[模拟](../../guides/gameplay/simulator.md)和[线下说书](../../guides/gameplay/live-storytelling.md)。
5. [语音控制](../../../apps/server/src/application/voice/public-voice.ts)从房间读取当前语音窗口。游戏连接、语音信令与媒体各自释放。退出时先停止接入，清理单设备和联机运行时，等待房间任务与记录写入，最后关闭存储。

## 跟踪一次命令

| 步骤 | 在哪里设断点 | 要核对的事实 |
| --- | --- | --- |
| 选人、确认、提交 | [工作台](../../../apps/web/src/features/game/GameRoom.tsx)、[命令处理](../../../apps/web/src/features/game/adapter/commands/) | 选择来自最新快照。真人主持的角色草稿留在浏览器，发牌时一次提交 |
| 信封和主体 | [envelope.ts](../../../packages/protocol/src/envelope.ts)、[ws.ts](../../../packages/communication/src/ws.ts) | 校验版本、类型、载荷、Cookie 与 `requestId`。客户端提交的目标账号不能替代操作者 |
| 成员和准备 | [manager](../../../packages/room/src/manager/) 的 `access.ts`、`preparation.ts`、`lifecycle.ts` | 核实房间实例、成员、房主、说书人、座位、剧本、设置和版本。草稿校验后才提交变更 |
| 调度 | [manager/game.ts](../../../packages/room/src/manager/game.ts)、[command-queue.ts](../../../packages/room/src/command-queue.ts) | 按房间串行运行普通引擎写操作。`accepted` 和 `completed` 是两个时点。受理后仍可能等待或失败 |
| 暂停与回答 | [session/decisions.ts](../../../packages/room/src/session/decisions.ts)、[session/day.ts](../../../packages/room/src/session/day.ts)、[session/declarations.ts](../../../packages/room/src/session/declarations.ts) | 回答、表决、指定声明与审核等按当下问题或窗口走受控入口，避免答案排在等待自己的操作后。不能据此放开其他并发写入 |
| 提交与失败 | [session/commands.ts](../../../packages/room/src/session/commands.ts)、[状态标记](../../../packages/room/src/command-state.ts) | 成功提交基线。失败要区分尚未改动、可沿提名回执继续、发生不可恢复变更。死亡结算失败等会关闭网关并标记中断。不能假设整条命令都能回滚 |
| 展示与留存 | [session/journal.ts](../../../packages/room/src/session/journal.ts)、[记录器](../../../apps/server/src/application/records/game-archive-recorder.ts) | 对每位查看者分别计算可见状态。正式收件可早于整条命令完成。独立档案按业务事件写入，不能用浏览器快照代替 |

房间状态沿 `lobby → playing → finished → closed` 迁移，另有开局失败回退、空房清理及失去可运行会话后的回收分支，见[迁移守卫](../../../packages/room/src/room-state.ts)。房号可能复用，跨异步操作还要校验实例或 `gameId`。开局后的座位号承载邻座、选择、投票和收件语义。房主变更不能重排这些座位，也不转移玩家答案。

## 从动作追到角色

- **阶段与裁决**　[loop](../../../packages/core/src/engine/loop/) 中 `lifecycle.ts` 负责阶段和胜负检查，`nominations.ts` 组织提名表决，`declarations.ts` 管理声明，`storyteller.ts` 处理主持操作。生死、登记和夜序算法由对应领域模块维护。
- **上下文**　[context.ts](../../../packages/core/src/engine/context.ts) 组装[上下文模块](../../../packages/core/src/engine/context/)。查记忆与能力来源看 `runtime.ts`、`ability.ts`，查嵌套行动和生死请求看 `actions.ts`，查读数看 `registration.ts`，查候选和答复看 `choices.ts`、`player-choice.ts`、`parsing.ts`，查送达看 `delivery.ts`，查授权与换角看 `grants.ts`、`role-lifecycle.ts`。转发 getter 时保持实时读取，模拟能力需绑定自己的记忆路径与来源。
- **增加角色**　从[角色开发指南](../../guides/development/character-development.md)进入[插件契约](../../../packages/core/src/plugin/contract.ts)。核对角色 ID、登记、夜序槽位、设置条件、失效与相克，再检查[开局规则](../rules/SetupRules.md)、[夜序表](../rules/CharacterSkills.md)、[剧本](../rules/scripts.md)与[相克目录](../rules/interactions.md)。182 个角色注册、交互验收范围和 AI 文案覆盖是三项独立指标。
- **客户端**　[角色目录](../../../apps/server/src/application/rooms/roles.ts)和本次待答问题决定可用信息。核对玩家和说书人两端的候选、撤回、失效、正式收件和公开结果。布局、适配器与行动卡分别见[前端](../ui/frontend.md)、[工作台](../../design/ui/workbench.md)和[行动卡](../../design/ui/action-cards.md)。

## 模型、通信和存储的边界

[AI 玩家运行时](../../../apps/server/src/application/ai-player/runtime/)读取获授权的席位事件。`room-ai-channels.ts` 检查频道，`room-ai-speech-scheduler.ts` 安排发言，`room-ai-speech-queue.ts` 管理排队与取消，`room-ai-delivery.ts` 处理送达。迟到任务要重新核实局、席位、目标、阶段和时间窗口。模型输出通过同一房间约束提交。普通聊天另由 [manager/chat.ts](../../../packages/room/src/manager/chat.ts)决定收件人。参见[玩家架构](../../design/ai/player-refactor-architecture.md)、[协议](../../design/ai/prompt.md)和[资料来源](../ai/AIPromptTextSources.md)。

[说书人桥](../../../apps/server/src/application/storyteller/storyteller-bridge.ts)回答已有裁决问题。[控制权](../../../packages/room/src/storyteller-control.ts)通过版本拒绝过期返回。AI 主持还涉及随机配置和阶段推进，见[AI 说书人](../../design/ai/storyteller.md)。模型调用明细、游戏 Journal 和用户战绩各有权限与保留规则。

联机游戏、命令队列、连接订阅和未完成的 Promise 依赖进程。数据库持有账号、正式记录和账号线下存档等长期数据，Redis 可承载账号会话。刷新浏览器可重新获授权，换进程后无法凭一份快照接续原联机执行栈。恢复需求应先分清[八类生命周期](archives.md)。

## 按改动选择验证

协议变更从 [protocol 测试](../../../packages/protocol/test/)与[传输集成](../../../apps/server/test/transport/server.integration.test.ts)查起。队列、投影和重连查 [room 测试](../../../packages/room/test/)与[聊天集成](../../../apps/server/test/transport/chat.integration.test.ts)。主持适配查[裁决桥测试](../../../apps/server/test/storyteller/storyteller-bridge.test.ts)，档案查[对局档案测试](../../../apps/server/test/rooms/game-archive.test.ts)。可按影响范围选用 `pnpm --filter @ticktale/room test`、`pnpm test:server`、`pnpm test:web` 或 `pnpm typecheck`。性能复测方法和当时的测量范围见[评审验证记录](../../records/validation/release/runtime-20261222.md)。

[返回文档导航](../../README.md)
