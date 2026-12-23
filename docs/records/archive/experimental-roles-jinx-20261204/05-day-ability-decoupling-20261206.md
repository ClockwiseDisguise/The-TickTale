# 白天能力插件声明：设计、实施与验收

日期：2026-12-06。承接[相克后端解耦](04-jinx-backend-20261206.md)。本次将白天能力资格、次数、死亡可用性、阶段和打断权限交给角色插件声明，前端继续暂缓。

> 执行方式：按 `writing-plans` 和 TDD 实施；可独立负责的 core、characters、room 任务使用 `dispatching-parallel-agents`。在当前工作区继续既有 A 组与相克改动，不提交、不丢弃原有改动。

## 已确认的设计

采用角色插件声明 + 通用分发器。拒绝在 core/room 建立角色 ID 白名单，也不将同样的判断改写为消息名、状态键、角色别名或固定能力编号白名单。新增测试角色必须只注册自己的声明即可走完现有流程。

分为两条权限链：公开声明按所声称的行动受理，允许冒充；真实技能是否生效和实际消耗由持有该能力的插件负责。可见剩余次数只允许使用已知身份、本人已送达事件和公开事件；不读取真实角色、醉毒、真实剩余次数或借用是否实际成功。

插件 `dayAbilities` 声明包括公开行动路由、私访路由、死亡可用性、阶段、打断权限、公开表演额度、可见状态投影、实际技能状态、审核参考与结果展示。Philosopher/Drunk 自行委托借用/模拟能力。宿主只执行声明，承担鉴权、串行、审核、幂等、发布与计时。

兼容现有传输载荷及字段；载荷名称作为不透明路由数据，不能参与宿主的资格、次数或打断判断。角色自己的校验与信息文案留在对应插件。邻接的提名次数审核、管家已知投票约束和圣徒预览也归插件，避免宿主残留角色分支。

## 实施计划

以下步骤已完成实现；末节单独记录实际验证结果。

### 1. core 通用契约和执行入口

- [x] 新建 `core/src/day/ability-types.ts`、`day/abilities.ts`，声明路由、公开额度、可见投影与实际状态接口；`CharacterPlugin.dayAbilities` 可选，契约校验拒绝无效声明。
- [x] 新增任意命名测试插件的红测试：死亡可用、额度、自定义私访、公开假声明、投票打断，不注册对应声明时不得获得特殊权限。
- [x] `public-claim`、`command`、`game-loop`、`game-engine` 消费声明；删除猎手/月之子/呆瓜专用分支和对 `usesRemaining` 角色键的读取。
- [x] 幂等按行动签名核对，结果日志泛化；提名审核参考由插件提供。

### 2. characters 插件迁移

- [x] 逐个迁移 Slayer、Virgin、Moonchild、Klutz、Artist、Savant、Fisherman、Juggler、Gossip 的特殊公开规则；其余无特殊受理要求的自定义声明使用中性默认策略。
- [x] 将公开回执计数、首日窗口和生命周期重置放入角色声明；Philosopher 的可见委托不检查私有借用成败，Drunk 沿认知身份投影并保留真实模拟结算。
- [x] Butler 提供已知投票约束；Saint 提供说书人预览；实际次数审核不再由宿主猜测状态键。
- [x] 覆盖复活、换角、借用、模拟、醉毒、拒绝审核与假声明。

### 3. room 与后端传输

- [x] `day-abilities` 只保留通用投影；`game-session` 删除角色白名单、计数事件推断和角色专属状态集合。
- [x] `room-manager`、session 和 engine 三层打断入口统一消费插件权限，保留投票写者、游标、暂停和恢复机制。
- [x] 按插件额度计量拒绝/批准的公开尝试；保留批准前的审核私密性和同一意图的重复请求处理。
- [x] 放开状态 DTO 中角色枚举和固定五次上限，维持既有字段；前端源码不修改。

### 4. 验收和记录

- [x] AST 检查本轮 core/room 行为代码中的角色字面量和专属状态键，人工复核消息类型判定；传输结构校验单独列明。
- [x] 新角色接入测试证明资格、次数、死亡和打断不依赖已有角色名单。
- [x] 完成相关全量回归、后端类型检查及发布指纹验证，记录实际结果及范围。
- [x] 更新文档索引和架构说明，明确本次四类权限的解耦边界，不宣称所有历史机制均已通用化。

## 实际目录与职责

| 入口 | 当前职责 |
| --- | --- |
| [core/day/ability-types.ts](../../../../packages/core/src/day/ability-types.ts) | 插件声明、可见投影、实际状态、公开额度与阶段契约 |
| [core/day/abilities.ts](../../../../packages/core/src/day/abilities.ts) | 动态匹配插件路由、通用额度计量、公开生死、递归委托与可见数据过滤 |
| [core/plugin/contract.ts](../../../../packages/core/src/plugin/contract.ts) | 校验声明结构、函数、阶段、权限、额度和重复行动 ID |
| [core/day/public-claim.ts](../../../../packages/core/src/day/public-claim.ts) | 校验结构与所声明行动的公开受理资格，不按真实角色判真假 |
| [core/engine/game-loop.ts](../../../../packages/core/src/engine/game-loop.ts) | 通用审核、实际插件分发、结果日志和幂等；不读取角色资源键 |
| [characters/ability/day-knowledge.ts](../../../../packages/characters/src/ability/day-knowledge.ts) | 角色层共用的可见身份／复活周期切分，未设置集中角色名单 |
| 各角色的 `dayAbilities` | 自行声明具体路由、可见资源和真实资源状态；相应回执名、状态键及角色技能条件只在角色层解释 |
| [room/day-abilities.ts](../../../../packages/room/src/day-abilities.ts) | 通用投影转发，无角色、消息名和资源键分支 |
| [room/game-session.ts](../../../../packages/room/src/game-session.ts) | 已授权身份与日志边界、额度账、审核、暂停／恢复、同意图重放与快照 |
| [room/room-manager.ts](../../../../packages/room/src/room-manager.ts) | 按 session 查询的打断权限进入原投票写者，不再限定单个行动名 |
| [protocol/dto/game.ts](../../../../packages/protocol/src/dto/game.ts) / [communication/ports.ts](../../../../packages/communication/src/ports.ts) | 通用私访请求与可见能力数据；删除角色枚举和固定五次限制 |
| [server/rooms/view-mapper.ts](../../../../apps/server/src/application/rooms/view-mapper.ts) | 转发所有插件授权的本席投票约束，不再检查该玩家是哪一个角色 |

## 插件声明契约

`CharacterPlugin.dayAbilities` 为可选对象。没有声明的普通公开表演使用统一默认规则：公开存活、普通白天阶段、同类载荷每天一次；这是通用受理限额，不表示拥有某个角色技能。未知私访没有默认技能路由。多个插件同时匹配同一请求会明确报歧义。

| 声明字段 | 插件负责的内容 |
| --- | --- |
| `declarations` | `matches` 匹配公开载荷；`allowDead`、`stages`、`interrupts` 定义受理和打断权限 |
| `quota` | 额度桶、上限和单次成本；既可一次一份，也可一次消费多份，宿主不认识某一角色的固定次数 |
| `validate` | 角色自己的载荷要求；通用座位存在性和意图格式仍由宿主检查 |
| `confirm` / `presentation` / `resultText` | 说书人审核参考、公开过程和结果表达，避免宿主再按行动名拼专用分支 |
| `logResolution` | 是否需要通用 `declaration.resolved` 结果日志 |
| `visits` | 私访请求路由、死亡和阶段权限及专用载荷校验 |
| `project` | 仅依赖授权可见数据，返回能力周期、剩余次数及可选的兼容摘要、已知声明余额和投票约束 |
| `actual` | 从绑定能力上下文获取权威尝试资格与剩余资源，供说书人审核；不用于公开受理真假判断 |
| `nominationReference` / `preview` | 插件提供提名审核信息及当前待处决目标的说书人预览 |

`actual.eligible` 表示在该绑定上下文中有资格尝试能力，包含其窗口与资源要求；不等于能力必定产生真实效果。醉毒和模拟行动仍可能消耗一次尝试。真实结算、消费和失效处理由角色自身钩子执行。

### 角色迁移

| 角色 | 声明内容 |
| --- | --- |
| Slayer | 公开表演允许死者，可打断辩论／投票；实际技能需存活且尚未使用；可见消费依据本人已知的公开表演 |
| Virgin | 被动次数与首次提名的可见消费，提名审核的实际次数参考 |
| Artist / Fisherman | 存活私访一次，具体问题／建议校验和本人回执计数 |
| Savant | 存活每天私访一次，按本人当日回执给出已用状态 |
| Juggler | 获取后的首个白天、最多五份猜测，单次成本与本人已知余额；宿主不再识别其名字或“五” |
| Klutz / Moonchild | 允许死亡后的公开选择及白天收尾窗口，实际生效与待结算内容仍归角色 |
| Gossip | 将普通陈述与自己的自定义声明路由合并到同一公开额度桶 |
| Philosopher / Drunk | 自行委托借用／模拟能力；可见投影沿已知获取或伪装身份，不检查借用是否成功 |
| Butler / Saint | 分别提供本席已知投票约束与待处决预览；宿主没有角色身份门槛 |

## 两条权限链及可见边界

公开声明查询的是声称使用的行动。例如任何玩家都可使用某一公开声明路由，该路由对死者或投票期间是否开放由声明决定；不会因玩家真实角色不同而产生不同的受理错误。收到公开事实后，实际持有能力的插件自行判断是否响应和消费。

本席 `project` 不接收 `PluginContext`、真实玩家列表、醉毒、实际剩余次数或借用成功状态，只接收已知身份、本席可见事件、公开生命状态及公开举手事实。说书人需要的实际资源通过另外的 `actual` / `nominationReference` 查询。

受理生死条件以已公开的生命状态为依据，不能探测未公告死亡或表面死亡背后的真实生命。交给声明匹配函数的目标引用也使用公开生命状态，避免策略通过载荷引用间接读取隐藏死亡。角色自己的实际效果仍使用真实上下文。因此可见剩余次数与真实次数不必完全一致，不能用权威状态“校准”普通玩家的按钮。

### 身份和周期

已知身份变化未必产生一条独立回执，所以 session 保存 `identityOrigin`：本席自己的不透明周期 ID、可见序号边界与已知日夜。角色层切分该边界、身份回执与公开复活记录，借用能力以本人可见的获取选择为来源。

所有投影输入都先通过该座位的普通日志投影，ID 和序号均为本席局部坐标。不能把原始全局日志 ID 作为公开 `epoch`，否则他人新增一条私密事件就会改变本席能力周期。回归已覆盖两个本人日志完全相同、仅他人多写私密事件的房间，其可见能力数据必须完全一致。

Philosopher 在公开复活公告之前已经作出的新选择仍可作为新能力来源；Butler 的同一身份主人选择可跨复活保留，换成其他身份再回来时不得复用旧主人。

## 幂等、审核与打断

房间层确定一次请求的规范意图 ID，并向引擎传递通用外层 `intentId`。引擎优先使用该 ID，旧的内嵌 ID 与插件 presentation ID 作为兼容来源；最终 presentation、结果日志和幂等均覆盖为规范 ID。插件不需要猜测网络操作 ID。

同一 ID 的同一内容重试复用等待中或已完成的操作；同一 ID 改内容明确拒绝。跨天重放旧 ID 仍属于旧操作，新的一次尝试需要新 ID。审核拒绝会消费当日公开表演额度，但不会调用实际技能，也不会提前公开声明。批准后才进入实际插件分发。

打断依次通过 `RoomManager → GameSession → GameEngine` 消费同一插件权限。原投票写者仍拥有计票循环，审核期间暂停举手写入与计时，完成后恢复游标、阈值和已落定票。没有添加另一个角色专用队列。

## 传输兼容与边界

既有 `slayer` / `moonchild` 等载荷标签和 `butlerVote`、`self.remaining` 字段继续兼容。标签作为不透明载荷路由，字段作为兼容输出；core、room、服务端映射器和本轮协议校验都不再用这些名称决定某个真实角色的权限。新增私访请求不需要修改三角色联合，新增能力状态也不需要扩展角色枚举或五次上限。

前端源码本轮没有修改。AI 的角色策略仍可按其已知角色生成选项，但类型入口已解除封闭名单；这是行动者的策略层，不承担宿主资格判断。

本轮清理的是白天四类权限及其完整后端调用链。夜间魔典授权／认知展示仍在 `room/grimoire-access.ts` 及对应的 `grimoireFormSchema` 中保留既有 Spy／Drunk 逻辑；core 中先前的任意死亡、强制错误镇民信息等专门机制也未在本轮重设计。它们不参与本轮白天受理链，不能据此把“本轮完成”扩写为“整个引擎已无任何角色语义”。

## 防回退验证

- [core/day-abilities.test.ts](../../../../packages/core/test/day-abilities.test.ts)：任意插件路由、公开生死、假声明、审核／结果、来源委托和 Engine 投票打断。
- [characters/day-ability-declarations.test.ts](../../../../packages/characters/test/day-ability-declarations.test.ts)：各角色声明、回执资源、借用／模拟、身份边界和复活。
- [room/declared-day-abilities.test.ts](../../../../packages/room/test/declared-day-abilities.test.ts)：未列入任何宿主名单的新插件、九份资源、两次公开额度、死亡私访、投票打断、隐藏日志不改变 epoch、目标生命引用不泄漏隐藏状态、跨层意图 ID 一致。
- [room/day-ability-architecture.test.ts](https://github.com/ClockwiseDisguise/The-TickTale/blob/fc3b997e152db53181798b66ea404b6e8e9b991b/packages/room/test/day-ability-architecture.test.ts)：扫描本轮行为代码的官方角色字面量与角色资源读取，覆盖房间管理器、通信端口、协议和服务端映射；传输数据标签、类型声明及未迁移的夜间魔典格式独立说明。
- [protocol/day-ability-declarations.test.ts](../../../../packages/protocol/test/day-ability-declarations.test.ts)：任意能力 ID、超过五次的资源、任意私访路由、借用／新角色的已知投票约束。
- 服务端 `view-mapper.test.ts`：新插件投票约束经过真实 session、mapper 与严格协议校验，原生角色的其他观察者仍收不到本席约束。

## 验收结果

| 检查 | 当前结果 |
| --- | --- |
| core 全量 | 51 个文件，561 项通过 |
| characters 全量 | 68 个文件，1011 项通过 |
| room 全量 | 33 个文件，399 项通过 |
| protocol 全量 | 14 个文件，175 项通过 |
| llm 全量 | 20 个文件，650 项通过 |
| server 最终单独串行全量 | 55 个文件，818 项通过，包含真实服务启动和发布摘要一致性 |
| 类型检查 | core、characters、content、protocol、communication、room、llm、server 共 8 个包通过 |
| 汇总 | 上述 6 个测试包共 3614 项通过；`git diff --check` 和本报告 18 个本地链接检查通过 |

曾在同时运行多包回归时遇到 AI 开局等待与资料读取超时；对应测试单独复验通过，没有放宽超时。首次服务端全量期间仍在调整映射器，新用例与旧模块缓存出现不一致；更新后专项复验和最后一次完整串行回归均通过。检查过程中所有可复现权限、传输、结果 ID 和隐私问题均补充失败测试后修复。

附加执行了现有前端的 `tsc --noEmit` 兼容性检查，未通过：`journalRendering.ts`、`journalSeats.ts`、`summaryText.ts` 尚未穷尽前两轮加入的 `interaction.applied`、`attack.declared`、`ability.announced` 与 A 组信息类型。此次权限改造没有增加新的日志／信息判别类型。按用户要求，前端接入继续暂缓，未修改前端源码；这项检查不记为通过，也不影响上述后端验收结果。

复验命令：在各包目录运行 `node node_modules/vitest/vitest.mjs run --reporter=dot`；server 和 llm 最终回归增加 `--fileParallelism=false`。类型检查使用 `node node_modules/typescript/bin/tsc -p tsconfig.json --pretty false`。server 的完整 HTTP／WebSocket 测试需要允许本机测试端口。


2026-12-07：上述夜间魔典遗留已在[魔典授权与展示解耦](10-grimoire-decoupling-20261207.md)迁移；历史范围说明保留。
