# 对局架构与维护指南

维护时先判断一次改动由谁负责。界面负责输入和展示，房间管理器判断谁可以操作，核心引擎裁定规则，角色插件描述能力。服务端按查看者生成快照。语音和模型调用都必须遵守房间授权。

## 1. 应用与共享包

```mermaid
flowchart LR
  Web["apps/web"] -->|HTTP 和 WebSocket| Server["apps/server"]
  Web -->|WebRTC 音频| SFU["apps/voice-sfu"]
  Server -->|准入与信令| SFU
  Server --> Auth["accounts"]
  Server --> DB["persistence"]
  Server --> Wire["communication / protocol"]
  Server --> Room["room"]
  Server --> AI["llm"]
  Room --> Core["core"]
  Server --> Registry["characters"]
  Registry --> Core
  Web --> Content["content"]
  Web --> WireSchema["protocol"]
  Web -->|本地配角提示| Registry
```

箭头表示调用或使用关系。协议包在客户端和服务端共用。服务端使用角色注册表装配房间，工坊复用相同规则提供提示。正式开局仍由服务端校验。

- [房间适配器](../../../apps/web/src/features/game/adapter/createRemoteAdapter.ts)管理网络交互与本地准备草稿。选中角色只改本地预设，发牌时才提交开局配置。
- [应用装配](../../../apps/server/src/application/create-application.ts)连接账号、存储、网络、房间和模型服务。[视图映射](../../../apps/server/src/application/rooms/view-mapper.ts)控制对外字段。
- [语音服务](../../../apps/server/src/application/voice/public-voice.ts)判断当前房间、身份和策略。[私聊状态](../../../apps/server/src/application/voice/conversations.ts)维护邀请、配对和订阅。[转发服务](../../../apps/voice-sfu/src/table.ts)管理媒体传输。游戏与语音连接有独立生命周期。

## 2. 核心引擎

```mermaid
flowchart TD
  Start["start / 校验开局与身份分发"] --> State["GameState 权威状态"]
  Cmd["dispatch / 校验命令"] --> Loop["game-loop 组织昼夜与胜负检查"]
  Loop --> Phase["phase-machine 校验阶段迁移"]
  Loop --> Rules["夜间调度、白天提名投票、死亡结算"]
  Rules --> Hooks["角色钩子与相克规则"]
  Hooks --> Ctx["Context 提供只读视图和受控更新"]
  Ctx --> State
  Rules --> State
  State --> Journal["按受众记录事件"]
```

[game-engine.ts](../../../packages/core/src/engine/game-engine.ts)负责启动和命令入口，[game-loop.ts](../../../packages/core/src/engine/game-loop.ts)推进阶段。[Context](../../../packages/core/src/engine/context.ts)隔离权威对象与插件可读视图。修改角色记忆、状态与效果时遵守[可信插件约束](TrustedPluginArchitecture.md)。单个更新成功后，后续钩子仍可能失败，房间层需要处理这种部分执行。

### 插件上下文

`context.ts` 保留工厂、`buildContextFor` 和公开接口。[context/](../../../packages/core/src/engine/context/) 的十个模块按职责协作。排查角色问题时，可以从下表选择入口。

| 现象 | 先检查 | 需要保留的行为 |
| --- | --- | --- |
| 决策编号、插件记忆与状态更新 | `runtime.ts` | 编号和行动索引归本局，模拟能力按路径读取对应记忆 |
| 角色身份、能力失效、模拟或触发 | `ability.ts` | 视图只读，生效状态按读取时的局面计算 |
| 行动嵌套、死亡与复活请求 | `actions.ts` | 关联父行动，恢复原行动，结算交回领域模块 |
| 身份读数、登记计划与声明审核 | `registration.ts` | 按调用绑定查询来源与权限，避免提前消费其他行动的计划 |
| 选人、选角、魔典、拦截与重选 | `choices.ts`、`player-choice.ts`、`parsing.ts` | 分别处理流程、向玩家提问、答复校验 |
| 消息送达、公共公告与状态通知 | `delivery.ts` | 发送前校验受众，保留实际送达记录 |
| 授予、撤销、换角与夜晚重新排期 | `grants.ts`、`role-lifecycle.ts` | 按顺序清理旧能力、初始化新能力并更新排期 |

单局共享的对象在工厂内创建。每次构建玩家、授予或夜间上下文时重新绑定行动和登记范围。组装时显式转发 getter，直接展开带 getter 的对象会提早读取状态。

### 阶段推进

`game-loop.ts` 控制首夜、黎明、处决、黄昏和下一夜的顺序。[loop/](../../../packages/core/src/engine/loop/) 中的 `lifecycle.ts` 负责阶段守卫、夜间调度与胜负检查，`nominations.ts` 负责提名和表决，`declarations.ts` 负责声明审核与白天事件，`storyteller.ts` 负责说书人操作。规则算法继续归属 `day/`、`night/`、`death/` 和 `rules/`。

### 插件契约

| 修改内容 | 对应入口 |
| --- | --- |
| 角色字段、阵营、白天能力 | [contract/character.ts](../../../packages/core/src/plugin/contract/character.ts) |
| 可用钩子、被动能力 | [contract/hooks.ts](../../../packages/core/src/plugin/contract/hooks.ts) |
| 首夜与常规夜顺序、重复槽位 | [contract/scheduling.ts](../../../packages/core/src/plugin/contract/scheduling.ts) |
| 开局偏移、前置选择、额外角色 | [contract/setup.ts](../../../packages/core/src/plugin/contract/setup.ts) |
| 错误类型和基础校验 | [contract/shared.ts](../../../packages/core/src/plugin/contract/shared.ts) |
| 公开校验函数、整表检查、插件状态 | [contract.ts](../../../packages/core/src/plugin/contract.ts) |

原有导入路径和错误顺序保留。契约入口从 829 行缩至 184 行。拆分时对照了 36 个声明的内容和注释，运行时校验仍覆盖整张官方注册表。

## 3. 一条房间命令如何完成

```mermaid
sequenceDiagram
  participant W as Web
  participant S as Server
  participant R as RoomManager
  participant G as GameSession
  participant E as Engine
  W->>S: 操作与房间标识
  S->>R: 校验协议和会话
  R->>G: 核对成员、权限和当前阶段，安排写入
  G->>E: 派发规则命令
  opt 等待玩家或说书人
    G-->>W: 向对应身份发出待决策
    W->>S: 提交决策标识和答案
    S->>R: 复核归属和有效期
    R->>G: 将答案交给当前决策
  end
  E-->>G: 返回结算结果或错误
  G-->>R: 发布已提交状态或保留失败前快照
  R-->>S: 按查看者生成快照与日志位置
  S-->>W: 推送授权结果
```

- [命令队列](../../../packages/room/src/command-queue.ts)按房间串行执行。[房间管理器](../../../packages/room/src/room-manager.ts)为答复决策、定票和投票中允许的声明保留专门入口，防止答案排在等待它的任务后面。
- [会话](../../../packages/room/src/game-session.ts)区分命令受理与结算完成。重连后按本人回执核对已完成的声明。投票阶段结束时旧的结果卡可以消失，重复提交仍不能产生第二条结算记录。
- [失败判断](../../../packages/room/src/command-state.ts)比较可变状态、日志元数据和条目数。历史正文写入前冻结，权威日志只追加。若允许回写、替换或压缩已有条目，应先调整变更判断并补充同长度替换测试。日志权限、临时收件与断线补读详见[日志模型](Logging.md)。

一个房间可先后承载多场游戏。排查重连、越权或旧对局资源残留时，先确认状态的所有者和失效时间。

| 所属范围 | 代码位置 | 维护边界 |
| --- | --- | --- |
| 房间 | [manager/](../../../packages/room/src/manager/) | `lifecycle.ts` 持有事务、当前对局和回收逻辑。`access.ts` 处理准入与邀请，`preparation.ts` 管理成员、座位与配置，`chat.ts` 校验频道和收件人，`game.ts` 绑定调用身份、开局和命令 |
| 单局 | [session/](../../../packages/room/src/session/) | `commands.ts` 处理命令和失败恢复，`day.ts` 管理阶段期限和投票，`decisions.ts` 接入决策与延迟送达，`declarations.ts` 处理声明中断与回执，`journal.ts` 管理日志和查看者可见状态 |
| 类型与出口 | [room-manager.ts](../../../packages/room/src/room-manager.ts)、[game-session.ts](../../../packages/room/src/game-session.ts) | 两个入口装配各自模块并继续导出原有类型。内部类型集中在各目录的 `types.ts`。会话关闭时取消待发通知，并交由各模块清理本局资源 |

### AI 发言与说书人裁决

房间、协议和 AI 玩家共用[聊天正文规则](../../../packages/core/src/domain/room.ts)。修改字数和字符限制时，核对三条入口对空白、控制字符和 Unicode 码点的处理。消息可见性仍由房间决定。

- [发言入口](../../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts)按对局订阅聊天，将回执送回队列。私聊到达时若座位还停在上一阶段，只记录用于核对的元数据。下次轮询重新检查收件座位、发送者、日期、阶段和时限，失效即丢弃回复机会。
- [频道](../../../apps/server/src/application/ai-player/runtime/room-ai-channels.ts)检查座位和发送条件。[发言调度](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-scheduler.ts)安排开场、点名响应和主动交流。[发言队列](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts)负责取消、送达与迟到回执。关闭时等队列清理后解除订阅。
- [说书人投影](../../../packages/llm/src/storyteller/prompts/projection.ts)在大批双人候选中按角色、登记依据和默认值分组。模型仍需返回完整选项标识，服务端按原计划、版本和选项校验。变更时同时核对首次与纠错请求的长度、选项还原和查看权限。

### 浏览器工作台

[GameRoom](../../../apps/web/src/features/game/GameRoom.tsx)负责连接适配器和组合页面。场景状态与命令边界见[工作台说明](../../../apps/web/src/features/game/IMPLEMENTATION.md)。

- [面板导航](../../../apps/web/src/features/game/room/useRoomPanels.ts)管理页签、移动端视图与焦点任务。[选择流程](../../../apps/web/src/features/game/selection/useRoomSelection.ts)管理候选范围、取消与返回位置。推送改变身份、权限或行动时重新核对选择来源。
- [命令提交](../../../apps/web/src/features/game/room/useRoomCommands.ts)在确认时读取最新连接和占用状态。[弹窗](../../../apps/web/src/features/game/room/useRoomDialogs.ts)随权限与阶段变化收起。服务端对每次请求重新鉴权。
- [命令类型](../../../apps/web/src/features/game/commands.ts)按操作约束载荷。[适配器](../../../apps/web/src/features/game/adapter/commands/index.ts)组合会话、房间、开局、决策和白天操作的处理函数，新增命令时由类型检查核对处理函数是否齐全。
- [座位管理](../../../apps/web/src/features/game/seats/useSeatManagement.ts)负责座位、成员和 AI 操作。[布局](../../../apps/web/src/features/game/room/RoomWorkspaceLayout.tsx)维护桌面双栏、移动导航和面板挂载关系。
- [游戏样式入口](../../../apps/web/src/features/game/game.css)按原层叠顺序引入六组规则。分端尺寸仍在 [layouts](../../../apps/web/src/styles/layouts/README.md) 中维护。[角色图标](../../../apps/web/src/shared/roles/RoleIcon.tsx)提供即时展示与列表按需展示两种方式。

### 大厅与后台

- [大厅场景](../../../apps/web/src/features/lobby3d/scene.ts)持有渲染器、动画帧与资源清单。[转盘构建](../../../apps/web/src/features/lobby3d/wheelGeometry.ts)创建并登记资源，[转盘交互](../../../apps/web/src/features/lobby3d/wheelInteraction.ts)负责输入事件。初始化中断或退出页面都由场景释放资源。
- [后台列表](../../../apps/web/src/features/admin/useAdminList.ts)区分读取顺序与权限有效期。刷新时只接受最新读取结果，离页或权限失效后忽略旧请求的回调。

## 4. 新增角色时走哪条路径

```mermaid
flowchart LR
  P["角色声明与钩子"] --> R["注册到官方列表"]
  R --> V["字段与整表契约校验"]
  V --> Test["开局、触发条件、失效和可见性测试"]
  C["图鉴、ID 映射与头像"] --> UI["工坊、选角、日志与百科"]
  Test --> UI
  Test --> A["真人与 AI 使用相同合法动作"]
```

从[角色开发指南](../../guides/development/character-development.md)确定角色 ID、目录与相克规则。用[官方注册表](../../../packages/characters/src/registry.ts)校验重复 ID 和夜间槽位。覆盖角色正常生效、失去能力、隐私投影和至少一次合法开局。只有新增通用规则或交互类型时才扩展引擎、协议和前端输入组件。

后续拆分引擎时，先核对远端 Context 的公开类型和调用者，再按职责处理读取、更新和决策。单独验证事务边界与信息可见性。将房间、会话和阶段推进的生命周期改动分开提交，便于定位行为差异。
