# AI 请求的每个 key：生成方式与取舍规则

本文回答另一个问题：**请求 JSON 里的每个 key 是哪段代码放进去的，值怎么算出来，预算不够时按什么顺序丢弃。**文字原本写在哪个文件、哪一句，见[AIPromptTextSources.md](AIPromptTextSources.md)；那篇讲出处，这篇讲生成与选择。

- 玩家侧入口：[provider.ts](../../../packages/llm/src/player/provider.ts)、[context.ts](../../../packages/llm/src/player/context.ts)、[task-context.ts](../../../packages/llm/src/player/task-context.ts)
- 说书人侧入口：[prompts/prompt.ts](../../../packages/llm/src/storyteller/prompts/prompt.ts)、[prompts/context.ts](../../../packages/llm/src/storyteller/prompts/context.ts)、[prompts/projection.ts](../../../packages/llm/src/storyteller/prompts/projection.ts)

约定：下表“生成”指字段由哪个函数构造，“选择”指它为什么被装入、被保留或被删掉。JSON 中值为 `undefined` 的字段不会出现，也不会输出 `null`（除非该字段本身允许 `null`）。

---

## 一、一次玩家请求的装配顺序

调用链固定在 [provider.ts:75](../../../packages/llm/src/player/provider.ts#L75) 的 `invoke`：

1. `prepare()` 生成 `task` 与 `contract`：发言走 [chat.ts:11](../../../packages/llm/src/player/chat.ts#L11)，行动走 [decision.ts:4](../../../packages/llm/src/player/decision.ts#L4)。
2. [snapshotPlayerContext](../../../packages/llm/src/player/context.ts#L20) 做白名单投影：只重建已知字段，逐项校验类型、长度、去重；不在白名单里的字段不会进入提示词。
3. [prepareTaskKnowledge](../../../packages/llm/src/player/task-context.ts#L21) 计算三件事：`memory`（本席视角）、`askedRole`（被点名问到哪个角色）、`speech`（发言角色计划）。
4. [projectTaskContext](../../../packages/llm/src/player/task-context.ts#L62) 在字符预算内装箱，得到 `context`。
5. 若配置了规则加载器，先 `remember` 本次相关角色，再重新装箱一次（[provider.ts:140](../../../packages/llm/src/player/provider.ts#L140)）。
6. 若本次是发言且配置了打法加载器，按 `play` / `bluff` 查询加载 `roleAdvice`，有结果就再装箱一次（[provider.ts:150](../../../packages/llm/src/player/provider.ts#L150)）。
7. [buildPlayerPrompt](../../../packages/llm/src/player/prompts.ts#L21) 组装 `system` 与一条 user JSON。

说书人侧更短：`system` 常量 + 一个 user 文本块，块内依次是 `【游戏上下文】`、`【当前决策】`、`【回答契约】`、`【输出】`（[prompt.ts:44](../../../packages/llm/src/storyteller/prompts/prompt.ts#L44)）。

---

## 二、玩家请求顶层

| key | 生成方式 | 选择方法 |
|---|---|---|
| `messages[0].role` | 固定 `system` | 永远第一条 |
| `messages[0].content` | [prompts.ts:4](../../../packages/llm/src/player/prompts.ts#L4) 的 `common` + 换行 + `speak` 或 `decide` | 唯一分支是 `'reason' in task`：有发言缘由用 `speak`，否则用 `decide`。不按模型、阵营或阶段区分 |
| `messages[1].role` | 固定 `user` | 永远第二条 |
| `messages[1].content` | 固定 `JSON.stringify({ context, task, contract, responseExample? })` | 键顺序固定为 `context → task → contract → responseExample`；`responseExample` 只在发言请求出现 |
| `maxTokens` | [provider.ts:176](../../../packages/llm/src/player/provider.ts#L176) | 投票/提名 96，其他行动 256，发言 640；再与配置值取小 |
| `temperature` / `thinking` | 调用方配置透传 | 未配置则不下发 |

---

## 三、`context` 的每个 key

### 3.1 身份与局面

| key | 生成方式 | 选择方法 |
|---|---|---|
| `gameId` / `playerId` | 直接取调用方上下文 | 必填，长度上限 200 |
| `seat` / `day` / `phase` | 直接取快照；`phase` 只允许 `setup` / `night` / `day` | 必填 |
| `stage` | 仅在调用方给出 `dayStage` 时写入 | 没有阶段就不输出该 key |
| `self.role` | 本席认知角色，可为 `null` | 上限 100 |
| `self.alignment` | 只允许 `good` / `evil` / `null` | 非法值直接判请求无效 |
| `players[]` | 由房间快照逐个映射 `id / seat / name / alive` | 有对应房间成员的玩家全部进，不做预算裁剪；`id` 与 `seat` 各自必须唯一，且必须包含 `playerId` 对应的那一条 |

`players` 不按存活、距离或关系过滤。它是模型判断“谁能被点名、谁还活着”的唯一座位表。

### 3.2 `strategy`

只在发言任务出现（[disclosure.ts:31](../../../packages/llm/src/player/disclosure.ts#L31)）。

| 子 key | 生成 | 选择 |
|---|---|---|
| `considerRoleId` | 房间记忆中的本席计划角色，默认 `null` | `null`，或必须是“有公开能力”的剧本角色 ID；`null` 表示暂不考虑伪装 |
| `reconsiderOn` | 模型上次在 `answer.memo` 里写下的重新考虑触发条件 | 仅允许 `nominated` / `newEvidence`；没写过就不出现 |
| `preferences` | 本局绑定预设的 `shareEarly` / `verifyFirst` | 仅发言预设会写；两者都必须在 0–1 |

行动任务没有 `strategy`：行动契约不接受 `memo`，也不会提供翻盘计划。

### 3.3 `disclosedToAudience`

只在发言任务出现，由 [disclosedForSpeech](../../../packages/llm/src/player/disclosure.ts#L49) 生成。

**生成**：只收集“本席自己发出、且当前受众能听到”的原话。

- 公开声明：`publicFacts` 里 `claimantSeat === self.seat` 且带 `statementBody` 的行；
- 聊天：`senderId === self.playerId`，且公聊，或私聊收件人属于本次受众（`reply` 的对手、`direct` 的收件人列表）。

每条按记忆中的标记展开成若干 `{ sourceId, kind, body, peerId? }`；同时重新识别角色声明与退水：

- 明确退水 → 追加 `retraction`；
- 说出某个角色名 → 追加 `roleClaim`；
- 其余标记（`readingClaim` / `inference` / `commitment`）来自投递回执，只有真正送达才记。

**选择**（[task-context.ts:84](../../../packages/llm/src/player/task-context.ts#L84)）：

1. 先按 `[peerId, kind]` 固定每个受众、每种披露的**最后一条完整记录**，这些是必装项；
2. 剩余预算的三分之一用于补更早的记录，从新到旧装；
3. 单条装不下就跳过并置 `historyTruncated = true`；
4. 只保留装入的那些，顺序仍按原时间顺序。

### 3.4 `speechStyle`

只在发言任务出现。生成分两段：

1. **选预设**：[player-presets.ts:142](../../../apps/server/src/application/ai-player/runtime/player-presets.ts#L142) 用 `hash([gameId, 'style', memberId])` 的前 32 位对风格池取模。同一局同一座位固定，跨局重新分配。
2. **选情境与示例**：[speechStyleForOpportunity](../../../apps/server/src/application/ai-player/runtime/player-presets.ts#L71) 按固定优先级判定情境：
   - 对方问“原话 / 哪一句 / 哪个词” → `wording_in_question`
   - 本任务是 `defense:` 开场 → `under_nomination`
   - 对方质疑你前后矛盾 → `challenged`
   - 本次是私聊回复 → `private_reply`
   - 都不匹配 → 无情境

**拼装顺序**（[renderPlayerStyle](../../../apps/server/src/application/ai-player/runtime/player-presets.ts#L53)）：`default` → 匹配到的 `when` 句 → 固定标题行 → 示例。示例按“带 `when` 且匹配的优先，通用示例其次”排序，最多两条，各自加中文引号。

**预算**：`speechStyle` 的 JSON 字段（含字段名）必须装进剩余预算。超预算时从末尾整行删除：先删示例，示例删光后标题行一起消失，再删情境句，最后删 `default`（[disclosure.ts:79](../../../packages/llm/src/player/disclosure.ts#L79)）。

### 3.5 `scriptRoles`

**生成**（[room-ai-player-reference.ts:8](../../../apps/server/src/application/ai-player/runtime/room-ai-player-reference.ts#L8)）：

- 集合 = 剧本公开角色 ∪ 本席认知角色；
- 公开角色：`name` 来自角色资料，`ability = 类别 + '。' + 正文`，正文里的 `夜晚*` 改写为 `夜晚（首夜除外）`；同时带上 `mechanics`；
- 自定义角色：`ability = '暂无公开能力说明。'`，能查到阵营时前面加 `类别 + '。'`，并带 `missingPublicAbility: true`；
- 发言任务再经 [distinctSpeechRoles](../../../packages/llm/src/player/role-selection.ts#L10) 去重：同一 `(规范化 id, name, ability, mechanics)` 只留一张卡，本席认知角色优先，其次保留字典序较小的 ID。这一步是给“主持人可能追加引擎拼写的同名角色”兜底。

**四档状态**由 [requiredCards](../../../packages/llm/src/player/task-context.ts#L35) 决定：

| 状态 | 条件 | 结果 |
|---|---|---|
| `missing` | 角色没有公开能力说明（`hasPublicAbility` 为假） | 只留 `id / name / ruleStatus` |
| `full` | 本席角色、`chooseRole` 的候选、或任务文字里点了名（含 `task.prompt` / `reason` / 能力选项描述） | 带 `ability`，并允许再装 `rulePacket` |
| `omitted` | 其余剧本角色 | 只留 `id / name / ruleStatus`，可被后续升级 |
| `base` | 启用了规则加载器、已装完整能力，但 `rulePacket` 没装下 | 收尾时把这类 `full` 降级为 `base` |

**预算升级顺序**（[task-context.ts:102](../../../packages/llm/src/player/task-context.ts#L102)）：

1. 发言计划里的 `coverCandidateIds`，逐个先留出“ID 标签”的钱，再尝试把该卡升到 `full`；升不上去就连标签也不放；
2. 证据或证词正文里提到的角色名，尝试升到 `full`；
3. 规则包加载后，按顺序尝试塞进 `rulePacket`，装不下就保持 `full`，收尾降为 `base`。

`omitted` 不是“不存在”：它仍告诉模型这个角色在本局剧本里，只是这次没给能力细节。

### 3.6 `viewpoint`

由 [buildSeatViewpoint](../../../packages/llm/src/player/evidence.ts#L72) 从原始可见事件重建，不接收任何外部算好的结论。

**生成**：

- `claimedRoleId`：只在本席自己的发言里识别；且必须对当前受众可见（公聊，或收件人正是本次私聊对象）。退水写回 `undefined`。
- `evidence[]` 的来源：
  - `information` 中属于本席、且不是 `own-resources` 的行 → `reading`；
  - `publicFacts` 的声明行 → `claim`（带 `speakerId`），其他公开事件 → `public-event`；
  - 本席自己的 `actions` → `action`；
  - 可见聊天 → `claim`。
- `sourceIds` 的归属：
  - 本席亲口说的内容 → 自己这条 ID；
  - 转述/复述/引用他人 → 找到唯一匹配的原话行时附带原 ID；找不到或有多条候选时只留自己，视为“未核实来源”；
  - 同源转述只算一个来源。
- `position`：本席最近一次角色/读数声明、承诺、投票记录，去重后用换行连接。

**选择**（[task-context.ts:167](../../../packages/llm/src/player/task-context.ts#L167)）：

1. 必装项先装，装不下直接抛 `PlayerContextBudgetError`：
   - 投票的 `task.focusEvidenceIds`（缺一条即报错）；
   - 公开任务的 `task.sourceSeq` 指向的那条公聊；
2. 固定保留的“锚点”：第一条被指控、最后一条辩护/退水、所有退水、第一条与最后一条争议声明；
3. 普通争议声明从新到旧装，但必须给后续聊天留出至少一半剩余预算；
4. 装一条时连同它的 `sourceIds` 和“指控—退水”配对一起装；来源缺失会抛错，而不是留一条断链证据；
5. 单条正文上限 750 字符，超出按可用预算对半裁并置 `historyTruncated`；若连半条都放不下则整条跳过；
6. 聊天装完后，若还有剩余预算，再把尚未装入的非聊天证据补进来。

### 3.7 `coverCandidateIds`

只在发言任务出现，由 [planSpeechRoles](../../../packages/llm/src/player/role-selection.ts#L27) 生成。

| 情形 | 生成 |
|---|---|
| 本席已经自称某角色 | 只考虑 `strategy.considerRoleId` 指向的角色（不能是本席角色，也不能等于已自称角色，且必须有公开能力）；没有就为空 |
| 尚未自称 | 在“非本席、有公开能力、类别为镇民或外来者”的角色里，按 `gameId` 的哈希 + 座位号做确定性轮转；把 `considerRoleId` 和本席实际见过的恶魔伪装候选排到最前；第一位之后优先选“信息型 / 非信息型”不同的角色，避免两个候选完全同质 |

**选择**：候选最多两个。每个候选必须同时装得下 ID 标签和该角色的完整能力卡，否则从数组中移除；因此 `coverCandidateIds` 可能少于两个，甚至为空。

### 3.8 `roleAdvice`

只在发言任务出现。

**查询**：由 `planSpeechRoles` 产出，顺序是“本席 `play` → 已自称角色 `bluff` → 计划伪装角色 `bluff`”。实际加载前只保留本席 `play`、已自称角色和 `coverCandidateIds` 里的角色（[provider.ts:151](../../../packages/llm/src/player/provider.ts#L151)）。[player-wiki-knowledge.ts:26](../../../apps/server/src/application/ai-player/player-wiki-knowledge.ts#L26) 去重后最多取 4 条，每条从知识包按 600 字预算选段。

**加载**：[loadSpeechAdvice](../../../packages/llm/src/player/role-advice.ts#L11) 最多等 1200 ms；超时、取消或加载失败都按“没有打法”处理，不阻塞发言。

**选择**（[fitRoleAdvice](../../../packages/llm/src/player/role-advice.ts#L73)）：

1. 先剔除角色卡不是 `full` 的条目；
2. 普通知识包把段落拆成完整句子（引号内、URL、列表标题不拆）；`assertion-packages` 格式则整段为一个单位；
3. 每轮给每个目标各加一句，再序列化检查整个 `roleAdvice` 字段；超预算就撤回这一句；
4. 因此结果总是“所有目标各有一句”优先于“某个目标说得很深”；
5. 整个字段上限 600 字符。

### 3.9 `information` / `publicFacts` / `actions`

| key | 生成 | 选择 |
|---|---|---|
| `information[]` | 本席可见的夜间/私密日志、收到的信息（含恶魔伪装候选 `bluffRoleIds`），再加一条 `own-resources` | `own-resources` 优先装入（正文上限 1000）；装不下就省略并置 `historyTruncated`；其余从新到旧装，每条上限 1000，装不下就停 |
| `publicFacts[]` | 公开日志逐条渲染；声明行额外带 `claimantSeat / statementBody / observedChatCount / speakerId`；白天再追加 `current-day` 汇总 | `current-day` 优先装入（上限 1400）；装不下就省略并置 `historyTruncated`；其余从新到旧装，每条上限 1000 |
| `actions[]` | 本席已提交的夜间选择、选择通过/放弃日志、投票记录 | 从新到旧装，每条上限 1000；没有必装项 |

`statementBody` 是公开日志里的原话片段；`observedChatCount` 表示“这条声明到达本席时，本席已经看过多少条聊天”，用于恢复聊天与公开声明的先后顺序。没有可靠的顺序信息时该字段不出现，证据排序会退回“同相位的正式声明排在聊天之后”。

### 3.10 `chat`

**生成**（[context.ts:31](../../../packages/llm/src/player/context.ts#L31)）：只保留

- 同一 `gameId`；
- 公聊，或本席发出的私聊，或发给本席的私聊。

每条重建 `id / gameId / seq / day / phase / senderId / recipientId? / body / interpretation`。`id` 由 [playerChatId](../../../packages/llm/src/player/evidence.ts#L5) 生成：`chat:["游戏","public"或排序后的双方","seq"]`。`interpretation` 固定为 `unverified-player-claim`，表示“这只是某人说过的话”。

**选择**（[task-context.ts:266](../../../packages/llm/src/player/task-context.ts#L266)）：

1. 从最新一条倒序装；
2. 如果这条引用了别的原话（`sourceIds` 里除自己以外的 ID），必须先把那些原话装进去；装不下就跳过这条聊天并置 `historyTruncated`；
3. 单条正文上限 600 字符；
4. 最后整体反转回时间正序；
5. 前面的争议声明最多只能吃到一半剩余预算，另一半留给聊天。

### 3.11 `historyTruncated`

只要发生下列任一情况就为 `true`：正文被截断、某行因预算没装进去、证据因来源没装进去、披露记录被省略。它是模型判断“我看到的不是全部”的唯一标志。

---

## 四、装箱算法：先装什么，先砍什么

`available = min(16000, contextMaxChars) − JSON.stringify(task) − JSON.stringify(只有骨架的 context)`（[task-context.ts:81](../../../packages/llm/src/player/task-context.ts#L81)）。

**必装、装不下就失败的**：

1. `task` 本体与 `context` 骨架；
2. `disclosedToAudience` 的每个 `[peerId, kind]` 最新记录；
3. 投票的 `focusEvidenceIds`、公开任务的 `sourceSeq` 证据。

**按顺序尝试，装不下就跳过（正文被裁或整行被丢弃时会置 `historyTruncated`）**：

1. `coverCandidateIds` 的标签与完整卡；
2. `information` 的 `own-resources`；
3. `publicFacts` 的 `current-day`；
4. 证据锚点（第一条被指控、辩护/退水、首尾争议声明）；
5. 证据/证词正文中提到的角色卡升级；
6. `rulePacket`；
7. `roleAdvice`；
8. 其余 `information` / `actions` / `publicFacts`；
9. 普通争议声明（保留一半剩余预算给聊天）；
10. 聊天；
11. 剩余非聊天证据（仅当还有预算）；
12. `speechStyle`。

**收尾**：装不进 `rulePacket` 的 `full` 卡降为 `base`；写入 `historyTruncated`。首次装箱若必装项放不下，直接判为 `invalid-request`；后续补装规则/打法时若放不下，则按调用失败处理（纠错时补卡是例外，会降级为提示模型可沉默）。

---

## 五、`task` 的每个 key

`task` 不参与裁剪，永远是完整的一份。

| key | 生成 | 选择 |
|---|---|---|
| `id` | 发言：机会 ID；行动：决策键 | 服务端固定格式：`choice:<decisionId>`、`vote:<voteId>:locked/unlocked`、`nominate:<day>:<已提名数>`、`slayer:<day>`、`moonchild`；发言机会由调度器生成 |
| `kind` | 由机会或问题类型决定 | 发言：`public` / `reply` / `direct`；行动：`choosePlayers` / `chooseRole` / `chooseAlignment` / `nominate` / `vote` / `ability` / `confirm` |
| `reason` | 发言触发时写死的场景句（[room-ai-delivery.ts:379](../../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts#L379) 起） | 只在发言任务出现；决定 `system` 用 `speak` 还是 `decide` |
| `sourceSeq` | 公开任务被某条公聊触发时带上 | 仅 `public`；且必须仍在本席可见公聊里，否则请求无效 |
| `peerId` / `peerIds` | 私聊回复/主动私聊的收件人 | `reply` 必须是对本席说过话的人；`direct` 至少一人，且都不能是自己 |
| `prompt` | 行动题面 | 来自引擎决策或房间写死的字面量；不裁剪 |
| `candidates` / `min` / `max` | 合法候选与实际数量约束 | 由房间过滤，模型只能从中选 |
| `options[]` | 能力题的可选项 | `id` 唯一，非空；允许跳过时才允许 `skip` |
| `nominator` / `nominee` / `canRaise` / `isDead` / `deadVoteAvailable` | 当前投票状态 | 决定 `contract.alternatives` 里能不能出现“举手” |
| `focusEvidenceIds` | 投票复核时由 [voteOffer](../../../apps/server/src/application/ai-player/runtime/room-ai-players.ts#L318) 选出的证据 ID | 只在非空时出现；这些证据必须装进 `viewpoint.evidence`，否则报错 |

---

## 六、`contract` 与 `responseExample`

### 6.1 发言契约

由 [speechContract](../../../packages/llm/src/player/chat.ts#L95) 生成：

```text
public  → { alternatives: [public 形状, silent] }
reply   → { alternatives: [direct 形状, silent], peerIds: [对方] }
direct  → { alternatives: [direct 形状, silent], peerIds: [收件人...] }
```

`body` 示例固定为 `一条公聊` / `一条私聊`；`followUps` 固定为空数组。

`optionalMemo` 由 [optionalMemoContract](../../../packages/llm/src/player/disclosure.ts#L89) 在**每个**发言请求上追加（[provider.ts:105](../../../packages/llm/src/player/provider.ts#L105)）：

- `considerRoleId`：本次装入且状态为 `full` 的角色 ID（`coverCandidateIds` → `strategy.considerRoleId` → `viewpoint.claimedRoleId` → 纠错时补装的卡）去重后加 `null`；
- `reconsiderOn`：固定 `nominated` / `newEvidence`；
- `marks`：固定说明文本。

因此即使没有可选角色，`optionalMemo` 仍存在，只是 `considerRoleId` 为 `[null]`。

### 6.2 行动契约

由 [decisionContract](../../../packages/llm/src/player/decision.ts#L79) 生成：

| 题型 | `alternatives` |
|---|---|
| `choosePlayers` | 合法形状；`allowSkip` 为真时再追加 `{kind:'skip'}` |
| `chooseRole` / `chooseAlignment` | 有候选才给形状，否则只给 `skip`（若允许） |
| `nominate` | 有候选才给形状；**总是**追加 `skip` |
| `ability` | 有选项才给形状；允许跳过时追加 `skip` |
| `confirm` | 固定 `{kind:'confirm'}` |
| `vote` | 可举手且（活人或还有亡者票）→ `[举手, 不举手]`；否则只有 `[不举手]` |

`decision` 契约没有 `optionalMemo`；模型若返回 `memo`，解析阶段会因“未允许的字段”判错。

### 6.3 `responseExample`

只在发言请求出现，直接等于 `contract.alternatives[0]`。它只示范形状，不携带任何本局数据。

---

## 七、纠错请求的 key

解析失败时，[provider.ts:193](../../../packages/llm/src/player/provider.ts#L193) 不新建请求，而是把消息扩成 `system → user → assistant → user`：

| key | 生成 | 选择 |
|---|---|---|
| `assistant.content` | 上一次原始输出 | 截前 4000 字符 |
| 最后一条 `user.content` | `上次答案不符合契约。错误：…。依据原 task 和 contract 修正，只输出顶层仅有 answer 的 JSON 对象。` | 错误文案截前 300 字符 |

若错误是 `MissingSpeechCardError`（模型自称了一个本次只标 `omitted` 的角色），且还没补装过：把这一个角色强制升级为 `full`，重新装箱、重新加载它的 `bluff` 打法，再发一次纠错请求。卡片装不进预算时，不阻断回答，只把错误文案换成“可以沉默或改用不依赖这张卡的说法”。

每个凭证最多两轮：首轮 + 一次纠错。首轮解析成功就不会有第二轮。

---

## 八、说书人请求的每个 key

### 8.1 消息与分段

| 块 | 生成 | 选择 |
|---|---|---|
| `system` | [system.ts](../../../packages/llm/src/storyteller/prompts/system.ts) 的常量 | 所有裁决共用一份 |
| `【当前决策】` | `JSON.stringify(projectQuestion(question, context).question, null, 2)` | 必装 |
| `【回答契约】` | `renderAnswerContract(question)` 的 `instructions` + `example` | 必装；按题型分支 |
| `【输出】` | 固定“只输出一个 JSON 对象，且顶层只有 answer” | 必装 |
| `【游戏上下文】` | `fitContext(projectPromptContext(context))` | 有上下文才出现；装不下时按下方顺序删 |

总预算 `MAX_STORYTELLER_PROMPT_CHARS = 64_000`，并先为纠错预留 `4000 + 500 + 契约长度 + 1000`。普通请求预留同样的空间，保证纠错时证据不被换掉。

### 8.2 `context` 的 key

| key | 生成 | 选择 |
|---|---|---|
| `ruleKnowledge` | 调用方传入的规则包 `{version, packets:[{id,text,sourceRevision}]}` | 白名单投影，未知字段丢弃 |
| `gameId` / `phase` / `night` / `day` / `pendingExecution` | 快照直接映射；`night = day + 1` | 有值才写 |
| `players[]` | 魔典座位：`seat / role / alignment / alive / drunk / poisoned / perceivedRole / deadVoteAvailable / publicAlive?` | 全员；不做裁剪（上下文预算不足时才会被整体判超限） |
| `scriptRoles[]` | `id / name? / team?` | 只投影公开字段 |
| `script` | `id / name / minPlayers / maxPlayers` | 有剧本才写 |
| `knownIdentities[]` | 说书人已知身份 `seat / role / alignment` | 有才写 |
| `publicFacts[]` | [evidence.ts](../../../packages/llm/src/storyteller/prompts/evidence.ts) 生成 | 可选，最先被删 |
| `publicStatements` | 公开声明条目 + `coverage` | 可选，第二顺位删除 |
| `pastOutcomes[]` | 历史裁决结果 | 可选，最后删除 |
| `evidenceCoverage` | 每个证据区的 `total / included / omitted` | 随删除同步递减 |
| `pendingNomination` | 当前待处理提名 | 有才写 |
| `history` | 见 8.3 | 可选 |
| `ongoingChoices[]` | `setup.applied` 与未结束的 `privateState.changed` | **不参与**历史裁剪，必须保留 |
| `pendingInformation[]` | 待送达信息，`delivery: 'pending'` | 有才写 |

### 8.3 `history` 的选择

[buildPromptHistory](../../../packages/llm/src/storyteller/prompts/history.ts#L27) 默认预算 12,000 字符：

1. 每条日志先分类 `delivery`：`truth` / `pending`（未公开）/ `public` / `private`；
2. 计算“相关座位” `relatedSeats`：提问者、被问者、登记查询的双方、信息目标等；
3. 打分排序：
   - 与 `registrationQuery.actionId` 完全相同：+1000；
   - 涉及相关座位：+100；
   - 同一 `actionId` 的其他事件：+50；
   - 今天且已公开/待送达：+20；
   - 同分按 `seq` 从新到旧；
4. 按分数从高到低装，装不下就跳过；
5. 装入后按 `seq` 恢复正序；
6. 每日摘要保留“最近一天”，更早的相邻两天不断合并，直到摘要总量不超过预算的三分之一；
7. `coverage` 记录总数、装入数、省略数与是否截断。

### 8.4 上下文超预算时的删除顺序

[fitContext](../../../packages/llm/src/storyteller/prompts/prompt.ts#L63) 从各数组的**开头**（最旧）删，重复序列化直到装下：

1. `publicFacts`
2. `publicStatements.entries`
3. `history.days`
4. `history.entries`（同时更新 `coverage`）
5. `pastOutcomes`

删掉的条数写进 `omittedForPrompt`；若全删完仍超限，直接报“必要主持状态超出提示词预算”，不发送请求。

### 8.5 `question` 的 key

[projectQuestion](../../../packages/llm/src/storyteller/prompts/projection.ts#L211) 按题型白名单输出：

| 题型 | key |
|---|---|
| `choosePlayer` | `type / prompt / roleId? / actorSeat? / candidates[{seat,alive}] / count{min,max}` |
| `chooseAlignment` | `type / prompt / roleId? / actorSeat?` |
| `chooseRole` | `type / prompt / roleId? / actorSeat? / candidates[{id,name,team}]` |
| `registerPlayer` | `type / prompt / player{seat,alive} / allowed[{role?,team?,alignment?}]` |
| `freeform` | `type / prompt / form?（按 information / pairInformation / bluffs / recognition / confirmation / grimoire 各自投影）/ reference?` |

`registrationQuery` 只投影可序列化字段；若带 `purpose`，再追加一句 `registrationConsequence` 说明这次登记会影响什么（[projection.ts:136](../../../packages/llm/src/storyteller/prompts/projection.ts#L136)）。函数、schema、未知字段不会进入提示词。

---

## 九、选择方法速查

1. **按任务分支，不按角色分支**：`system` 只分发言/行动；角色差异全部走 `context` 与 `contract`。
2. **投影先于预算**：`snapshot*` 阶段就丢弃未知字段、非法值和不可见记录，预算只处理已授权内容。
3. **必装项失败即失败**：任务、披露的最新记录、投票复核证据、公开来源证据都不做“降级发送”；`own-resources`、`current-day` 与证据锚点只是优先装入，仍可能被截断或跳过。
4. **证据按来源成组**：转述必须连同原话一起装；缺来源时宁可不装，也不留断链。
5. **摘要优先于细节**：披露按“每个受众每种 kind 的最新一条”固定；打法按“每个目标先一句”轮转。
6. **时间从新到旧**：聊天、事实、行动、争议声明都优先保留最近的内容。
7. **一半预算留给对话**：争议声明不能吃光聊天空间。
8. **角色卡四档**：`missing → omitted → base → full`，按“是否本席/候选/被点名”和预算逐级升级。
9. **确定性优先**：风格与伪装候选都用 `gameId` 哈希固定，避免同一局同一座位反复换人设。
10. **截断尽量可见**：正文被裁、整行被跳过或披露被省略时写 `historyTruncated`，说书人侧写 `coverage`；纯可选的规则包与打法装不下则静默省略，不改变其余字段。
