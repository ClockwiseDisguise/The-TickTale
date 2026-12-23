# AI 玩家回合协议

[协议类型](../../../packages/llm/src/player/types.ts)和[提示清单](../../../packages/llm/content/player/manifest.json)共同标识 `player-turn-v6`。每轮调用包含一条 `system` 消息和一条 `user` 消息。下面按[组装代码](../../../packages/llm/src/player/prompts.ts)的实际顺序说明各段内容。

![提示词从共享规则到本轮答案约束的排列顺序](../../submission/assets/ai-prompt-layers.svg)

## 同桌共用的输入

`system` 包含认知边界、发言指引、行动通则、本局公开剧本、标准配比、答案结构和输出规则。公开剧本给出可能出现的角色。真实分配结果不在其中。

`user` 从本席认知阵营的指引 `alignmentGuide` 开始，之后才是 `publicLog`。即便两席看见完全相同的公聊，前缀仍可能在阵营处就出现差异。[早期回放实验](../../records/experiments/two-fixed-front-validation.md)采用旧布局，复用比例只反映当时样本。

## 随席位和任务变化的输入

| 顺序 | 内容与生成条件 |
| --- | --- |
| 1 | 公开记录之后依次提供 `self` 和 `information`，描述本席状态与实际收到的消息。 |
| 2 | 发言时提供 `roleStrategies`，最多包含本职和伪装角色两张策略卡。其他任务按需提供 `roleAction`。猜队和他人授予的选人、选角任务省略本职行动卡。 |
| 3 | `actions`、`privateLog` 保存已做的选择和已送达的私聊。发言、投票和提名另附 `myPastStatements`。 |
| 4 | `memory`、`strategy`、`mood` 延续本席判断。发言任务附 `persona`，行动任务附 `taskGuide`。 |
| 5 | `task` 给出任务、候选和资格，`contract` 限制可接受的答案。行动重试时，末尾可追加 `repair`。 |

第三天起，公聊与私聊只保留近两天的原话。死亡、提名和表决等正式事件继续保留，较早的聊天线索可以从[座位笔记](player-state.md)找回。

## 输出与提交

`TurnOutput<A>` 包含 `update` 和 `answer`。例如下面的玩家想追问 4 号，暂时保持自己的笔记不变。

```json
{
  "update": {},
  "answer": { "say": ["4 号，你昨晚查了谁？"], "mentions": [4] }
}
```

发言还可以选择沉默。选人、提名和投票各有独立答案类型，消息正文里说“我投 4 号”不会触发投票。格式错误先由[本地恢复器](../../../packages/llm/src/player/recovery.ts)尝试修复，再按原契约检查资格。只有[本轮操作得到确认](player-refactor-architecture.md)后才应用状态草稿。
