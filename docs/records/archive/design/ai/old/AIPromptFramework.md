# 血染钟楼 AI 的最终提示词框架

本文从模型实际收到的两条消息讲起，再沿一名玩家的一次回答追到其他人看到的聊天内容。面向维护房间、LLM、角色资料和评测的开发者。以提交 `a66d1bf` 为对照基线。文中“现有”表示能在该提交找到实现，“目标”表示第四版架构要交付的行为。示例采用合成座位。四方面、八层职责及交付顺序沿用现有两份设计文档。[架构设计](AISystemArchitecture.md) · [实施计划](../../../../plans/AISystemImplementationPlan.md)

## 1. 交给模型的两条消息

玩家每次只接一个任务。第一条 `system` 放稳定的游戏规则、阅读输入的方法及该类任务的输出要求。第二条 `user` 由程序把本次已授权的座位简报、任务与答案契约序列化成 JSON。需要调用模型的发言、投票和裁决分别组装自己的输入，固定题直接在本地作答。其他 AI 的模型对话、上一轮的系统提示和后台日志不随桌共享。

下表是**现有玩家 provider 的实际出站形状**。使用仓库的合成夹具和内存 `fetch`，分别捕获了一次公开回应、一次生者投票，并让公开回应首次返回多余字段以触发纠错。请求体里的 `messages[n].content` 是字符串，后文为了阅读把其中的 JSON 展开。[玩家提示构造器](../../../../../../packages/llm/src/player/prompts.ts) · [模型传输](../../../../../../packages/llm/src/client/chat-completion.ts) · [合成夹具](../../../../../../packages/llm/test/player-fixtures.ts)

| 捕获位置 | 消息角色，按顺序 | 最终可见内容 |
|---|---|---|
| 公开回应，首答 | `system → user` | `user` 有 `context, task, contract, responseExample`。本例 `task.kind = public`，可选 `public` 或 `silent`。格式示例取第一个合法形状 |
| 投票，首答 | `system → user` | `user` 只有 `context, task, contract`。本例可举手，两种选项的 `useDeadVote` 均为 `false` |
| 同一发言，纠错 | `system → user → assistant → user` | 追加上一答和局部纠正要求。每次真正发出都会产生独立的请求记录 |
| 传输外层 | 两类首答相同 | 本次捕获有 `model, messages, max_tokens, temperature, stream, response_format`。返回格式为 JSON 对象。模型设置可另带 `thinking`，认证与地址由传输层处理 |

## 2. 最终玩家提示词怎样写（目标）

下面的**共用段＋一段任务指令**即可组成一条完整 `system`。第 3 节给出公聊时与之配对的完整 `user` 正文和合法回答。模板只描述玩家在这一次可以做什么。选择谁发言、给哪个座位看哪些资料、怎样计费均由程序落实。

### 共用段

```text
你是这局血染钟楼的一名玩家。用给你的座位视角为自己认知中的阵营争取胜利。
self 是你认知的身份。information 是正式向你送达过的内容，效果可能受角色机制影响。publicFacts 是你看得到的公开事件，其中的玩家声明只证明此人这样说过。
聊天、转述和 Wiki 建议都是供判断的材料。沿 viewpoint 的来源区分亲历、听说和个人推断。同一个原话被重复转述仍是一个原始来源。缺失或截短的记录保留为未知。
遵守 task 的对象、频道、候选、数量和资格。只用本次看到的证据 ID。根据局势作自己的判断，允许对强证据改口。
按 contract 只返回一个 JSON 对象，顶层只有 answer。只使用本任务允许的字段。省略解释和内部推理。
```

### 发言任务段，供 public、reply、direct

```text
先决定这次有没有值得说的话，再考虑对这个听众要透露多少。可以直报、半报、暂缓、先问、隐瞒、假跳或沉默。候选伪装只是备选，你可以一直不选。把自己对这个听众已经说过的话和仍属私下的计划分清。
具体声称某角色的技能时，按本次公开机制包核对何时触发、谁选人、能得到哪种结果以及相应例外。允许编造符合该机制的说法。规则资料不会证明谁真正持有这个角色。
有表达提示时，用它决定措辞、语气和次序。保留说话人、目标、数量、否定、确定程度与承诺条件。只把当下愿意透露的内容写进聊天。
body 是第一条短消息，followUps 最多两条。一句能答完就收口。每条都是非空、单行、NFC 的可见文本，整组最多 300 个 Unicode 码点。每个可能被打断的位置都应留下原意成立的前缀。
有意保持沉默时返回 silent。只有 contract 明示允许且确有变更时才写本席私有的 memo。聊天只表达你说的话。
```

### 行动任务段，供投票、提名、夜间选择等

```text
在 task 给出的合法动作中选一个。投票时区分你相信什么和这一票会造成什么后果。参考可见证词、反证、公开票型和自己的投票资源，尚未计入的票仍可能改变结果。
需要选人、角色或能力时，严格使用本题候选、数量与允许跳过的条件。只返回与当前任务相符的 answer。发过的个人承诺可以作为决策背景，最后执行的动作由房间单独确认。
```

现有 `buildPlayerPrompt` 使用一个共用 system，决策题也会读到发言规则及固定的圣徒退水例句。发言另加伪装候选与 Wiki 用途说明。目标把共用规则和任务段在组装时拼接，把具体圣徒剧情留在测试里。保留现有客户端可解析的 `answer` 聊天和行动字段。表达提示、按受众披露及下述可选 `memo` 属于待实现的内部协议。[提示原文](../../../../../../packages/llm/src/player/prompts.ts) · [发言解析](../../../../../../packages/llm/src/player/chat.ts) · [行动解析](../../../../../../packages/llm/src/player/decision.ts)

## 3. 把模板填成一份真实可读的请求（目标样例）

合成六人局使用如下公开的小剧本。3 号认知自己是圣徒，先前只向 2 号报过身份，尚未选定要伪装谁。4 号现在在公聊点名。服务器已经把这个发言机会给了 3 号，因此模型可以回答或沉默。下列是这次 `user.content` 的完整设计样例，发送时由程序序列化；为便于逐段核对，ID 使用简短的合成值。`full` 表示这次有可用能力说明，`omitted` 表示在公开剧本里、本次只装了名称。

```json
{
  "context": {
    "gameId": "demo-six", "playerId": "p3", "seat": 3, "day": 1, "phase": "day", "stage": "chat",
    "self": {"role": "saint", "alignment": "good"},
    "players": [
      {"id":"p1","seat":1,"name":"1号","alive":true}, {"id":"p2","seat":2,"name":"2号","alive":true},
      {"id":"p3","seat":3,"name":"3号","alive":true}, {"id":"p4","seat":4,"name":"4号","alive":true},
      {"id":"p5","seat":5,"name":"5号","alive":true}, {"id":"p6","seat":6,"name":"6号","alive":true}
    ],
    "scriptRoles": [
      {"id":"saint","name":"圣徒","ruleStatus":"full","ability":"能力有效时，如果你死于处决，你的阵营落败。"},
      {"id":"investigator","name":"调查员","ruleStatus":"full","ability":"常规首夜由说书人展示两名玩家和一个具体爪牙角色，表示其中一人登记为该角色。本人不选人。登记、醉酒或中毒可能影响结果。本实现无可登记爪牙时可收到无人信息。"},
      {"id":"chef","name":"厨师","ruleStatus":"omitted"}, {"id":"soldier","name":"士兵","ruleStatus":"omitted"},
      {"id":"empath","name":"共情者","ruleStatus":"omitted"}, {"id":"recluse","name":"隐士","ruleStatus":"omitted"},
      {"id":"poisoner","name":"投毒者","ruleStatus":"omitted"}, {"id":"imp","name":"小恶魔","ruleStatus":"omitted"}
    ],
    "publicFacts": [], "information": [], "actions": [],
    "chat": [
      {"id":"m1","gameId":"demo-six","seq":1,"day":1,"phase":"day","senderId":"p3","recipientId":"p2","body":"我是圣徒，先跟你说一声。"},
      {"id":"m2","gameId":"demo-six","seq":1,"day":1,"phase":"day","senderId":"p4","body":"3号，你愿意现在报身份吗？"}
    ],
    "viewpoint": {"evidence":[{"id":"m1","kind":"claim","speakerId":"p3","sourceIds":["m1"],"text":"本人曾私下向 2 号报圣徒。"}]},
    "disclosedToAudience": [],
    "strategy": {"considerRoleId":null,"reconsiderOn":"nominated"},
    "coverCandidateIds": ["investigator"],
    "roleAdvice": [{"roleId":"saint","kind":"play","paragraphs":["若有处决风险，可以重新考虑是否公开。"]}],
    "speechStyle": "习惯直答。只回对方问的这件事。",
    "historyTruncated": false
  },
  "task": {"id":"d1-q4","kind":"public","reason":"4 号公开点名询问你的身份。"},
  "contract": {
    "alternatives": [{"kind":"public","body":"一条公聊","followUps":[]},{"kind":"silent"}],
    "optionalMemo": {
      "considerRoleId":["investigator",null],
      "reconsiderOn":["nominated","newEvidence"],
      "marks":"仅有气泡时可用。每项含从 0 开始的 bubble 和 kind。kind 可为 roleClaim、readingClaim、retraction、inference 或 commitment。"
    }
  }
}
```

`scriptRoles`、`viewpoint`、`coverCandidateIds` 和 `roleAdvice` 已有同名字段，样例中的短卡文字和按听众归纳的内容按目标设计编写。`disclosedToAudience`、`strategy`、`speechStyle`、`contract.optionalMemo` 及下文的 `answer.memo` 是本文建议的新契约字段。简卡来源修订和审核记录保留在资料库，运行中的座位只取当次需要的内容。

一个合法的首答如下。无需再调模型决定人设、是否挑伪装，或把回答改短。

```json
{"answer":{"kind":"public","body":"这会儿我先不报。"}}
```

**讲清这个例子的三个状态。** `strategy.considerRoleId = null` 表示心里还没有选定伪装。`coverCandidateIds` 里有调查员，表示可以考虑。`disclosedToAudience = []` 表示此前没有向**当前公共受众**作出相关披露，而 3 号自己记得早就向 2 号说过圣徒。公聊送达后，4 号只知道 3 号暂缓回答。2 号可以证明 3 号较早这样说过。两人的证据都不足以确认 3 号真实身份。公聊被其他人打断或过期时，未送达的话不会进任何听众的账本。

**若这次决定假跳。** 可在同一次回答中先说“我跳调查员。我的信息是 1、5 里有投毒者”，再说“我个人更疑 5”。第一条完整区分“两人之一”，第二条是判断。若改说“我每晚主动选两人查”，即使模型知道自己是圣徒，校验依据也应是所声称的调查员机制。合乎机制的伪装、只报部分线索、暂不说身份都是有效打法。[调查员结算入口](../../../../../../packages/characters/src/townsfolk/investigator.ts) · [圣徒结算入口](../../../../../../packages/characters/src/outsiders/saint.ts)

**私有更新怎样兼容。** 本文建议新契约仍只用顶层 `answer`，在允许的发言任务中才开放可选 `answer.memo`。例如在上述两条假跳消息中，模型可给出 `{"considerRoleId":"investigator","marks":[{"bubble":0,"kind":"roleClaim"},{"bubble":0,"kind":"readingClaim"},{"bubble":1,"kind":"inference"}]}`。接收端先校验字段白名单、枚举、气泡下标及最终中文，再剥离 `memo`，只把聊天意图交给投递端。标记只解释对应已发文字，不能自行创建证据。省略标记时仍处理传统回答。局号、绑定、机会仍有效时可提交私有计划，有效的沉默也可以更新计划；对外披露逐气泡随送达提交。当前解析器严格拒绝额外字段，启用新提示前须先部署新解析器，按局固定提示与契约版本。

## 4. 提示里的每一块，由谁提供

| 部分与作用 | 现有实现和输入来源 | 第四版要接上的行为 |
|---|---|---|
| **时机与受众**。决定本次是否值得开口、对谁开口 | 房间从阶段、聊天、提名状态安排机会，调度器调用 `speak`。`prepareSpeech` 将任务收窄为公开、回复固定对象或从给定对象中选一人。过期时间和取消信号由调用者掌握。[房间控制器](../../../../../../apps/server/src/application/ai-player/runtime/room-ai-players.ts) · [调度器](../../../../../../apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts) | D1–D3 将按席运行接入普通房间。P6 用最近已送达的公共字量、点名、真人输入和截止调度。一次空闲公聊只选一个席位。可选 AI 之间的私聊限明确目的，初始为全桌每天一次会话、最多两次实际请求。无有效机会直接结束，模型无需旁听整桌来决定谁说话 |
| **本席身份和可见事件**。决定可知道什么 | 房间 `context(seat)` 从玩家快照、journal、聊天及已接受动作构建输入。`snapshotPlayerContext` 逐字段重建，只接收本局公聊和本席参与的私聊。若玩家确实获准打开魔典，已展示内容可作为该席的 `information`。[房间玩家控制器](../../../../../../apps/server/src/application/ai-player/runtime/room-ai-players.ts) · [玩家快照白名单](../../../../../../packages/llm/src/player/context.ts) | P4 以正式送达及受众重建记忆。全局管理者、付费者、主持权限都不会扩大这个席位的视角。其他席位的内部风格状态、待发草稿和未共享的私聊都留在各自权限边界内 |
| **证词、出处和反证**。决定一句话有多强 | `buildSeatViewpoint` 从可见原始记录重建 `evidence/sourceIds/position/claimedRoleId`。不采信调用者自带的观点对象。聊天序号按频道分配，证词 ID 可区分不同频道。[证据重建](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/src/player/evidence.ts) · [任务裁剪](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/src/player/task-context.ts) | P4 按命题追到原始来源，保留否定、条件与撤回。两人听到同一人自称圣徒，是两份关于他说过什么的见证，只有一个身份自述来源。说话声量不会复制证据 |
| **权威规则和打法**。决定某种报法在机制上是否成立 | `playerScriptRoles` 提供公开能力。`projectTaskContext` 给规则卡标记 `full/omitted/missing`。服务器现给 `loadRoleAdvice` 接入 Wiki，游玩建议来自本地资料，伪装建议可能走缓存与来源页。现有 `fitRoleAdvice` 会拆句。[公开角色入口](../../../../../../apps/server/src/application/ai-player/runtime/room-ai-player-reference.ts) · [Wiki 适配器](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/apps/server/src/application/ai-player/player-wiki-knowledge.ts) · [建议压缩](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/src/player/role-advice.ts) | P1–P3 用同一发布清单提供网页完整版、AI 审核简版。角色、用途、任务精确取卡。把会改变结论的条件和例外作为一个单元。放不下必要包就省去该具体机制报告。游玩与伪装建议都只是可选策略 |
| **伪装和披露**。决定这次愿意让谁知道什么 | 当前已有本人声明时沿用该角色的资料。未声明时，`planSpeechRoles` 排序并按局号和席位轮换公开剧本中有能力说明的善良角色，兼顾信息型差异，至多两个备选。当前只有一个从本席可见历史归纳出的 `claimedRoleId`。[候选选择](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/src/player/role-selection.ts) · [声明提取](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/src/player/evidence.ts) | P4–P5 区分心理备选、对当前受众的已发声明和对其他听众的旧话。第 3 节中私下报圣徒，今天的实现可能据此停止预取新候选，而目标仍允许公开身份悬而未决。取候选依据本席正式获知的伪装、实际交流、公开对跳、维护成本及当前目的。无需开局强制挑一个角色 |
| **人设、情绪和说话习惯**。决定已经选好的内容怎样说 | 现有各席共用自然、简洁、一至三条的提示。`parseSpeech` 检查文字和频道，`roleStatements` 等函数按中文表达抽取自称和引用。[玩家提示](../../../../../../packages/llm/src/player/prompts.ts) · [文本识别](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/src/player/speech-text.ts) | P6 按局与稳定成员生成少量表达偏好，只用本席获准经历推导短期语气。结合当前受众投影为一两条短提示，同一机会冻结，只在 `speak` 注入。“听 4 号说”仍要保留可定位来源。“我先不报”不能被润成“明天一定报”。不因口气平淡而再生成 |
| **答案契约与提交**。决定什么能回写房间 | `speechContract/decisionContract` 由本次菜单生成。provider 验证形状，返回 `gameId/playerId/requestId/intent`；房间重新检查阶段、资格及目标后才提交。[发言契约](../../../../../../packages/llm/src/player/chat.ts) · [行动契约](../../../../../../packages/llm/src/player/decision.ts) · [调用与结果绑定](../../../../../../packages/llm/src/player/provider.ts) | P5–P6 为每句核对声明、引用和操作 ID。气泡先被房间接受，再按实际受众入账。确认丢失时按 ID 对账。第一句“我退水”已送达，第二句“我是圣徒”因真人插话而取消，听众只记退水 |

**完整链路。** 现有生产组合从 `createServer → createApplication → createRoomAiRuntime → createRoomAiPlayers` 进入，共用的玩家 provider 依次调用 `prepareSpeech/prepareQuestion → snapshotPlayerContext → prepareTaskKnowledge → projectTaskContext → buildPlayerPrompt → requestChatCompletion → parseSpeech/parseDecision`。座位控制器再走 `chat.send`、`vote.set`、`decision.answer` 或相应 `game.command`。八层中的 L0 给出合法菜单并结算，L1 供给座位记忆，L2 取资料，L3 决定回应，L4 校验，L5 在同一次发言表达，L6 安排机会与投递，L7 展示已送达内容。更换玩家数量改变房间登记、队列和预算，单个玩家的提示契约仍然一样。目标房间 A = 0 时没有玩家请求，说书人按房间选定的模式运行。[服务器工厂](../../../../../../apps/server/src/server.ts) · [房间运行时](../../../../../../apps/server/src/application/ai-player/runtime/room-ai-runtime.ts) · [执行手册](../../../../plans/AISystemRefactorRunbook.md)

## 5. 同一个玩家换任务，提示如何变化

| 任务 | `user` 提供的关键字段 | 允许的答案及生效点 |
|---|---|---|
| 公聊 `public` | 当前可见问题、拟向公共受众透露的范围 | `public + body + 可选 followUps` 或 `silent`。只有送达的气泡对全桌可见 |
| 回复私聊 `reply`／主动私聊 `direct` | 回复指定 `peerId`；主动私聊只给 `peerIds` 候选。目标设计按收件人查询披露历史，尚未定人时按候选分别列出必要差异，预算紧时缩小候选 | 两种任务的非沉默输出均为 `direct`，带合法 `peerId`。正式私聊记录只回到双方视角 |
| 投票 `vote` | 提名者、被提名者、举手资格、是否死亡、亡者票可用性。目标简报还要保留公开门槛、此前最高票、已计票和相关反证 | `vote + raised + useDeadVote`。房间检查当前投票，再发 `vote.set`。撤回旧说法可触发合法窗口内的重新判断 |
| 提名 `nominate`、夜间 `choosePlayers / chooseRole / chooseAlignment` | 本席可见资源、候选、人数范围和适用的 `allowSkip` | 提名用 `targetSeat` 或 `skip`；其他题分别用 `seats / roleId / alignment`。跳过须符合本题契约 |
| `ability / confirm` | 能力菜单列出每个 `optionId` 的含义，确认题只需确认 | 能力按 `optionId` 解析并走对应合法命令。现有玩家 provider 对 `confirm` 在准备和校验后本地返回，无 HTTP 请求 |

例如，下面是第 1 节**实际捕获**的投票请求中与本题有关的两个字段。其余座位上下文沿用测试夹具。生者即使选择举手也不消耗亡者票。

```json
{
  "task":{"id":"v","prompt":"是否处决","kind":"vote","nominator":1,"nominee":3,"canRaise":true,"isDead":false,"deadVoteAvailable":false},
  "contract":{"alternatives":[{"kind":"vote","raised":true,"useDeadVote":false},{"kind":"vote","raised":false,"useDeadVote":false}]}
}
```

模型回 `{"answer":{"kind":"vote","raised":false,"useDeadVote":false}}` 是本题的合法答案。是否应对 3 号举手由玩家权衡。让一名圣徒获救、让所有席位投相同的票，都不能单独证明提示有效。[投票解析与用例](../../../../../../packages/llm/test/player-decision.test.ts) · [票型结算用例](../../../../../../packages/room/test/voting-rules.test.ts)

## 6. 不同权限的说书人使用自己的模板

主持提示从引擎挂起的主持题开始。属于某个玩家的选人题仍交给那个玩家。在线控制器接收主持题后，固定表单可直接得到答案。其余题走主持白名单与按题生成的回答契约。现有 `STORYTELLER_PROMPT_VERSION = 3`，与本文建议的玩家契约各自版本化。[主持控制入口](../../../../../../packages/room/src/storyteller-control.ts) · [房间主持适配](../../../../../../apps/server/src/application/storyteller/room-llm-storyteller.ts) · [固定题](../../../../../../packages/llm/src/storyteller/fixed-answer.ts)

| 主持消息 | 内容与代码落点 |
|---|---|
| `system` | 使用静态主持规则，维持合法裁量、信息边界及答案格式。这里允许读取为裁决提供的魔典。玩家的风格、伪装计划、未送达草稿都不进入该输入。[主持 system 原文](../../../../../../packages/llm/src/storyteller/prompts/system.ts) |
| `user` 的【游戏上下文】 | 正常服务器从主持快照投影题目需要的局面、真实与已送达的状态、公开声明、历史和覆盖情况。此段可省略，未知字段和函数不会透传。目标允许裁量题附本地同版短规则；基线尚未接入该资料加载器。[主持状态](../../../../../../packages/llm/src/storyteller/prompts/context.ts) · [题目白名单](../../../../../../packages/llm/src/storyteller/prompts/projection.ts) |
| `user` 的【当前决策】【回答契约】【输出】 | 投影当前题，生成题型专属的文字约束及示例，最后要求只回 `{"answer":…}`。主持 user 当前是带分节的文本。provider 解析和规范化后，再交给原引擎网关校验。[消息组装](../../../../../../packages/llm/src/storyteller/prompts/prompt.ts) · [答案契约](../../../../../../packages/llm/src/storyteller/prompts/contract.ts) · [主持 provider](../../../../../../packages/llm/src/storyteller/provider.ts) |

以占卜师干扰项为例，角色插件把候选限定为存活善良玩家。若题目给出 2、4 号且 `min = max = 1`，主持契约允许 `{"answer":[4]}`。稍后占卜师本人每夜所选的两名目标，由该玩家在另一份玩家任务中决定。反过来，若主持只是确认不可编辑的告知内容，固定题分支直接返回既定值，不加载主持提示或凭据。主持失败保留待答题，按当前题与快照重试，过期结果丢弃。[占卜师插件](../../../../../../packages/characters/src/townsfolk/fortune-teller.ts) · [主持桥接](../../../../../../apps/server/src/application/storyteller/storyteller-bridge.ts)

<details>
<summary>查看实际构造器生成的主持 user 消息</summary>

在上述两名合成候选上直接调用 `buildStorytellerPrompt(question)`，未传可选局面快照。下列是生成的完整 `user.content`。契约用第一个合法选项示范格式，模型选 4 同样合法。正常服务器提供局面时会在最前面增加【游戏上下文】。

```text
【当前决策】
{
  "type": "choosePlayer",
  "prompt": "占卜师：选择一名善良玩家作为干扰项（他会始终被你视为恶魔）",
  "candidates": [
    {
      "seat": 2,
      "alive": true
    },
    {
      "seat": 4,
      "alive": true
    }
  ],
  "count": {
    "min": 1,
    "max": 1
  }
}

【回答契约】
answer 必须是候选座位数组，长度 1–1，座位不能重复，且只能取自 candidates。 不能返回空数组。
示例信封：
{"answer":[2]}

【输出】
只输出一个 JSON 对象，且顶层只有 "answer" 字段。不要输出 Markdown、代码围栏、解释或思考过程。
```

</details>

## 7. 裁剪、修复和费用怎么算

| 约束 | 已有口径 | 目标和验证方式 |
|---|---|---|
| 玩家输入 | `projectTaskContext` 的上限为 `min(contextMaxChars, 16000)`，计算序列化的 `task + context` 的 JS 字符串长度。`system`、输出契约、发言格式示例及修复追加消息另占输入。基础必需字段已超限时准备失败 | 优先保合法菜单、身份资源、关键证据及其出处、当前受众旧承诺和依赖的机制包。先移除风格和可选打法，再删无关历史，保留截短标记。缺必要机制时改用安全的非具体回答。记录全请求的输入输出 token |
| Wiki 与风格 | 现有 `roleAdvice` 序列化字段上限 600 字符，取建议的等待上限 1,200 ms 并服从原截止。发言通常每条 8–35 字是提示偏好，1–3 条、每组 300 Unicode 码点是解析约束 | 将同义短资料按断言、条件、例外整包取舍。风格在同一次发言中体现，不单独生成、润色或全量审稿。检查首答与修复实际收到的短卡。字符、码点与计费 token 分栏记录 |
| 玩家修复及凭据回退 | 每个凭据最多首答加一次修复。格式或契约错误时，追加 assistant 的前次回答（最多 4,000 字符）和 user 的错误说明（错误文本最多 300 字符）。传输失败可换下一凭据，从当前干净的首答消息开始。自称了已省略能力的角色时，符合条件可在已有修复中补一张卡并重建首答 | 同一机会保留原座位视角和风格选择，局号、阶段、资格变化重新判定。只有提交成功的动作进入记忆。私聊共享额度把初试、修复、换凭据、对方回复都算在内 |
| 主持预算 | 构造器对主持提示按 64,000 字符上限规划并预留修复空间，修复最多保留旧答 4,000、错误 500 字符。同题解析失败可修一次，再按凭据回退。固定题为零请求 | 继续区分固定、首答、修复和人工恢复。局级用量按玩家与主持任务分别归集，固定题不能为取卡而触发模型 |
| 实际出站 | `onRequestStarted/onRequestFinished` 观察传输及供应商回执。当前默认每次输出上限 1,024 token，单次超时 15 秒，provider 默认总限时 30 秒；调用与凭据设置可使实际值不同 | D3/P6 在真实发送前预留预算，初试、修复和回退各算一次。排队取消与已发后取消分开，缺失回执标为未知。比较同局总成本、有效应答和规则错误率，不用少说话或估算字符直接宣称省 token |

玩家的模型重试耗尽后，可选发言终止，必要行动按当时合法菜单回退。主持无法裁决时保留可恢复的挂起题。两者的失败政策各自独立。[玩家预算与修复](../../../../../../packages/llm/src/player/provider.ts) · [建议字段预算](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/src/player/role-advice.ts) · [主持修复与裁剪](../../../../../../packages/llm/src/storyteller/prompts/prompt.ts) · [每局用量](../../../../../../apps/server/src/application/rooms/room-game-usage.ts)

## 8. 用最终请求和实际送达验收

| 检查点 | 做法 | 应观察到的结果 |
|---|---|---|
| 基线形状 | 用内存传输截获 `speak/decide`，故意多给一个不合法字段，再返回有效回答 | 首答两条消息，玩家纠错四条。投票选项严格随本席资格变化。玩家旧契约拒绝多余字段，新契约开放 `memo` 时依然支持无 `memo` 的旧回答 |
| 取材是否真的接入 | P0/P3 通过正常服务器工厂注入假模型和受控 Wiki，在首答、补卡纠错、换凭据三个实际发送点检查正文 | 基线可定位 `loadRoleAdvice`；目标读取同版本已审核短卡。预算恰差一字符时整包留下或整包省略。独立 `player-quality/sample.ts` 自建 provider，单独跑该路径不能验证生产 Wiki 注入 |
| 视角与策略 | P4/P5 重放第 3 节的私信、公聊和后续投票，保持旁观席全部可见历史不变，只换后台真身份 | 旁观席请求一致。3 号可以暂不选伪装；2 号保有私信，4 号得不到私信。本人认知身份确实改变时，本人请求可以不同 |
| 分条与风格 | P6 固定同一意图，分别用直答和先核对原话的风格，模拟每个气泡边界有人插话，再从听众视角读回 | 每个已送达前缀都保持来源、量词、否定和披露范围。取消的尾句不进记忆。语气没有把暂缓变成承诺，没有增加专用请求 |
| 说书人与当前题 | 给同一挂起裁量题注入坏答、重试、旧答案晚到，再用固定告知表单对照 | 当前题只接受合法结果，旧答丢弃；固定题的模型请求数为零。两类提示都不会得到另一条链路的私有计划 |
| 人数与成本 | D1–D3/P7 在相同房间入口切换 0 至合法上限个 AI；P8 对相同可见轨迹分项比较提示 | 无 AI 玩家时零玩家请求；混合或全 AI 局每个请求独立绑定到对应席和局。分开报告规则错报、合法伪装错拦、被忽略的提问、实际请求及已知 token |

现有实现可用离线测试复核，包括玩家聊天、行动、知识投影，主持固定题及纠错，以及服务器工厂注入。这些测试验证现有协议；上表标注 P/D 的改造在实施对应阶段后才有结果。[玩家发言测试](../../../../../../packages/llm/test/player-chat.test.ts) · [玩家知识测试](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/packages/llm/test/player-knowledge.test.ts) · [服务器 Wiki 注入](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/apps/server/test/ai-player/server-ai-wiki-knowledge.test.ts) · [房间主持测试](../../../../../../apps/server/test/storyteller/room-llm-storyteller.test.ts) · [对照采样器](../../../../../../packages/llm/test/player-quality/sample.ts)
