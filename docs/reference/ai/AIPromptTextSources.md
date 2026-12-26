# AI 提示词文本来源

## 玩家

| 进入模型的文本 | 来源 |
| --- | --- |
| 同桌共享的规则和输出规范 | [清单](../../../packages/llm/content/player/manifest.json) · [通用规则](../../../packages/llm/content/player/shared/common.md) · [行动通则](../../../packages/llm/content/player/action/common-rules.md) · [输出](../../../packages/llm/content/player/shared/output.md) |
| 本席阵营、任务指引和格式重试 | [阵营](../../../packages/llm/content/player/shared/alignments/) · [发言](../../../packages/llm/content/player/speech/guide.md) · [行动](../../../packages/llm/content/player/action/) · [纠错](../../../packages/llm/content/player/shared/repair.md) |
| 公开剧本的角色名、能力摘要和相关能力原文 | [公开角色目录](../../../packages/content/src/role-catalogue.ts) · [剧本投影](../../../apps/server/src/application/ai-player/runtime/player-content.ts) · [能力筛选](../../../packages/llm/src/player/prompt-budget.ts) |
| 发言时的本职与伪装打法，行动时的本职提示 | `user.roleStrategies` 读取[策略卡](../../../packages/content/role-strategies/)，`user.roleAction` 按任务读取[行动卡](../../../packages/content/role-actions/)。 |
| 本席说话习惯、气泡数量限制、表达角度和近期用过的开头 | [人设卡](../../../packages/content/personas/) · [状态初始化](../../../packages/llm/src/player/state.ts) · [风格选择器](../../../packages/llm/src/player/style-director.ts) |
| 公聊接话、私聊目的、邪恶频道分工和行动风险 | [公聊调度](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-scheduler.ts) · [私聊调度](../../../apps/server/src/application/ai-player/runtime/private-floor.ts) · [风险提示](../../../packages/llm/src/player/risk-guard.ts) |
| 公开账本、当日庭审、可见聊天与正式任务文字 | [本席事实](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts) · [聊天筛选](../../../packages/llm/src/player/history.ts) · [操作任务](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts) |
| 局部更新与答案的结构规则 | [动态 JSON Schema](../../../packages/llm/src/player/contract.ts) |

[提示读取器](../../../packages/llm/src/player/content.ts)校验清单和摘要。[消息组装](../../../packages/llm/src/player/prompts.ts)根据本席可见记录生成两条消息，第三天起只保留今天和昨天的聊天原文。

## 说书人和 Wiki

说书人的固定说明在 [system.ts](../../../packages/llm/src/storyteller/prompts/system.ts)。[房间说书人](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)根据问题的正式角色 ID 和登记能力角色读取完整能力与统一后的规则章节（来源为运作方式或规则细节），加入 `ruleKnowledge.sections`。每段保留来源版本和段落 ID。[主持消息组装](../../../packages/llm/src/storyteller/prompts/prompt.ts)合并裁决题、上下文和答复约束。

角色和规则 Wiki 按需从 [完整资料](../../../packages/content/src/knowledge/full.ts)读取原文。网页能继续显示打法和伪装等文章章节。资料来源、导入和验证见[共享资料说明](../../../packages/content/knowledge/README.md)。
