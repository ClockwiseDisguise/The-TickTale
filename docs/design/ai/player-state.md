# AI 玩家状态与提交

一席 AI 可以记住“4 号自称洗衣妇”，也可以怀疑这句话。4 号是否存活、今天能不能再被提名、这席 AI 能执行谁的能力，仍由房间和引擎决定。排查“记错了”时，先定位问题出在**实际送达、输入裁剪、主观判断、草稿提交**中的哪一步。

本文对应 `ticktale-ai-player`。字段定义见[玩家类型](../../../packages/llm/src/player/types.ts)，消息格式见[回合协议](prompt.md)，调度见[玩家运行架构](player-refactor-architecture.md)，同一条信息如何披露见[策略与表达](strategy-model.md)。

## 1. 每局每席的两份输入

[房间运行时](../../../apps/server/src/application/ai-player/runtime/room-ai-runtime.ts)为每个 AI 席绑定游戏、账号、座号和公开剧本。它分别维护本席可见事实与已接纳的 `PlayerState`。调用 `speak` 或 `decide` 时，把二者铺平到 `PlayerContext`，另传 `PlayerTask` 和调用选项。消息中的 `task` 由组装器写入，状态中没有任务队列。

| 对象 | 谁负责 | 能说明什么 |
| --- | --- | --- |
| `self`、`board` | [本席事实投影](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)读取授权快照与事件 | 自己获知的角色、阵营、互认、疯狂约束和剩余次数，以及各席公开生死、亡者票、提名状态。当前认知可能与后台真实身份不同 |
| `information`、`actions` | [本席收件与操作文案](../../../apps/server/src/application/ai-player/runtime/room-ai-player-reference.ts)及事件投影 | 前者记录正式告知的实际内容，后者记录本人做过的选择等。收到的读数可能受醉毒或特殊登记干扰，做过选择也不能证明能力生效 |
| `dayCourt`、`publicLedger`、`dayPolicy`、`butlerVote` | 房间按可见范围生成 | 当前庭审、历史公开结果、白天规则与管家投票条件。暗投未知不能按零票记，待处决、已处决和死亡分开判断 |
| `publicChat`、`currentCourtSpeeches`、`privateChat` | 授权聊天与本轮庭审截取 | 区分原话、转述、假设和改口。私聊与邪恶频道只在已获授权的范围内使用 |
| `memory`、`strategy`、`persona` | [席位状态仓库](../../../apps/server/src/application/ai-player/runtime/room-ai-state.ts) | 只保留本局本席的主观笔记、打算和人设选择。模型只能提议修改前两项 |
| 当前问题与候选 | [行动适配](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts)或[发言调度](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-scheduler.ts) | 规定这一刻可以说什么、选谁、能否弃权。自称某角色、保留一条假跳计划都不会授予能力 |

例如，被授予选人机会的玩家要按本次问题选人。即使他一直自称占卜师，系统也不会因此发给他占卜师的查验结果。互认收件里含多名候选时，不能把名单顺序当作后台身份确认。若怀疑 4 号被错误登记，在笔记里保留依据和疑点即可。

## 2. 初始状态与写入范围

[状态初始化与合并](../../../packages/llm/src/player/state.ts)从空笔记开始，不给每个他席预填身份或倾向。以下用已存在的[人设卡](../../../packages/content/personas/quiet-anchor.json)示例。

```json
{
  "memory": { "thesis": "", "reads": {} },
  "strategy": {
    "bluff": null,
    "stance": "watch",
    "disclose": "others-only",
    "push": null,
    "whisperIntent": null,
    "note": ""
  },
  "persona": { "cardId": "quiet-anchor" }
}
```

`TurnOutput<A>` 的两个必需键是 `update` 和 `answer`。`update` 类型为 `PlayerStatePatch`，只有可选的 `memory`、`strategy`。无变化返回 `{}`。省略的顶层字段沿用原值。`null` 的含义由具体字段决定。

| 回合 | 能读 | 允许写入 `update` | 接纳条件 |
| --- | --- | --- | --- |
| 发言，含公聊、私聊和邪恶频道 | 可见事实、笔记、策略和只读人设投影 | `memory`、`strategy` | 有效沉默，或实际发布取得匹配回执 |
| 提名、投票、选人、选角、选阵营、猜队、能力选项、确认 | 按任务裁剪的事实、笔记和策略 | 仅 `strategy`，连 `memory: {}` 也不合法 | 契约允许的 `kind: "skip"`，或外部操作获接纳 |
| 宿主直接执行的 `runEffect` | 由适配器核验操作条件 | 没有模型补丁 | 只结算操作，例如本地投票捷径或必要行动兜底 |

[严格解析](../../../packages/llm/src/player/contract.ts)拒绝额外键及越权更新。[本地恢复器](../../../packages/llm/src/player/recovery.ts)可能丢弃多余字段、剔除非法的单行笔记或行动回合的 `memory`，再把保留下来的值送回严格解析。不能把恢复成功当成放宽协议，也不能用补丁替不合法的行动指定另一个候选。

## 3. 记忆怎样跨轮保留

`memory.thesis` 是第一人称工作判断，更新时整串替换，超长保留**末尾 240 个 Unicode 码点**。`memory.reads` 以当前牌桌上其他席位的十进制座号字符串为键，禁止自己的座号。一次更新按座号、再按行内字段合并。一行给 `null` 删除整行，`reads: {}` 不清空已有内容。

| 行内可选键 | 允许值与用途 |
| --- | --- |
| `claim`、`info` | 字符串，分别记录对方声称的身份、报告的信息。保留发言日和来源有助于次日核对 |
| `lean` | `good`、`sus`、`evil`、`unknown`，表示本席判断 |
| `vote` | `push`、`willing`、`hold`、`avoid`，表示本席对该目标的投票倾向。实际票型查庭审记录 |
| `note` | 字符串，保留末尾 80 个 Unicode 码点，可写下一次要验证的矛盾 |

假设自己是 2 号，昨天已记下 4 号自称洗衣妇。今天 4 号改称图书管理员。以下是一次可提交的公聊输出。

```json
{
  "update": {
    "memory": {
      "thesis": "我先核对两次说法，再决定是否支持提名。",
      "reads": {
        "4": {
          "claim": "今天改称图书管理员",
          "lean": "sus",
          "note": "昨天自称洗衣妇，先问为何改口"
        }
      }
    },
    "strategy": { "stance": "watch", "whisperIntent": { "target": 4, "topic": "核对首夜原话" } }
  },
  "answer": { "say": ["4 号，你昨天说的洗衣妇是替人挡刀吗？"], "mentions": [4] }
}
```

若原来有 `reads["4"].info`，本次未写就保留。回执确认后才看得到新笔记。若发出前阶段切换、草稿被取消，旧判断继续有效。若第二天没有记下改口，第三天的模型不能假设能读到第一天的原话。[聊天窗口](../../../packages/llm/src/player/history.ts)和[输入预算](../../../packages/llm/src/player/prompt-budget.ts)会缩短原文和部分笔记的展示范围，裁剪本身不会删除状态仓库里的记录。

## 4. 策略、伪装与人设

| `strategy` 字段 | 写法及合并规则 |
| --- | --- |
| `stance` | `push`、`watch`、`defend`，当前立场 |
| `disclose` | `full`、`half`、`fake`、`others-only`，当前披露方式 |
| `note` | 策略备注字符串，与某一座位的 `reads.*.note` 分开 |
| `push` | `{ target, day?, reason? }` 或 `null`。目标须在座号范围内。写新对象时整体替换，后续提名还要检查当日、存活、候选与待处决席 |
| `whisperIntent` | `{ target, topic, day? }` 或 `null`。对象整体替换。必须指向他席，主题去首尾空白后非空，取末尾 80 个码点 |
| `bluff` | 当前伪装或 `null`。同角色允许局部合并，换角色要求完整新计划 |

新建或更换伪装需要公开剧本中的 `roleId`、动机 `why`（`magnet`、`bait`、`cover`、`stall`、`blend`、`pollute`、`frame`）和阶段 `stage`（`planned`、`claimed`、`covering`、`dropped`）。可附编造的读数 `reading` 和退出方案 `exit`。后者可含 `when`、`line` 与 `how`（`jam`、`counter`、`pass`）。同角色更新会合并 `exit` 的子字段。解析时 `reading: null` 或 `exit: null` 视作省略，不会清空旧值。要移除整项伪装用 `bluff: null`。`stage: "dropped"` 仍保留对象。

房间生成新意图时用当时的 `scope.day` 标记 `push` 和 `whisperIntent`，覆盖模型自填日期。提交时沿用生成日，迟到的回执不能让昨日计划重新变成今日计划。

- [消息组装](../../../packages/llm/src/player/prompts.ts)在主推日期早于今天、目标已死或已在待处决席时，给投影附加 `push.stale: true`。该标记不写回仓库，模型也不能回填。提名调度另查当日适格目标。
- [主动私聊](../../../apps/server/src/application/ai-player/runtime/private-floor.ts)只消费日期等于今天的已提交意图，还要核对双方存活、当日是否已聊、真人活动和[额度](../../../apps/server/src/application/ai-player/runtime/room-ai-budget.ts)。前两天缺少当日意图时，调度器可据本席正式收件、选人记录或邻座另行发起核实。意图不保证送达。
- 跨日不会整份清空笔记、伪装和策略。新一天应结合公开结果、复活、身份变化和新收件修正旧判断。没有日期的旧主推也不能直接当成当天的提名依据。

`persona.cardId` 由宿主选定，有可用的指定人设时优先使用，否则从已加载人设中抽取。模型不能修改卡号或卡面。**旧版 `persona.mood` 已废弃**，无初始情绪、强度或情绪补丁。发言只收到卡面表达特征与气泡上限，省略卡号、卡名和昵称。[风格选择器](../../../packages/llm/src/player/style-director.ts)结合当前场景、最近已发布的表达角度和开头生成提示。草稿被取消不会占用新的表达角度。

## 5. 从草稿到接纳

[同席协调器](../../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)以游戏和玩家绑定一条队列，按 `requestId` 去重。状态快照从 `revision = 0` 开始，读写使用副本。这里的版本只保护主观状态，与授权事件的进度、投票游标分别检查。

1. **排队与生成。** `queued → draft`。优先级从高到低为 `mandatory`、`defense`、`optional`。较高优先级可打断同席尚在生成或等待发布的草稿。先刷新并验证机会，再读快照，记录版本和生成日。
2. **准备与复核。** 对照 `gameId`、`playerId`、`requestId` 检查结果，解析答案和补丁。`prepare` 可等待频道或真实选票。发布前再次刷新，检查归属、取消信号、期限、任务有效性和状态版本。失败即丢弃，不能用旧草稿覆盖新状态。
3. **无外部写入的接纳。** 有效的 `{ "silent": true }` 和合法 `{ "kind": "skip" }` 在复核后直接接纳，提交本轮允许的补丁，执行状态记作 `silent`。选角返回 `roleId: null` 或投票放手有各自的动作语义，不能按这两个分支处理。
4. **外部写入。** `committing` 起独占本席，写入前仍由房间检查 `canPublish`。回执必须含 `accepted: true`、匹配的 `gameId`、`playerId` 和 `operationId`。首个操作 ID 等于 `requestId`。聊天另核频道、私聊对端、非空 `entryId` 和正安全整数 `seq`。动作按[执行接口](../../../apps/server/src/application/ai-player/runtime/room-ai-players.ts)的 `accepted` 确认，后续 `completed`、最终票型或能力结果另看结算。
5. **处理不确定结果。** 明确 `rejected` 才能按拒绝丢弃。异常、查无明确结论或回执不匹配时继续 `lookup`、`reconcile` 或等待事件。首个观察可为 `unknown`，此时本席仍被占用。要等最终结果用 `settlement(requestId)`。一旦收到有效接纳回执，不再用写入自身造成的事实变化倒推该次操作无效。
6. **提交一次。** 只有已接纳的模型回合才调用 `commit(requestId, expectedRevision, patch)`。重复 ID 返回当前快照，新 ID 遇到版本不符会报错。通过复验后合并并将版本加一，即使补丁为 `{}`。取消、拒绝、失败的草稿均不提交。房间排空并释放席位后，旧仓库不再可读。

### 多气泡、跨日和迟到回执

[发言队列](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts)把首泡回执交给 `holdReceipt`，席位进入 `delivering`。第二泡用 `requestId.2` 单独追踪。尾泡仍须通过[实时频道检查](../../../apps/server/src/application/ai-player/runtime/room-ai-channels.ts)，包括同局、同日、同昼夜阶段、同席及频道可用。它不照搬首泡的全部白天子阶段条件。跨日停止未发尾泡。尾泡被拒或不再适用时，首泡已经发生，队列用首泡回执结束并提交一次。要查究竟说了几句，读取真实聊天记录。

[送达协调](../../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts)在回执迟迟未明时可先让出频道。默认等待 30 秒，庭审还会在发言截止时让出。让出频道不释放原席位的写入归属，不能据此重发。核对中发现首泡确已发布，仍按原请求结算。

### 投票预取

[预取控制器](../../../apps/server/src/application/ai-player/runtime/vote-prefetch.ts)可在辩论期为投票顺序靠前的席位准备答案和策略。草稿卡在 `prepare`，直到真实可写的投票任务出现。提名轮次、选票任务不符或出现新增风险会淘汰预取。声明待处理、写入暂停、游标已过等也会阻止旧草稿继续。辩护内容变化时，若尚未轮到本席且时间充足，可安排复核。已取消的预取不占用正式投票机会，实际投票回执也不能替代最终结算票型。

## 6. 五期优化留下的维护原则

| 现场问题 | 现行取舍与检查方法 |
| --- | --- |
| 一期，规则、打法和人设混在一起 | 对照 `self`、正式收件和本轮候选。把策略与表达建议留在卡片或主观状态里 |
| 二期，照搬单个剧本的定式、误把他人说法当亲历 | 依据本局公开剧本核查规则，保留发言者、频道和日期。用转述、反问和改口的对照例检查依据来自谁 |
| 三期，连发和两席反复互相点名挤掉真人插话 | 一次普通发言最多两泡，庭审、邪恶频道及主动一对一私聊只发一泡。按实际送达计发言，限制连续互相唤醒，给真人留出插话窗口 |
| 四期，风格压过证据，沉默席长期无机会 | 开场兼顾新死者和有信息的席位，允许无新依据时沉默。受压时优先核对配比、生死时序和互斥证词。邪恶席可先准备伪装，稍后再披露 |
| 五期，旧发言抢占新问题或频繁作废 | [公聊管理](../../../apps/server/src/application/ai-player/runtime/floor-manager.ts)按实际公聊轮次轮换。普通新消息不一律取消在途草稿，真人直接提问可挤掉未发布的主动发言。阶段、窗口和任务变化各自复核 |

修改这些边界时，优先选一条有歧义的实际链路复核。例如同一份补丁在“发送前取消”“首泡成功后跨日”“回执先未知后成功”三种情况下应分别提交零次、一次、一次。证据口径见[评测规范](../../reference/ai/evaluation.md)，字段裁剪与资源来源见[提示词来源](../../reference/ai/AIPromptTextSources.md)。
