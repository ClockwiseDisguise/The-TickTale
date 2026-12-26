# AI 请求字段的生成

## 玩家

[回合协议](../../design/ai/prompt.md)使用 `ticktale-ai-player`。字段按[组装代码](../../../packages/llm/src/player/prompts.ts)的写入顺序排列。

| 消息与字段 | 数据来源或条件 |
| --- | --- |
| `system` | 通用规则、行动通则、公开角色和能力摘要 `scriptRolesIndex`、`standardSetup`、契约骨架与输出规则。同桌各席共享。 |
| `user.publicLedger`、`publicChat` | 各天的公开事件与昨天的提名摘要。仅发言和提名携带近期公聊。 |
| `day`、`phase`、`dayStage`、`self`、`alignmentGuide` | 当前日期与阶段、本席认知身份和相应的阵营指引。 |
| `keyAbilities`、`board`、`dayCourt`、`todayEvents` | 按需补充的相关能力原文、各席状态、当日庭审以及从公开账本分出的当日复活、处决和公开事件。 |
| `recentPublicChat` 或 `currentCourtSpeeches` | 发言和提名可补充共享部分未容纳的近期公聊。投票时另附本轮已有的指控和辩护。 |
| `dayPolicy`、`butlerVote`、`information` | 按需提供白天规则与管家投票限制。本席在同一天同阶段的连续收件共用 `day`、`phase` 和 `entries`。 |
| `roleStrategies` 或 `roleAction` | 发言使用策略卡。行动按需使用本职提示，猜队和获授的选人、选角任务省略。 |
| `actions`、`privateChat`、`myPastStatements` | 本人实际操作、可见私聊和邪恶频道消息。本人的原话只在发言、投票和提名且预算充足时另附。第三天起聊天原文只保留近两天。 |
| `memory`、`strategy` | 上一轮已提交的[席位状态](../../design/ai/player-state.md)。过期的主推目标带有 `stale` 标记。 |
| `persona`、`taskGuide`、`styleCue`、`avoidOpeningPrefixes` | 所有任务均提供对应指引。发言另附人设、表达角度和近期用过的开头。 |
| `task`、`contract`、`repair` | 本轮问题和动态约束。提名和投票按需提供 `task.riskAlerts`。行动重试才会在末尾附加纠错信息。 |

[授权投影](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)提供事实，[回合协调器](../../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)管理状态版本与提交。[契约](../../../packages/llm/src/player/contract.ts)限定本轮允许的回答和记忆更新。[输入预算](../../../packages/llm/src/player/prompt-budget.ts)按任务限制总长度。设置 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 后，超过容量的请求在发送前结束。推理与输出预算另见[调用策略](../../../packages/llm/src/player/provider.ts)。

## 说书人

说书人有独立的 `{ answer }` 回合契约。[固定答案](../../../packages/llm/src/storyteller/fixed-answer.ts)适用时直接交回引擎。需要模型的题目由[主持投影](../../../packages/llm/src/storyteller/prompts/projection.ts)和[房间主持上下文](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)提供，包括主持视角、当前裁决题和完整规则段落。主持的上下文预算可移除可选历史项，完整 `ruleKnowledge.sections` 随当前问题保留。范围与失败规则见[主持消息组装](../../../packages/llm/src/storyteller/prompts/prompt.ts)。
