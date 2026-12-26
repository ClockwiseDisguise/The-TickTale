# AI 提示词字段与文本来源

查某句话从哪里来，先看最终请求的 `messages`，再按字段回溯。玩家使用 `ticktale-ai-player`，以本席获准知道的事实作答。说书人使用独立的主持协议，只有需要裁量的题才组装消息。两者共享模型客户端与部分资料目录，权限、契约和提交方式各自独立。

| 要查的现象 | 第一个检查点 | 继续追踪 |
| --- | --- | --- |
| 同一席为何此时收到这个问题 | [房间运行时](../../../apps/server/src/application/ai-player/runtime/room-ai-runtime.ts)、[行动适配](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts)、[发言调度](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-scheduler.ts) | [运行架构](../../design/ai/player-refactor-architecture.md) |
| 为什么缺一句原话、一个目标或一份读数 | [本席可见投影](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)、[任务快照](../../../packages/llm/src/player/context.ts)、[消息组装](../../../packages/llm/src/player/prompts.ts) | [回合协议](../../design/ai/prompt.md)、[席位状态](../../design/ai/player-state.md) |
| 为什么这样披露、沿用某套伪装或采用这种语气 | [策略与表达](../../design/ai/strategy-model.md)、[风格选择](../../../packages/llm/src/player/style-director.ts) | 下文的策略卡、人设和任务指引 |
| 为何主持没有调用模型、能否更改结果 | [固定题判定](../../../packages/llm/src/storyteller/fixed-answer.ts)、[房间主持适配](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts) | [说书人架构](../../design/ai/storyteller.md) |
| 调整后要比较哪些请求与结果 | [玩家 provider](../../../packages/llm/src/player/provider.ts)、[说书人 provider](../../../packages/llm/src/storyteller/provider.ts) | [评测与缓存对照](evaluation.md) |

## 1. 启动、版本与资料归属

[服务入口](../../../apps/server/src/server.ts)和[应用装配](../../../apps/server/src/application/create-application.ts)分别接入模型配置、资料和房间服务。[模型凭据](../../../apps/server/src/application/ai-player/runtime/owner-ai-credentials.ts)用于选择提供方和参数，不进入提示词正文。复现某个请求需同时记录代码版本、资料快照、任务、运行配置及实际模型参数。

- [玩家文案清单](../../../packages/llm/content/player/manifest.json)的 `protocolVersion` 必须等于[类型定义](../../../packages/llm/src/player/types.ts)中的 `AI_PLAYER_PROTOCOL`。`contentVersion` 标识这批文案。[玩家加载器](../../../packages/llm/src/player/content.ts)校验文件与映射，为版本、路径和所读文本计算 `digest`。修改拼接逻辑或动态文案时，仅比对清单版本不足以发现变化。
- [主持文案清单](../../../packages/llm/content/storyteller/manifest.json)的 `protocolVersion` 为数字 `3`，另有 `contentVersion` 和独立摘要。[主持加载器](../../../packages/llm/src/storyteller/content.ts)与[系统消息入口](../../../packages/llm/src/storyteller/prompts/system.ts)读取正文、场景和纠错文案。
- [房间玩家资料](../../../apps/server/src/application/ai-player/runtime/player-content.ts)用 [`publicRoleAssetId`](../../../packages/content/src/role-catalogue.ts)映射引擎 ID 和资料 ID，校验角色名称或别名，返回给模型和房间时使用引擎 ID。策略、行动和人设的版本与摘要、`rulesSource.version/digest` 必须一致。
- `roomPlayerBundle` 用 `playerProtocol`、`promptDigest`、`contentDigest`、`rulesDigest` 及按键排序的已解析[时序配置](../../../apps/server/src/application/ai-player/config/timing.json)计算 `playerBundleSha256`。它标识组装时的配置，无法单独还原某次请求的候选、覆盖参数或聊天。

### 四种角色资料与人设

下表数量按[内容清单](../../../packages/content/manifest.json)和文件去首尾空白后核对。清单变化时重新计数。这些数字不构成各角色都应有同样资料的要求。

| 资料 | 当前规模 | 谁读、什么时候读 | 空值与缺失 |
| --- | --- | --- | --- |
| [角色策略](../../../packages/content/role-strategies/) | 183 份，182 个角色加 `unknown`，其中 47 份为空 | [策略加载](../../../packages/content/src/role-strategies.ts)。发言读本职和当前伪装的打法、披露与应对建议 | 每个注册角色应有文件，正文可空。`unknown` 必须非空，专供认知角色为 `null` 的席位 |
| [行动提示](../../../packages/content/role-actions/) | 102 份，其中 27 份为空 | [行动加载](../../../packages/content/src/role-actions.ts)。按任务提供本职决策提示，如目标、提名和投票的权衡 | 角色可无卡。已列卡可以是空串。清单列出却缺文件会报错 |
| [说书人导演卡](../../../packages/content/storyteller-roles/) | 41 份，均非空 | [导演卡加载](../../../packages/content/src/storyteller-roles.ts)。仅给涉及该角色的主持题提供裁量建议 | 角色可以未配。已声明的卡须有正文，不能扩大候选或改变真假约束 |
| [百科与规则](../../../packages/content/knowledge/manifest.json) | 182 个角色、3 篇通用文章 | [角色目录](../../../packages/content/src/role-catalogue.ts)提供公开名称、类别、能力和来源。[完整章节读取器](../../../packages/content/src/knowledge/full.ts)提供主持裁决所需的依据和出处 | `play`、`bluff`、`counter` 覆盖分别为 132、89、43。章节缺失不能编造，主持必需的能力依据缺失须停止准备 |
| [人设](../../../packages/content/personas/) | 16 份 JSON | 每席选定一张。`id`、`name`、`nickname` 用于管理与展示。`temperament`、`rhythm`、`dramaFlavor`、`underPressure`、`dramaLevel` 和 `maxBubbles` 用于表达 | 卡号找不到会报错。气泡数为 1 或 2，戏剧程度为 `low`、`mid`、`high` |

[通用卡片读取器](../../../packages/content/src/card-assets.ts)将非 `unknown` 的空策略卡列入 `pendingAiCopy`。即使从行动加载接口看到这个属性，它统计的仍是空策略卡。**保留空策略与空行动卡**，勿为消除空值填充通用句、复制相近角色、百科建议或导演卡。清单中的文件缺失、角色未配置可选卡、送出 `text: ""` 和压缩后省略整字段是四种不同情形。

[角色索引](../../../packages/content/knowledge/roles-index.json)对应的 182 份角色 JSON 使用 `source`、`flavor`、`sections` 等字段。百科的 `ability` 来自公开角色说明。其他章节按资料版本、角色、章节键读取，保留段落 ID 与可用的 Wiki 修订信息。三篇文章对应 `rules`、`details`、`guide`。玩家请求不逐轮检索整篇百科，主持也只读取相关裁决依据。历史覆盖和来源检查见[知识接入复核](../../records/validation/role-knowledge/AIWikiKnowledgeImplementationReview.md)。

## 2. 玩家消息怎样形成

`PlayerContext` 扩展 `PlayerState`。`speak` 和 `decide` 分别接收上下文、`PlayerTask` 与调用选项。`snapshotPlayerContext`、`snapshotPlayerTask` 按允许字段复制和校验。`task` 由组装器另外写入用户消息。类型中能携带的 `group` 不会因存在于原始任务就自动透传。`requestTask` 指定用量分类，`signal`、`deadlineAt` 约束取消与截止。`gameId`、`playerId`、`requestId` 属于调用绑定，`styleAngle` 由 provider 在适用时附给结果，模型均无需回填。

### 每项任务共用的 system

[`buildFixedPrompt`](../../../packages/llm/src/player/prompts.ts)按下列顺序拼接。即使本轮只发言，也会看到行动通则。

| 顺序 | 来源 | 实际内容 |
| --- | --- | --- |
| 1 | [认知边界](../../../packages/llm/content/player/shared/common.md) | 玩家视角、信息可信程度与交流规则 |
| 2 | [行动通则](../../../packages/llm/content/player/action/common-rules.md) | 通用行动、提名和投票约束 |
| 3 | [公开角色映射](../../../apps/server/src/application/ai-player/runtime/player-content.ts)、[摘要逻辑](../../../packages/llm/src/player/prompt-budget.ts) | `scriptRolesIndex` 依公开剧本顺序列出 ID、名字、可用类别和能力摘要，缺卡时保留 `id:未知`。`standardSetup` 由 `baseSetupComposition(playerCount)` 生成，表示基础配比。剧本可选列表和基础配比都不能证明实际发牌 |
| 4 | [`turnContractOutline`](../../../packages/llm/src/player/contract.ts)、[输出规范](../../../packages/llm/content/player/shared/output.md) | 通用输出结构、状态更新和作答顺序 |

带星号的夜间时点先展开成明确的首夜例外。能力原文与标准说明规范化后一致时才使用[手写摘要](../../../packages/llm/src/player/role-summaries.ts)，否则取首句并按 36 字符节选。当前自认角色、阵营、不同于本职的剧本内伪装、剧本、基础配比及资料版本和摘要都参与 `FixedPrompt.key`。其中阵营指引和策略实际落在 `user`。本地键相同不能保证供应商缓存命中。

### user 的字段与顺序

[`buildPlayerMessages`](../../../packages/llm/src/player/prompts.ts)生成一个 JSON 字符串，省去值为 `undefined` 的键。下表按序排列，同组内部分字段只在适用时存在。

| 字段 | 从哪里来，如何读 |
| --- | --- |
| `publicLedger` | [席位事件与快照](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)汇总历史。`days` 留过去各日及今天的 `nightDeaths`。昨日提名通常取 `yesterdayNominations`。当天白天变化稍后写入 |
| `publicChat` | 发言和提名才携带。按日、阶段保留整行公开发言，溢出移到稍后的 `recentPublicChat` |
| `day`、`phase`、`dayStage`、`board` | 当前日序、`setup/night/day` 和可选白天子阶段。牌桌行含 `seat`、`name`、`alive`、死亡记录 `diedOn`、`revivedOnDay`、`publicFlags`。`deadVoteUsed`、`nominatedToday`、`wasNominatedToday` 仅真时写入。后两者分别指已发起提名、已被提名。`isSelf` 省略，用 `self.seat` 对齐 |
| `todayEvents`、`recentPublicChat`、`currentCourtSpeeches` | 今天复活、处决及是否死亡、其他公开事件。公聊溢出保留近期尾部。只有投票单列本次提名之后提名人和被提名人的最近 4 条公聊，带 `from`、`text` |
| `self` | `seat`、`name`、认知 `role`、`roleName`、`alignment`、`alive`、`deadVoteAvailable`，以及适用的 `diedOn`、正式 `recognition`、`madnessConstraint`、`remaining`。角色和阵营可为 `null`。聊天认领身份不能改变实际能力 |
| `alignmentGuide`、`keyAbilities` | 按本席阵营选[阵营指引](../../../packages/llm/content/player/shared/alignments/)，未知走 `unknown`。摘要有损时，按本职与伪装、风险提示、最近 40 条公聊提及的角色名筛选，去重补充至多 5 条规范化能力原文 |
| `dayCourt` | 今日 `stage`、`aliveCount`、`voteThreshold`、`onBlock`、`executedToday` 和 `rounds`。`highestVotesToBeat` 是需超过的已达标票数，`votesNeededToLead` 取该值加一，无此值时取门槛。平票可能无人待处决。`tallyConcealed` 与 `active.visibility` 标识隐藏限制。缺失票数不等于零 |
| `dayPolicy`、`butlerVote` | 房间解析的白天政策和适用的管家主人 `master`、是否解锁 `unlocked`。实际投票资格仍以本次任务为准 |
| `information` | [正式收件文案](../../../apps/server/src/application/ai-player/runtime/room-ai-player-reference.ts)对应真实送达到本席的 `actualMessage`。保留结构化互认，适用时提取 `roleInPlay`，排除以炼金术士身份展示的该类读数。不要从聊天或后台真值补写 |
| `roleStrategies` 或 `roleAction` | 发言取 `own` 和可选 `bluff`，均为 `{ roleId, text }`，无独立伪装时 `bluff: null`。认知角色为 `null` 时 `own.roleId` 仍为 `null`，不能直接把角色填成字符串 `unknown`。行动提示的例外见下表 |
| `actions`、`privateChat`、`myPastStatements` | 本人选择等记录加 `actor: "me"`，选人可含 `targetSeats`、`abilityRole`。私聊仅限授权的一对一或邪恶频道。本人过去说法按公聊、私聊分别摘取，可含对端，不能用来推定完整跨频道时序 |
| `memory`、`strategy`、`persona` | 从[已接纳状态](../../../apps/server/src/application/ai-player/runtime/room-ai-state.ts)读，旧日、已死亡或在待处决席的主推附 `stale: true`。只在发言展开人设特征，移除 ID、名字和昵称。`persona.cardId` 只读 |
| `taskGuide`、`styleCue`、`avoidOpeningPrefixes` | [发言指引](../../../packages/llm/content/player/speech/guide.md)或[行动清单](../../../packages/llm/content/player/action/)对应文件。善良且存活数至多 5 时追加残局提示。发言风格按场景、最近两个已发布角度和本人既往开头选择，可对有正式双子依据的场景特别提示。`styleCue` 至多 90 码点，原始 `recentAngles` 不发送 |
| `task`、`contract`、`repair` | 题干 `prompt`、任务种类、当前候选和提示。第 3 天起发言在 `task.thinkingBudgetHint` 提醒优先完成 JSON。精简约束逐题生成。只有行动格式修正加入[修正指引](../../../packages/llm/content/player/shared/repair.md)和可用的校验诊断 |

对照庭审日志时，`dayCourt.active` 用 `mode`、`nominator`、`nominee` 标明本轮，按可见范围附 `order`、`cursor`、`myOrderIndex`、`confirmedYesVotes`、`remainingVotersAfterMe`、`yesVotersSoFar` 等。`rounds` 压紧时会省略 `index`，行按 `[nominator, nominee, votes, threshold, yesVoters 或 null, outcome]` 排列。昨日 `yesterdayRounds` 少了 `threshold` 一列。结果可为 `on_block`、`tied`、`failed`、`invalidated`、`immediate_execution`。

## 3. 按任务核对输入与答案

所有任务都可读裁剪后的本席收件、操作记录、私聊、记忆和策略。表中列的是初始输入差别。`TurnOutput` 必须同时包含 `update`、`answer`，无变更写 `update: {}`。`PlayerStatePatch` 仅允许 `memory`、`strategy`，其中只有发言可写 `memory`。人设不能写入。合并和生效时点见[玩家状态](../../design/ai/player-state.md)。

| 输入 | 发言 | 提名 | 投票 | 其他行动 |
| --- | --- | --- | --- | --- |
| 公聊窗口与溢出 | 有 | 有 | 无 | 无 |
| 本轮庭审原话专栏 | 无 | 无 | 无则省略，最多 4 条 | 无 |
| `myPastStatements` | 有 | 有 | 有 | 无 |
| 人设、风格、`roleStrategies` | 有 | 无 | 无 | 无 |
| `roleAction` | 无 | 有卡时 | 有卡时，最后一级可省略 | 有卡时，猜队和受他人授予的选人、选角除外 |
| 候选补充 | 公聊可点名 | `ineligibleSeats` | 票权、预取、风险 | 选人、能力可带 `candidateHints` |

`roleAction` 按 `self.role` 查表。认知角色为空、卡未配置或上述例外时省略。`grantedByOther` 避免把本职打法混进他人授予的选择。选人和能力的[候选提示](../../../packages/llm/src/player/candidate-hints.ts)附可见生死、是否自己和曾选夜次 `priorTargetDays`（夜间操作的 `day + 1`）。邪恶席在 `{demon, minions}` 型互认且自身在组内时可见 `knownTeammate`。`{audience, demons, minions}` 型互认只标 `recognitionCandidate`，可能混有魔术师。提示不会增删候选。

### 逐题检查

[发言解析](../../../packages/llm/src/player/chat.ts)与[行动解析](../../../packages/llm/src/player/decision.ts)使用本轮原任务检查答案。行动的 `answer.kind` 跟随题型，只有明确列出的情形可换成 `{"kind":"skip"}`。

| `task.kind` | 本轮关键输入 | `answer` 要点 |
| --- | --- | --- |
| `speech` | `trigger` 为 `opening`、`proactive`、`reply`、`prosecute`、`defense`。`channel` 为 `public`、`evil` 或带 `to` 的 `direct` | `say` 始终是数组，1 至 `maxBubbles` 条，每条 1 至 300 个 Unicode 码点、单行 NFC 可见文本。公聊可带 `mentions` 指定 1 至 2 个互异在场座号。也可只给 `{"silent":true}`。庭审把上限设为 1，邪恶频道与主动一对一还受房间单泡投递限制 |
| `choosePlayers` | `candidates`、`min`、`max`、可选 `allowedCounts`、`requiredSeats` | `seats` 为互异候选，数量合法并包含所有必选席。只有数量规则允许才可空选 |
| `chooseRole` | `candidates`、`allowSkip` | `roleId` 为候选 ID，允许跳过时用 `null` |
| `chooseAlignment` | `candidates` | `alignment` 从本题提供的 `good`、`evil` 中选 |
| `nominate` | `candidates`、可选 `riskAlerts`、`nominationFallback`。`ineligibleSeats` 为牌桌与候选之差 | `targetSeat` 取候选，可带 `motive` 为 `lead`、`self_defense`、`tie_save`、`virgin_test` 或 `overthrow`。可跳过 |
| `vote` | `nominator`、`nominee`、`canRaise`、`isDead`、`deadVoteAvailable`，可选 `maxVotes`、`consumeDeadVote`、`prefetched`、`riskAlerts` | `raised` 与 `useDeadVote`。可附 `votes`，须为 0 到 `maxVotes`（缺省 1）的整数，与举手一致。有数值时解析器可推导 `raised`，未写 `useDeadVote` 默认假。举手须有票权，且仅当亡者举手并消耗亡者票时 `useDeadVote` 必须为真 |
| `teamGuess` | `candidates`、`allowSkip: true` | `guesses` 为一项以上 `{target, team}`，目标互异且来自候选，`team` 取 `minion` 或 `demon`。可跳过 |
| `ability` | `options` 的 `id`、`description`、可选 `targetSeats` | 只给候选的 `optionId`。`allowSkip` 为真才可跳过 |
| `confirm` | 确认任务 | 只给 `{"kind":"confirm"}`。契约支持确认不能推导出房间会把每次确认都交给模型 |

选项达到 8 项时，能力题可按 `[id, 说明, 目标座号数组]` 发送。达到 20 项后，仅在 ID、说明、单目标完全匹配且验证为完整笛卡尔积时才改用 `seats`、`roles` 和 `g{座号}r{角色编号}` 组合规则。任意自定义 ID 仍按原值校验。

## 4. 契约、预算与失败定位

### 契约的三个层次

1. [`buildTurnContract`](../../../packages/llm/src/player/contract.ts)根据任务、当前状态和作用域生成完整的 JSON Schema（Draft 2020-12），供检查和测试。它描述结构和可枚举限制，仍需运行时检查跨字段关系。
2. 真正发给玩家模型的是 `system` 中的 `turnContractOutline` 与 `user.contract`。后者由 `buildDynamicTurnContract` 生成 `allowMemory`、`priorBluffRole`、`answer.oneOf`，大选项题用等价的行或矩阵指引。这里既有示意文字也有候选值，不能把整段示例直接当作答案。
3. [模型客户端](../../../packages/llm/src/client/chat-completion.ts)发送 `stream: false` 和 `response_format: {"type":"json_object"}`，没有把完整 schema 交给接口强制执行。收到文本后先[解码和本地恢复](../../../packages/llm/src/player/recovery.ts)，再由 `parseTurnOutput` 严格检查。房间提交前另查任务是否仍有效。

例如，某亡者还有一票，本次举手须消耗亡者票，且 `maxVotes` 未另设。无原伪装时，发送给模型的 `contract` 可以是下列对象。

```json
{
  "allowMemory": false,
  "priorBluffRole": null,
  "answer": {
    "oneOf": [
      { "kind": "vote", "raised": true, "useDeadVote": true },
      { "kind": "vote", "raised": false, "useDeadVote": false }
    ]
  }
}
```

模型若决定放手，输出 `{"update":{},"answer":{"kind":"vote","raised":false,"useDeadVote":false}}`。选票是否已提交和最终票数要分别查操作回执与庭审结算。

### 输入怎样压缩

[历史窗口](../../../packages/llm/src/player/history.ts)和[预算逻辑](../../../packages/llm/src/player/prompt-budget.ts)先处理公开前缀，再按任务试排。字符预算按 `system.length + user.length` 计算，即 JavaScript UTF-16 码元数，与气泡的码点数、供应商的 token 数分别计量。

- 稳定账本按序列化长度计算。有昨日提名且达到 600 时转为 `yesterdayColumns` 和 `yesterdayRounds`。达到 800 时也走列式表示，过往每日 `publicEvents` 仅保留最后 3 项、每项按 60 字符节选。今日事件单列，减少前缀变化。
- 公聊和私聊从 `max(0, day - 1)` 起。公聊按日超过 60 条时以 25 条为一批移除最早记录。每对私聊双方合计留最后 12 条，邪恶频道独立留 12 条。只合并相邻且同日同阶段的行，去掉记录 ID。非玩家说话人只保留类型与名字。`myPastStatements` 第 3 天起从昨天算，此前从第 0 天算。
- 公聊共享部分以 `max(400, 4500 - system.length - JSON.stringify(ledger).length)` 为分配预算，每组扣 40，按整行装入，原话按 120 字符节选。溢出部分进入近期尾段。只要对话滚动、账本改写或跨日，实际公共前缀就可能缩短。
- 发言上限 12,000，优先找不超过 9,500 的版本，找不到则用最早合格版本。提名上限 8,000，投票和其他行动 7,000。第一级去掉本人摘录，缩短动作和私聊。第二级开始压缩收件、卡片、候选提示、庭审轮次和次要席位笔记。第三级起简化牌桌，只保留重点席笔记。`keyAbilities` 随级别最多为 5、5、2、1、0 条。投票专有第五级可去掉行动卡。
- 每级重新序列化。不会从中截断 JSON、删除合法选项来凑长度。仍放不下抛 `PlayerPromptOverflow`。若另配 [`TICKTALE_PLAYER_INPUT_CAPACITY_CHARS`](../../../apps/server/src/infrastructure/env.ts)，provider 在发出前还会做容量检查。

### 哪些任务走快速路径

[风险识别](../../../packages/llm/src/player/risk-guard.ts)只看公开剧本、本席已见声明、收件、公开标记和庭审。双子、圣徒、公开宣称哥布林、三人镇长残局及临近截止仍无待处决且无人已处决的涡流局面均可能触发提示。双子设置收件和可疑说法要分开。房间的[临近截止判断](../../../apps/server/src/application/ai-player/runtime/room-ai-players.ts)取剩余时间为正且不超过提名总时长的三分之一和默认 25 秒两者的较小值，投票沿用提名时记录的状态。提示不确认身份，也不强制选票。

| 任务 | [任务分类](../../../packages/llm/src/player/task-policy.ts)与[实际调用](../../../packages/llm/src/player/provider.ts) |
| --- | --- |
| 普通提名、投票 | `riskAlerts` 缺失或为空走轻量路径。支持时关闭思考。在紧急庭审、推理模型、兜底提名、预取或不足 7 秒的投票等条件下，可用时降低 `reasoningEffort` 至 `low` |
| 带非空 `riskAlerts` 的提名、投票 | 退出轻量路径，保留风险和完整决策预算。支持思考开关时请求启用，仍受实际能力和截止约束 |
| 普通发言 | 有截止时间时，非思考默认至少剩 4,000 ms，启用思考至少剩 12,000 ms |
| 公聊指控、辩护 | 独立最低余量默认 4,500 ms，距截止不足 8,000 ms 才进入紧急快速路径。窗口下限、紧急切换点、单次请求超时各有用途 |

**快速路径**缺省输出上限为 512 token。识别为 OpenAI 推理模型或本次实际启用思考时为 2,048 token，另与显式上限、凭据和模型能力上限取小。常规路径缺省为 4,096，启用思考时为 8,192，具体受配置和模型能力影响。玩家每轮最多两次尝试，共用期限。行动格式或候选错误可带 `repair` 再组装一次。发言本地恢复失败后不为格式重新请求。传输失败的后备尝试也占同一额度。

未覆盖配置时，非思考单次超时通常为 15 秒，轻量提名和投票为 30 秒，整轮默认 30 秒。思考单次默认 60 秒，整轮取 60 秒与“思考超时加 5 秒”中的较大值，默认 65 秒。最终还取调用方截止时间和整轮期限的较早者。行动可请求宿主在原机会内调整时窗。发言最低余量只用于判断是否来得及派发。

## 5. 说书人消息的来源

[固定答案](../../../packages/llm/src/storyteller/fixed-answer.ts)先检查普通确认、已确定互认、不可编辑或空信息、唯一选项且至多一个登记依据的信息计划、不可编辑魔典确认。命中跳过本题模型调用，仍走网关和送达。其他题由[主持组装器](../../../packages/llm/src/storyteller/prompts/prompt.ts)生成系统消息和分区用户消息。

| 区域 | 生成来源与边界 |
| --- | --- |
| `system` | [主持系统正文](../../../packages/llm/content/storyteller/system.md)，定义权限、裁量和输出要求。不会读取玩家人设、记忆或策略卡 |
| 【游戏上下文】 | [工作状态投影](../../../packages/llm/src/storyteller/prompts/context.ts)与[历史](../../../packages/llm/src/storyteller/prompts/history.ts)、[证据](../../../packages/llm/src/storyteller/prompts/evidence.ts)、[信息表示](../../../packages/llm/src/storyteller/prompts/information.ts)。有上下文时先排 `gameId`、`script`、`scriptRoles`、`history`，再附当前席位与身份差异、`pendingNomination`、`pendingExecution`、`ongoingChoices`、`pendingInformation`、公开事实和说法、历史结果与平衡摘要等。即时疯狂题只给阶段、日夜编号和规则依据 |
| `ruleKnowledge` | [房间适配](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)按 `question.roleId`、`registrationQuery.abilityRole` 去重取资料。系统来源先核验 `systemId`。`version` 和 `sections` 保存角色、`ability` 及可用的 `operation` 或 `rules`、标题、正文、段落 ID、可用的来源修订。规则段落不能被导演卡替代 |
| 【当前决策】 | [题面投影](../../../packages/llm/src/storyteller/prompts/projection.ts)按题型给 `type`、`prompt`、来源、候选、表单与参考。`registrationConsequence` 由查询用途推导。候选排序和示例同步，最终按原题校验 |
| 【裁决指引】 | 先放命中的[场景正文](../../../packages/llm/content/storyteller/scenarios/)，再按角色 ID 去重排序，取 `directorGuides.cards` 中已有的卡。两者都没有时省略本区。`directorGuides.contentDigest` 和供候选排序的 `decisionId` 不写进模型正文 |
| 【回答契约】 | [逐题契约](../../../packages/llm/src/storyteller/prompts/contract.ts)生成说明和示例。只要求 `{"answer":...}`。由[信封提取](../../../packages/llm/src/storyteller/prompts/envelope.ts)、题型校验和原题解析器逐层验证 |

| 场景文件 | 触发条件 |
| --- | --- |
| `bluffs.md` | `bluffs` 表单 |
| `choose-player.md` | `choosePlayer` |
| `registration.md` | `registerPlayer` 或 `informationPlanFilter` |
| `fake-info.md` | 可编辑且形状非 `none` 的 `information`。`pairInformation`、`dreamerInformation` 仅在 `reference.reason` 为 `malady` 或 `vortox` 时命中 |
| `madness.md` | `madness` 表单 |
| `special-info.md` | `savantInformation`、`artistInformation`、`subjectiveInformation`、`fishermanAdvice`、`roleListInformation`、`informationPlan` |

其他题可直接使用题面和回答契约。主持按 64,000 字符总预算预留纠错空间。纠错保留原两条消息，追加 `assistant` 上次回答与 `user` [修正正文](../../../packages/llm/content/storyteller/repair.md)、错误及回答契约。上一回答至多 4,000 字符，错误至多 500 字符。需要判断某条信息最终送给了谁时，转查[主持提交与放行](../../design/ai/storyteller.md)及玩家的实际收件。
