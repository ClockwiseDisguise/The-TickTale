# AI 玩家回合协议

[协议类型](../../../packages/llm/src/player/types.ts)和[提示清单](../../../packages/llm/content/player/manifest.json)共同标识 `ticktale-ai-player`。每轮调用包含一条 `system` 消息和一条 `user` 消息。下面按[组装代码](../../../packages/llm/src/player/prompts.ts)的实际顺序说明各段内容。

## 同桌共用的输入

`system` 包含认知边界、行动通则、本局公开剧本索引 `scriptRolesIndex`、标准配比 `standardSetup`、答案结构和输出规则。索引列出可能出现的角色及其能力摘要。真实分配结果不在其中。

`user` 从公开账本 `publicLedger` 开始。账本中当日条目仅含日期和夜间死亡，白天新发生的事件另列在 `todayEvents`，使同桌各席复用相同的消息开头。发言和提名接着提供公聊 `publicChat`，超出共享部分的近期发言在后面的 `recentPublicChat` 中补充。投票省去这两段公聊，在当前庭审状态旁附上本轮至多 4 条指控和辩护 `currentCourtSpeeches`。

## 随席位和任务变化的输入

| 顺序 | 内容与生成条件 |
| --- | --- |
| 1 | `day`、`phase` 和可选的 `dayStage` 标明当前时间。先列全桌可复用的座位事实 `board`、当日事件和近期发言。通过 `self.seat` 定位本席，`alignmentGuide` 与 `keyAbilities` 按本席认知提供指引和相关能力原文。随后给出含本席投票信息的 `dayCourt`、规则限制和正式收件 `information`。 |
| 2 | 发言时提供 `roleStrategies`，最多包含本职和伪装角色两张策略卡。其他任务按需提供 `roleAction`。猜队和他人授予的选人、选角任务省略本职行动卡。 |
| 3 | `actions`、`privateChat` 保存本席已做的选择和可见的私聊、邪恶频道消息。发言、投票和提名在预算充足时另附 `myPastStatements`。 |
| 4 | `memory`、`strategy` 延续本席判断。各类任务都有 `taskGuide`。发言另附只读人设 `persona`、[表达指引](strategy-model.md) `styleCue` 和 `avoidOpeningPrefixes`。 |
| 5 | `task` 给出任务、候选和资格。提名和投票可能附带基于本席可见线索的 `riskAlerts`。`contract` 限制可接受的答案。行动重试时，末尾可追加 `repair`。 |

## 公开事实的保留范围

当天已结算的提名逐轮列在 `dayCourt.rounds`。待处决者 `onBlock` 和已处决者 `executedToday` 分开记录。例如，先后两轮都得到 4 票并达到门槛，平票会清空待处决席，但 `highestVotesToBeat` 仍为 4，下一轮至少需要 5 票才能领先。

`publicLedger.yesterdayNominations` 保留昨天每轮的提名人、被提名人、票数、可见的赞成者与结果。账本较长时，这些字段改用 `yesterdayColumns` 标明顺序，数据按轮列在 `yesterdayRounds`。更早的日期仅保留死亡、复活、处决与公开声明等重要事件。

[聊天筛选](../../../packages/llm/src/player/history.ts)从第三天起仅取昨天和今天的发言。同日公聊超过 60 条时，每次从最早的记录起折叠 25 条。每对私聊双方合计最多保留最近 12 条，邪恶频道也最多保留 12 条。较早的线索可查阅本席此前写下的[座位笔记](player-state.md)。

## 输入长度与思考时间

[输入预算](../../../packages/llm/src/player/prompt-budget.ts)按两条消息的正文合计长度计算。发言上限为 12,000 字符，尽量控制在 9,500 字符以内。提名上限为 8,000 字符，投票和其他行动为 7,000 字符。空间不足时逐级压缩历史、策略卡和主观笔记，保留合法候选。仍然超限的输入会在调用前报错。

[调用策略](../../../packages/llm/src/player/provider.ts)根据任务、模型能力和剩余时间选择思考方式。一般发言默认至少需要 4 秒，开启思考时至少需要 12 秒。同一阶段内，调度器按席位和发言任务记住模型实际采用的最低余时，停止重复安排来不及派发的发言。庭审指控和辩护采用独立的 4.5 秒下限，剩余不足 8 秒时优先降低推理强度或关闭思考。普通提名和投票也可加速。短提名轮会预留两次询问的时间。涡流空过风险只在无人待处决、无人已处决且进入提名阶段最后三分之一时才提示，最长提前 25 秒。收到 `riskAlerts` 时保留推理预算，在支持思考开关的模型上开启思考。

## 输出与提交

`TurnOutput<A>` 包含 `update` 和 `answer`。例如下面的玩家想追问 4 号，暂时保持自己的笔记不变。

```json
{
  "update": {},
  "answer": { "say": ["4 号，你昨晚查了谁？"], "mentions": [4] }
}
```

发言还可以选择沉默。选人、提名和投票各有独立答案类型，消息正文里说“我投 4 号”不会触发投票。格式错误先由[本地恢复器](../../../packages/llm/src/player/recovery.ts)尝试修复，再按原契约检查资格。只有[本轮操作得到确认](player-refactor-architecture.md)后才应用状态草稿。
