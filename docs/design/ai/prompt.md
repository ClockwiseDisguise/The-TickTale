# AI 玩家回合协议

[协议类型](../../../packages/llm/src/player/types.ts)和[提示清单](../../../packages/llm/content/player/manifest.json)共同标识 `ticktale-ai-player`。每轮调用包含一条 `system` 消息和一条 `user` 消息。下面按[组装代码](../../../packages/llm/src/player/prompts.ts)的实际顺序说明各段内容。

## 同桌共用的输入

`system` 包含认知边界、发言指引、行动通则、本局公开剧本、标准配比、答案结构和输出规则。公开剧本给出可能出现的角色。真实分配结果不在其中。

`user` 从公开账本 `publicLedger` 开始。发言和提名接着提供近期公聊 `publicChat`，然后才加入本席身份和阵营指引。投票省去整段公聊，在当前庭审状态旁附上本轮的指控和辩护 `currentCourtSpeeches`。[早期回放实验](../../records/experiments/two-fixed-front-validation.md)采用旧布局，复用比例只反映当时样本。

## 随席位和任务变化的输入

| 顺序 | 内容与生成条件 |
| --- | --- |
| 1 | `day`、`phase` 和可选的 `dayStage` 标明当前时间。`self` 与 `alignmentGuide` 按本席认知提供身份与指引。随后给出座位事实 `board`、当日庭审 `dayCourt`、适用的规则限制和正式收件 `information`。 |
| 2 | 发言时提供 `roleStrategies`，最多包含本职和伪装角色两张策略卡。其他任务按需提供 `roleAction`。猜队和他人授予的选人、选角任务省略本职行动卡。 |
| 3 | `actions`、`privateChat` 保存本席已做的选择和可见的私聊、邪恶频道消息。发言、投票和提名另附 `myPastStatements`。 |
| 4 | `memory`、`strategy` 延续本席判断。发言任务附只读的 `persona`，行动任务附 `taskGuide`。 |
| 5 | `task` 给出任务、候选和资格，`contract` 限制可接受的答案。行动重试时，末尾可追加 `repair`。 |

## 公开事实的保留范围

当天已结算的提名逐轮列在 `dayCourt.rounds`。待处决者 `onBlock` 和已处决者 `executedToday` 分开记录。例如，先后两轮都得到 4 票并达到门槛，平票会清空待处决席，但 `highestVotesToBeat` 仍为 4，下一轮至少需要 5 票才能领先。

`publicLedger.yesterdayNominations` 保留昨天每轮的提名人、被提名人、票数、可见的赞成者与结果。更早的日期仅保留死亡、复活、处决与公开声明等重要事件。聊天不混入系统日志，第三天起只保留近两天的原话。较早的聊天线索可查阅本席此前写下的[座位笔记](player-state.md)。

## 输出与提交

`TurnOutput<A>` 包含 `update` 和 `answer`。例如下面的玩家想追问 4 号，暂时保持自己的笔记不变。

```json
{
  "update": {},
  "answer": { "say": ["4 号，你昨晚查了谁？"], "mentions": [4] }
}
```

发言还可以选择沉默。选人、提名和投票各有独立答案类型，消息正文里说“我投 4 号”不会触发投票。格式错误先由[本地恢复器](../../../packages/llm/src/player/recovery.ts)尝试修复，再按原契约检查资格。只有[本轮操作得到确认](player-refactor-architecture.md)后才应用状态草稿。
