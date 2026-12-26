# Journal 数据、权限与同步

Journal 记录已经发生的游戏事实。查一条信息时先确定**谁收到了什么、机制做了什么、桌面已经公开了什么**。三者可能分属不同条目，也可能在不同时间发布。本文定义写入、因果、授权及游标。句式、术语、摘要合并和等待状态的展示统一见[日志文案规范](../../guides/development/journal-copy.md)。

## 权威结构与校验

[core 的 Journal 模块](../../../packages/core/src/journal/index.ts)导出 `gameJournalSchema`、`journalEntrySchema`、`journalEventSchema`、`journalAudienceSchema`、`journalCategorySchema` 和 `gameInformationSchema`。类型由 schema 推导。`GameState.journal` 的结构为 `{entries: JournalEntry[], revealed: boolean}`。协议和正式档案中的 Journal 都复用同一条目结构。

| `JournalEntry` 字段 | 含义与约束 |
| --- | --- |
| `id`、`seq` | 权威条目 ID 为 `gameId:j序号`，`seq` 从 1 追加。普通流会重新编号 |
| `day`、`phase` | 发生时的 `dayNumber` 和 `day/night`。`day` 从 0 起，未包含墙上时钟时间戳 |
| `category` | `journalCategory(event)` 唯一决定，用于分类 |
| `audience` | `{kind:"public"}`、`{kind:"seat",seat}`、`{kind:"truth"}`，必须与事件语义匹配 |
| `actorSeat?` | 行动者。选择者用 `chooserSeat`，实际收件人用 `recipientSeat`，三者可以不同 |
| `actionId?` | 当前行动的关联键，同一条命令可以包含多个行动 |
| `presentation?` | `actionId/groupId/stepIndex` 与可选 `parentActionId`，用于绑定行动步骤。普通条目投影会移除原始 presentation |
| `event` | 由 `type` 判别的严格联合。具体字段和可选项取决于事件种类 |

`JournalInput` 只接收 `audience/event` 与可选 `actorSeat/actionId/presentation`。条目拒绝未知字段、未知事件、错类和错误受众。常用座位引用为 1–1000 的整数，群体选择另允许主持位 0。多数文本上限 4096，`boundedArray` 上限 1000。只有明确声明的 JSON 字段可以装相应值。整条 JSON 经 UTF‑8 编码不得超过 `MAX_JOURNAL_ENTRY_BYTES = 65,536` 字节。领域字段上限不能用作房间座位容量。

### 分类表

`JOURNAL_CATEGORIES` 固定以下顺序。分类与授权分开判定，尤其不能根据 `publicAction` 字样公开盲投或密封选择。

| 类别 | 事件类型 |
| --- | --- |
| `process` | `game.started`、`game.ended`、`phase.changed` |
| `publicAction` | `ability.announced`、`public.claim`、`declaration.resolved`、`nomination.made`、`group-choice.resolved`、`vote.handsShown`、`vote.cast`、`vote.completed`、`vote.settled`、`execution.resolved` |
| `ability` | `choice.made`、`choice.passed`、`information.received`、`grimoire.display`、`action.started`、`attack.declared`、`action.resolved`、`death.resolved` |
| `state` | `life.changed`、`life.announced`、`effect.changed`、`status.changed`、`identity.changed`、`alignment.changed`、`privateState.changed` |
| `ruling` | `ruling.made`、`registration.resolved`、`setup.applied`、`rule.applied`、`phrase.triggered`、`information.rulingRecorded`、`interaction.applied` |

## 写入与因果

`prepareGameEvents(state, inputs)` 从末条 `seq` 连续编号，补齐游戏、昼夜、类别信息，逐条严格解析和递归冻结后返回整批，尚未修改日志。`recordGameEvent` 复用它追加单条。批量提交者必须在同一同步边界内校验、提交状态及追加条目，中间不可让其他写入者抢占序号。`copyJournalEntry` 提供分离副本。历史只追加，不能用角色当前状态改写旧回执。[命令变更判断](../../../packages/room/src/command-state.ts)依赖这一前提。

[行动上下文](../../../packages/core/src/engine/context/actions.ts)维护行动作用域。`ctx.action.run` 建立行动，`action.started` 记录能力键、执行角色、来源、`actual/simulated` 模式及适用的能力实例和谱系。嵌套结束后恢复外层。`ctx.action.resolve` 显式给出 `effective/ineffective/noChange/passed/scheduled`，异常不能自动记录为成功或放弃。规则采用与私有状态变化分别使用对应事实，宿主已记录的选择、收件、生死和登记不重复写入。

| 关联 | 回答的问题 | 排查方法 |
| --- | --- | --- |
| 顶层 `actionId` | 当前变化属于哪次行动 | 同一作用域下对照选择、规则、实际告知和结果。不能单凭角色名、天数或相邻位置合并 |
| `parentActionId` | 哪个行动发起或嵌套了当前行动 | 回溯 `action.started` 与步骤信息，区分原行动和死亡、继承等后续反应 |
| `event.originActionId` | 哪次行动最初建立了这项效果或延迟结果 | `effect.changed`、`death.resolved`、`action.resolved` 可保留来源。普卡前夜施毒与后夜结算各有自己的当前行动，后者再指回建立毒的行动 |
| `abilityInstanceId`、`abilityLineage` | 哪份能力在工作 | 分清本体、模拟、授予及换角前后不同实例。登记结果只对相应读数和查询上下文成立 |
| `intentId`、`decisionId`、`requestId` | 分别是哪次意图、待答、传输请求 | 用于各自层次的去重或关联，不能替代游戏事实 ID |

## 哪些事实能给谁

### 先校验条目受众

- `public` 包含游戏开始、结束、阶段变化、公开能力公告、公开声明与结果、提名、公开投票事实、公开处决和 `life.announced`。`ability.announced` 的 `text` 和可选 `fact` 都将公开，写入前就要去掉秘密。
- `choice.made/choice.passed` 必须绑定选择者席位，`information.received/grimoire.display` 必须绑定收件席位。`group-choice.resolved` 取决于 `visibility`，公开结果用 `public`，密封玩家结果只给相应席位，密封的主持位 0 用 `truth`。
- `vote.cast` 或 `vote.settled` 含 `tallyConcealed` 或 `visibility:"blind"` 时必须为 `truth`。带 `privateDebits` 的 `vote.cast` 也只能给真相。`vote.handsShown` 只披露允许展示的举手信息，`vote.completed` 可以仅说明票轮结束。夜间或标记 `concealed` 的 `execution.resolved` 可以写为 `truth`。
- 其余机制事件要求 `truth`，包括 `privateState.changed`、真实换角、醉毒、攻击、死因、登记、效果来源及裁决参考。`registration.resolved` 可含询问者、能力来源、用途、目标和读数前后值。一次登记不会改变真实角色。

### 再解析查看者

[会话送达索引](../../../packages/room/src/session/journal.ts)通过 `resolveJournalViewer` 解析本次权限。每次读取都先验证当前成员和视角。真相旁观权限只改变可读范围，不授予主持操作、私聊或临时展示权限。

| 查看者 | 揭示前所读流 | 条目标识 |
| --- | --- | --- |
| 普通旁观者 | `publicStream`，只读已发布的公开事实 | 本流重编号 |
| 玩家 N | `seatStreams[N]`，公开事实及自己席位的已送达事实 | 本流重编号 |
| 真人说书人、`spectatorVisibility=storyteller` 的旁观者 | `fullStream`，含已经发布的真相与正式收件 | 保留原始 ID 和序号 |
| `revealJournal` 后仍有本局读取权的查看者 | `revealedStream`，完整已提交历史按权威追加顺序重建 | 保留原始 ID 和序号 |

终局揭示只作用于对应 Journal。个人历史仍按原收件席位筛选。正式档案另查参与资格和揭示状态，见[档案权限](archives.md)。

### 选择、收件与机制事实分别保存

以占卜为例，`choice.made` 说明玩家实际选了哪些席位，`information.received.actualMessage` 说明实际告知的答案，`action.resolved.referenceMessage` 或 `consideredSeats` 才可能记录机制参考。登记、干扰、模拟和醉毒可能让后两者不同。0、`false` 和合法空结果都要保留。拒绝的选择、解析失败或网关关闭不能伪造 `choice.passed`。

[信息出口](../../../packages/core/src/engine/context/delivery.ts)校验 `GameInformation`、收件人、身份待定和接收规则。给主持位的信息进入真相裁定，给玩家的消息在实际释放后写入 `information.received`。`displayRole` 表示当时允许显示的角色，可能省略。不能回查当前真身补全，也不能用 `actorSeat` 代替收件人。

- 发牌时由实际下发的认知身份初始化。`channel:"setup"` 且 `actualMessage.type:"identity"` 的正式回执会更新本席认知。酒鬼保留收到的伪装身份。单独的 `identity.changed` 只是机制事实，继承或接任需要实际送达。
- `ability` 频道的身份信息不据此覆盖认知角色。`actualMessage.type:"alignment"` 在已有认知的席位上更新认知阵营。不可由实际阵营变动直接推定已经告知。
- `grimoire.display` 仅保存 `authorized/opened/collapsed/ended` 和收件人。展示明细由[魔典授权](../../../packages/room/src/grimoire-access.ts)控制。会话内部可将展示副本按 owner 绑定给对应席位历史，不能把整张表写入普通 Journal、公共事件或裁决文本。

## 公开生死、投票与提交时钟

[GameSession](../../../packages/room/src/game-session.ts)从提交基线生成视图。`journal.commit` 克隆可变状态，共享已冻结的历史条目。网络快照调用 `projectGameView` 时关闭 `withJournal`，正文另读。首次基线前引擎可能已在等待开局问题，归档观察者可以记录工作事实，此时无需给未授权玩家构造历史。

1. `death.resolved` 记录 `killed/prevented/noChange`，按情况附来源座位、标签、实际保护 `preventedBy` 或被穿透的 `bypassedPreventions`。被保护的士兵不会仅因遭袭收到私人成功通知。
2. `life.changed` 记录真实生死翻转。桌面 `publicAlive` 起始为存活，按已发布的 `life.announced` 更新。夜死到天亮之间即使真实状态已变，普通视角也不能抢先显示。复活按同一公告规则处理。处决条目中的 `died` 要保留，处决已死者不制造新死亡。
3. 普通公开事实和真相等待提交。已有基线时，`captureDeliveries` 可提前发布席位受众的 `information.received`、`choice.made`、`choice.passed`、`group-choice.resolved`、`grimoire.display`，还会发布由 `onPublicAnnouncement` 显式标记的公告。显式生死公告会同步更新公开生死。任意追加一条公开事件不等于已经公告。
4. 已发布副本放入 `provisionalDeliveries`，以后提交时按 `provisionalSeqs` 跳过重复送达。后续步骤挂起或失败不会把已经收到的结果改成“从未发生”。工作状态、已公告事实和已提交基线须分开检查。

表决也有多个时点。即时举手可变化，`vote.cast.casts` 保存相应立场和亡者票消耗，`vote.settled` 保存实际票数、门槛、平票、作废与通过结果，改票来源由真相裁定解释。管家资格与主人本轮有效举手的历史相关，不能仅用最终票面反推。公开声明打断表决时按真实发布顺序保留两者。

[送达时钟](../../../packages/room/src/delivery-clock.ts)独立于模型和网络。`minSeconds/maxSeconds` 为非负整数且前者不大于后者，默认均为 0。按逻辑批次首次就绪时间，在换算后的毫秒闭区间抽取一次延迟。同一 `batchId` 共享 Promise，零延迟立即释放，其余由 `tick` 检查，关闭时取消未释放项。[决策层](../../../packages/room/src/session/decisions.ts)可在主持上下文维护冻结的 `pendingInformation`，等待不生成正式收件。魔典展示、公开结果及声明拒绝也有各自的发布标识。

## 序号与游标

| 值 | 所属范围 | 用途 |
| --- | --- | --- |
| 权威 `seq`、`CommandResult.journalSeq` | 领域追加及内部命令区间 | 追因、归档观察。隐藏条目也占序号 |
| 普通 `seq/id/actionId` | 一个授权流 | 过滤后从 1 编号为 `j1`、`j2`，按首次可见行动映射 `a1`、`a2`。`projectJournalEntry` 移除原行动和 presentation，无安全映射时不带行动 ID |
| `journalEpoch`、`afterOffset`、`head` | 实时 Journal | 流标识、从 0 开始的已消费位置、当前送达总条数 |
| `sequence`、`chat.entry.seq` | 连接内房间事件、聊天频道 | 分别用于 WS 确认和聊天历史，均不能推动 Journal 游标 |
| `publishOrder` | 会话内席位发布流 | 将获准 Journal、公开和个人获准聊天、投票与行动回执按发布顺序合并，再按席位连续编号 |
| `scope/order` | 正式档案事件页 | 只在该档案的投影范围内续读 |

`journalEntriesFor` 是领域查询。普通查看者先过滤再映射，最后应用 `afterSeq`。实时会话按**送达位置**分页。例如原第 41 条是待提交的公开事件，第 42 条是已收到的选人回执。真相流可能先读到 42 再读到 41，两条都应保留。普通玩家只看到本流的连续序号。客户端按 offset 放置，不能按原 `seq` 排序或通过序号差猜测隐藏动作。

### v19 补读流程

[协议定义](../../../packages/protocol/src/dto/game.ts)和[客户端同步器](../../../apps/web/src/features/game/adapter/journalSync.ts)共同约束以下行为。

1. `session.get` 或 `session.updated` 提供 `game.journalHead/journalEpoch`。`epoch` 由 `gameId`、冒号和 `public/seatN/truth/revealed` 组成，按不透明字符串使用。改变游戏、查看范围或代次，先清旧行、去重表、游标和错误。
2. `session.journal` 只传 `{roomId,afterOffset,epoch}`，不传 `limit`。完整读取从 0 开始。Web 首次拿到非空快照会先取 `max(0, head - 500)` 之后的近期窗口，再按公开的 `phase.changed` 和用户选择向前补页。延迟回执自带的旧日期不足以证明某阶段已读全。
3. 响应 `{entries,head,epoch,hasMore}` 每页至多 500 条且整页 JSON 至多 262,144 UTF‑8 字节，包括元数据和分隔符，不含 WS 外层信封。页内 ID、序号不能重复。请求代次过期时服务端忽略旧 offset，从当前流的 0 开始。
4. 同代次下一位置为 `afterOffset + entries.length`，按 `hasMore` 补读。字节上限可使不足 500 条的页面仍有后续。新代次响应视作第一页，先清空再合并。空页不忙循环，同代次较小的旧 head 不回退进度。揭示时重建，禁止跨代次按相同 ID 拼接。
5. 同步器一次只运行一个拉取循环。过期请求成功或失败均不得更新新代次。暂时错误从 500 ms 开始退避，倍增至 10 秒。失去会话、成员或读取权限立即清空，等待权威刷新。断开或销毁清理重试任务。读页绕过 WS 响应缓存，仍鉴权及限流，不建立订阅。

排障时按 `gameId → viewer → audience → 是否释放 → epoch → offset` 逐项比对。可复核[房间日志测试](../../../packages/room/test/game-journal.test.ts)、[协议测试](../../../packages/protocol/test/)和[档案测试](../../../apps/server/test/rooms/game-archive.test.ts)。新增事件还需检查严格联合、分类映射、受众特例、普通视角去标识和[用户可读文案](../../guides/development/journal-copy.md)。
