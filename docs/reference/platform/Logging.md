# The TickTale · 统一对局事件日志

本文描述当前已实现的对局日志。唯一契约位于 `packages/core/src/journal/index.ts`，由 core 主出口导出；protocol 直接复用 schema，Web 直接保存和渲染 `JournalEntry`。角色能力、实际送达、机制结果共同形成事实时间线，界面文案不构成另一份日志模型。

对局与日志目前保存在服务进程内存。浏览器刷新可重新读取同一存活会话；服务进程重启会丢失房间、对局、日志和待决策。账号存储及终局胜率战绩不等于完整对局持久化。本轮没有数据库日志、事件重放、崩溃恢复、跨节点恢复或新的运行日志基础设施。server 现有 logger 只用于运维排障，不是对局事实来源。

配套：[Architecture.md](../../design/engine/Architecture.md)、[ProjectStructure.md](../../design/platform/ProjectStructure.md)、[Runtime.md](../../guides/operations/Runtime.md)、[通信指南](CommunicationAndStorytellerDevelopment.md)。历史开发过程留在日期化 TaskLog 中；当前实现以本文及源码为准。

## 模型与严格校验

`GameState.journal: GameJournal` 的结构为 `{ entries: JournalEntry[], revealed: boolean }`。条目字段为：

| 字段 | 当前含义 |
| --- | --- |
| id / seq | 条目身份与序号；权威存储为局内追加顺序，普通查看者的输出重新编号，见下文 |
| day / phase | 事实发生时的天数与 day/night 阶段；不存伪造的真实时间戳 |
| category | 由 event 唯一推导，写方不能自行分类 |
| audience | public、seat（含 seat）或 truth |
| actorSeat? / actionId? | 实际行动座位及关联行动；信息归属优先读 recipientSeat，选择归属读 chooserSeat |
| event | `JournalEvent` 严格判别联合，全部载荷由 core 定义 |

导出 schema：`journalCategorySchema`、`journalAudienceSchema`、`gameInformationSchema`、`journalEventSchema`、`journalEntrySchema`、`gameJournalSchema`。类型由这些 schema 派生，包括 `JournalCategory`、`JournalAudience`、`GameInformation`、`JournalEvent`、`JournalEntry`、`GameJournal`。

所有对象拒绝未知字段，未知事件拒绝写入。category 必须匹配 event，公开事实必须为 public，收件/选择事实必须属于实际收件/选择座位，其余机制事实必须为 truth。`privateState.changed` 尽管名称含 private，也始终只向真相查看者开放。普通信息中的玩家引用只有 `{ seat }`，不携带真实身份、生死或状态；间谍魔典只通过临时授权视图展示，真实或准备的座位行都不属于日志信息，也不进入说书裁定答案或行动参考。

字符串最多 4096，事件中的有界数组最多 1000，座位为 1–1000 的整数，数值必须有限并按各字段约束校验。单条完整 JSON 的 UTF-8 大小最多 `MAX_JOURNAL_ENTRY_BYTES = 65536` 字节。解析产生分离数据，追加条目递归冻结；历史身份与信息不能被当前状态回写。通用 `JsonObject/JsonValue` 仍用于插件记忆和决策参考，不能替代事件或信息联合。

## 五类与事件

筛选项固定为全部及以下五类，顺序由 `JOURNAL_CATEGORIES` 决定；无内容的类别也显示，不随角色新增按钮。

| category | 中文 | event.type |
| --- | --- | --- |
| process | 对局进程 | game.started、game.ended、phase.changed |
| publicAction | 公开行动 | public.claim、declaration.resolved、nomination.made、vote.cast、vote.settled、execution.resolved |
| ability | 角色行动 | choice.made、choice.passed、information.received、grimoire.display、action.started、action.resolved、death.resolved |
| state | 状态变化 | life.changed、life.announced、effect.changed、status.changed、privateState.changed、identity.changed |
| ruling | 说书裁定 | ruling.made、registration.resolved、setup.applied、rule.applied |

类别是事实用途，不是权限。状态变化中的 `life.announced` 公开，角色行动中的 `death.resolved` 等机制事实为 truth；收件/选择事实属于实际玩家，而行动开始和机制结果为 truth。

公开声明的角色猜测目标只存座位引用；结构化 Slayer 声明保存 target/intentId，declaration.resolved 只保存 actor/ability/target/intentId/died，不暴露真实身份、醉毒或消耗原因。同一声明意图幂等，真假猎手共用说书确认仪式。公开投票在结算时汇总为一条 `vote.cast`：按指针顺序记录每个有资格座位的赞成/未赞成及是否消耗幽灵票，界面再按立场分组展示，不再逐座成条；被声明打断时打断事件先落账，汇总条目仍在结算时追加。结算记录实际票数（允许带符号）、门槛、平票、作废和通过/拒绝。改票来源另记 truth 裁定。处决记录 `died`，处决已死玩家不会伪造一次死亡。

死亡结果区分 killed/prevented/noChange，保留 sourceSeat、tags、实际生效的 preventedBy，以及说书人穿透时已有正向候选的 bypassedPreventions；防护来源只给 truth。实际翻面为 `life.changed`，桌面公告为独立的 `life.announced`。效果记录创建、暂停、恢复、结束等实际层变化，聚合醉毒状态仅在聚合值变化时记录。没有变化、失败的事务不制造事实。

## 写入 API 与行动因果

宿主 API：

- `journalCategory(event)` 推导类别。
- `recordGameEvent(state, input)` 校验、盖 id/seq/day/phase 戳后追加。
- `prepareGameEvents(state, inputs)` 一次性校验并冻结完整批次，但不修改状态；前者复用这个实现。
- `revealJournal(journal)` 开放终局真相。
- `copyJournalEntry(entry)` 返回分离副本。
- `resolveJournalViewer(viewer, setup)` 解析查看者权限。
- `journalEntriesFor(journal, viewer, { afterSeq? }?)` 返回授权结果。
- `projectJournalEntry(entry, { seq, actionId? })` 生成相同 schema 的安全查看者元数据，id 为 j 加 seq；没有安全映射时去掉原 actionId。

`JournalInput` 只有 audience、event 和可选 actorSeat/actionId。`JournalState` 包含 gameId、dayNumber、phase、journal。效果事务先用 `prepareGameEvents` 验证全部事实，再同步提交权威记忆、效果、版本和整批条目，随后通知；校验失败全部不变，提交后通知失败不撤销已提交事实。准备和提交之间不能 await 或允许其他日志写方介入。

插件通过真实上下文使用以下语义接口；宿主自动记录选择、收件、登记、实际状态和死亡，角色不重复写这些事实：

```ts
ctx.action.id; // 当前行动，未进入 scope 时为 undefined
await ctx.action.run('abilityKey', async () => {
  // choose、inform、kill、update 等实际操作
  ctx.action.resolve({ outcome: 'effective' });
}, { parentActionId }); // 第三个参数可省略
ctx.action.rule(rule);
ctx.action.state({ key: 'protection', targetSeat, state: 'active' });
await ctx.inform(info); // GameInformation，送给本人
await ctx.informPlayer(target, info); // 送给明确的其他收件人
```

`run` 记录 action.started，嵌套行动记录父行动，finally 恢复上层作用域。异常原样传播，不自动制造 pass 或成功结果；角色明确调用 resolve，outcome 为 effective/ineffective/noChange/passed/scheduled。truth 的开始事实区分 ability role、真实 sourceRole 和 actual/simulated。行动 ID 是不含角色、效果路径或模拟身份的 opaque 值。

顶层 `actionId` 关联当前转变所在行动；`originActionId` 关联效果或延迟动作最初来源，二者不能互换。效果结束时仍保留创建行动的 origin；普卡跨夜结算用新的 settlePoison 行动，并指向前夜 poison 行动。choice/inform 在当前作用域发生时共享当前 actionId；规则与私有状态也在当前 scope 盖戳。truth 的 referenceMessage 和 consideredSeats 记录计算参照与考虑目标，不会替换玩家实际收到的内容。

被接受的玩家选择自动记录 choice.made，合法可选空选择记录 choice.passed；拒绝或网关错误不能冒充放弃。明确决策放弃与网关关闭失败分开处理，后者不制造弃票。被接受的说书人答案记录 ruling.made；typed confirmation 规范为 boolean true，魔典准备答案完全不写入。答案只能是有界标量、座位/角色数组、GameInformation 或严格登记部分值，不能塞任意 JSON。

## 三种独立事实与身份收件

玩家选了谁、实际收到什么、机制上发生什么分别记录。醉毒、模拟、免疫、隐藏来源和 truthful reference 不能通过个人回执泄漏。

`information.received` 保存 recipientSeat、可选 displayRole、channel（ability/setup）和 `actualMessage`。displayRole 是发生时执行/显示身份，不从玩家当前角色补齐；缺失时界面显示“当时角色未知”。给其他收件人的回执省略来源身份；个人筛选先看 recipientSeat，不能因 action actor 不同或终局揭示把他人的信息当成自己的。

当前 13 种 GameInformation：identity、evilNeighborPairs、evilNeighborCount、twoPlayersOneRole、demonAmongTwo、playerRole、executedRole、noTownsfolk、noOutsiders、noMinions、noExecutionToday、evilRecognition、demonBluffs。0、false、空结果、实际角色列表均为有效内容，不能被 truth 参照或当前真实身份覆盖。

引擎在所有 onSetup 完成且 onDealt 成功返回后，为实际交付的每份认知身份写 setup identity 回执；失败的部分发牌不制造身份回执。酒鬼收到的是伪装身份。换角本身的 truth identity.changed 不等于通知本人：小恶魔继承、红唇女郎接任通过显式 informPlayer 交付 identity。房间与前端只据 channel 为 setup 且 actualMessage.type 为 identity 的回执更新认知，不据真相换角或 displayRole 推测新身份；ability 通道的 identity 假信息仍原样保存并展示，不改变认知身份。历史 displayRole 可仍是换角前身份。

## 权限、提交与公开生死

| 查看者 | 未揭示时可见 |
| --- | --- |
| 说书人、设置允许的全真相旁观者 | 全部已提交事实及允许临时送达的收件/选择 |
| 座位玩家 | public 加属于该座位的 seat 事实 |
| 普通旁观者 | public |
| 终局揭示后的所有人 | 全部真相历史 |

`projectGameView` 输出 journal，可用 `withJournal: false` 省去内容。网络快照只含 journalHead/journalEpoch，不携带整本日志。公开生死由 `life.announced` 重放，或由宿主在提交边界维护的 publicAlive 表给出；仅改变真实 alive 或写 death.resolved/life.changed 不会提前公开夜死。终局先对齐公告再揭示。

GameSession 从已提交 baseline 发布公开/真相状态；任意 append 不触发工作状态广播。临时送达白名单为 seat audience 的 information.received、choice.made、choice.passed、grimoire.display：同一命令继续等待或稍后失败时，已送达的信息与已接受选择仍可读取。工作中的公开事实和机制真相等待 commit；commit 跳过已送达条目，避免重复。通知合并让当前异步收件/选择链完成后再发布 head，保持实际收件可查询。

## 内部序号与网络送达位置

core 权威条目的 seq/id，以及 truth/revealed 元数据保留内部追加顺序。`CommandResult.journalSeq` / `CommandJournalRange` 是内部命令追加区间，不能直接当玩家游标。core 的 `journalEntriesFor` 对普通查看者先过滤，再将 seq 编为 1..N、id 编为 j1..jN，按首次可见行动分配 a1..aN，最后应用 afterSeq。插入隐藏事实或完全隐藏的行动不会改变普通玩家序列化结果。

网络遵循实际送达顺序：同一行动中较新的私密回执可先送达，较旧的公开事实稍后提交。普通网络流用 seq=offset+1、id=j 加 seq，并在每条流内保留可见行动映射。truth 流保留原 seq/id，但同样按送达顺序分页，因此页内原 seq 可以倒序；揭示后改为完整权威时间顺序。界面按接收顺序追加，不对揭示前的流擅自排序。

协议仅支持 v7：

```ts
// session.get / session.updated 中的 game
{ journalHead: number, journalEpoch: string }
// session.journal 的请求 payload
{ roomId: string, afterOffset: number, epoch: string }
// JournalPageDto（不另定义条目 DTO）
{ entries: JournalEntry[], head: number, epoch: string, hasMore: boolean }
```

afterOffset 是本流已消费条数，从 0 开始，下一页为旧 offset + entries.length；head 是当前总送达条数，不是原 seq 或本页尾号。始终依据 hasMore 继续，字节受限页可能少于 500 条。每个页面最多 `JOURNAL_PAGE_SIZE = 500` 条，完整页面 JSON（包括元数据、括号和逗号）最多 `JOURNAL_PAGE_BYTES = 262144` UTF-8 字节，不含外层响应信封；预算预留 hasMore:false 的较长表示，单条合法事件可装入，未读完时保证前进。客户端不能指定 limit，协议拒绝未知字段、重复 id/seq 和越界页面。

epoch 为 gameId 加 scope（public、seatN、truth、revealed），不含角色、状态或行动计数。请求 epoch 与权限当前 epoch 不同，服务端忽略旧 offset，返回当前 epoch 的第一页。membership 与查看者权限每次重验；读取绕过响应重放/指纹缓存，但不绕过认证和现有 socket 限流，也不创建订阅或广播。

客户端在 game、epoch 或权限范围变化时立即清空旧条目与 cursor；揭示从 0 重拉，跨 epoch 不合并相同 ID。响应 epoch 与请求不同也按新 epoch 第一页处理。单个异步拉取循环贯穿 generation，旧成功/旧失败不修改当前 cache/error/retry，完成后继续当前 generation。仅当前失败重试（500ms 起，倍增到 10s）；成功、重置、断连和销毁清理重试。权限拒绝立即清空内容等待权威刷新。较低的同 epoch 旧 head 不倒退 cursor，无进度空页停止循环。个人信息卡从实际回执派生，ID 含 epoch，终局仍按实际收件人筛选。

临时魔典生命周期按 recipientSeat 校验 seat audience；提交时不重复已送达的生命周期事实。授权结束或终局揭示只留下这些无秘密载荷的事实。Web 的个人日志同样按实际收件座位筛选。

聊天通过独立的 chat.send/chat.history 契约传输，不混入对局 JournalEntry。协议保持 v7，session.get、session.journal、chat.history 和 grimoire 操作每次重验权限，不重放缓存中的秘密快照。

## 前端摘要与完整记录

Web 的全局日志、个人能力日志、黎明结算和终局关键事件默认展示摘要，按昼夜分组。相同 actionId、阶段和收件归属的选择、回执与机制结果可合并成一条叙述，公开事件打断时保留其发生顺序。没有关联信息的旧条目逐条呈现。分类筛选按摘要包含的原始事件类别匹配，「完整记录」则逐条展示该类别的原始事实，每条摘要也可展开明细。

个人能力历史只使用本人 seat audience 的选择及回执，终局揭示后仍采用当时的认知角色和实际收到的信息。信息卡片收在可展开区域，已经进入日志的历史选择不再重复铺开。说书人和真相复盘摘要可以比较 referenceMessage 与 actualMessage，具体醉毒原因从历史 status.changed 推导。缺少历史依据时使用「本次能力失效」或「实际告知」，裁定者不详时使用第三人称。多个合法提示和模拟参考保留其原有语义。

摘要和详情只读取已授权条目。内部行动编号、效果编号和机制参考集中在明细及完整记录。魔典保留获准、打开、收起和结束事实，摘要突出是否实际查看，展示过的座位内容仍通过临时能力视图提供。前端文案清单见 [journal-copy.md](../../design/ui/journal-copy.md)。

## 当前 23 个角色的记录矩阵

action key 仅描述角色行动，不新增分类。被动角色在实际触发、采纳或登记时记录，不为日常无效果检查制造行动。

| 角色 | action key / 宿主事实 | 当前语义与边界 |
| --- | --- | --- |
| 洗衣妇 washerwoman | information | 全部合法健康组合交说书人选择，实际组合回执独立于真相参照 |
| 图书管理员 librarian | information | 外来者组合或 noOutsiders，确切缺省信息照实送达 |
| 调查员 investigator | information | 按登记爪牙及合法组合裁定；模拟/醉毒只送实际假信息 |
| 厨师 chef | information | 登记邪恶相邻对计数，含 0；考虑座位只入 truth |
| 共情者 empath | information | 按存活邻居与登记阵营计算，回执只含实际计数 |
| 占卜师 fortuneteller | divination；redHerring 裁定 | 干扰项初始化一次，模拟不创建；实际 yes=false 也保留 |
| 送葬者 undertaker | executionInformation | 真正处决死亡后给登记角色，否则 noExecutionToday；模拟记忆独立 |
| 僧侣 monk | protection；privateState protection | 接受选人、实际建立/结束保护分别记录；防护成功与受袭不通知本人 |
| 守鸦人 ravenkeeper | deathInformation | 夜死时选活人/死人/自己，按登记送达；白天不伪造行动 |
| 士兵 soldier | 宿主 death.resolved | honored preventedBy / pierced bypassedPreventions 只入 truth，无受袭回执 |
| 酒鬼 drunk | setup、identityEffect；委托模拟角色 key | 伪装设置与永久效果独立行动，模拟角色自身行动只记一次；历史保留伪装身份 |
| 管家 butler | master；privateState master | 主人建立/结束仅实际变化记录；房间按主人首次有效举手锁存本轮解锁，不在最终计票时撤销管家有效票 |
| 圣徒 saint | 宿主 winCondition；saint-executed | 实际被采纳的处决败局裁定含 winner；夜死、失效及无变化不制造裁定 |
| 男爵 baron | setup；outsiderDelta | 配置 +2 只正式记一次，普通玩家不收到机制成功回执 |
| 投毒者 poisoner | poison；宿主 effect 生命周期 | 接受选择与失效结果分别记录；暂停、恢复、黄昏结束保留原来源 |
| 小恶魔 imp | recognition、kill、succession | 互认/伪装清单按收件人；自杀继承实际换角并明确交付新 identity |
| 普卡 pukka | recognition、poison、settlePoison | 生效的 poison 为 scheduled，被保护终止为 noChange；跨夜结算保留 parent/origin；回调异常不假记成功或提前清旧毒 |
| 镇长 mayor | redirect；宿主 winCondition | 采纳转移及三活胜局进 truth；失效与无变化不制造成功 |
| 猎手 slayer | shot；abilityConsumed | 公开声明与隐藏推理分离，消耗、目标与实际死亡各记事实 |
| 贞洁者 virgin | nomination；abilityConsumed、immediateExecution | 首次提名消耗与采纳的立即处决裁定分离，普通只看公开提名/结果 |
| 间谍 spy | grimoire；宿主 registration.resolved | 魔典实际行及醉毒准备行只存临时授权；grimoire.display 仅记录授权、打开、收起、结束；行动开始/完成及登记采纳进 truth |
| 红唇女郎 scarlet-woman | takeover | 合格死亡后的实际接任记录换角与明确 identity 回执；关联父行动 |
| 隐士 recluse | 宿主 decision / registration.resolved | 按 reading 采纳的登记结果入 truth；缓存重复查询和未触发检查不制造个人回执 |

## 现有验证入口

core 的 journal、projection、host-regression、context、death/effect/voting 测试覆盖严格 schema、不可变历史、普通序号保密、事务原子性、行动因果、错误与放弃区分。characters 的角色单测、trusted-characters 和 Pukka 真实宿主测试覆盖全部 23 个当前角色、醉毒/模拟、隐藏保护、身份收件与延迟来源。

room game-journal 测试覆盖提交/临时送达、权限、隐藏历史等价、epoch、数量/UTF-8 页面边界及进度。protocol journal-contract/version 测试保证同一 schema、严格请求及旧协议拒绝；server 真实 HTTP/WS 测试覆盖推送 head 后拉取实际回执。Web journal-rendering/categories/sync 与 remote-adapter 测试覆盖全部 26 种事件、13 种实际消息、固定分类、历史身份、0/false、权限清缓存、过期响应和重试。完整验收还包括各包 typecheck 与 Web 生产构建；具体命令和结果属于实施报告，不表示数据库恢复或浏览器视觉验收已经实现。
