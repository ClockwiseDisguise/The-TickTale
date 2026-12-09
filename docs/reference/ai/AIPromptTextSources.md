# AI 提示词文本来源

## 玩家

| 进入模型的文本 | 来源 |
| --- | --- |
| 通用规则、阵营、输出和任务说明 | [玩家提示清单](../../../packages/llm/content/player/manifest.json) · [通用](../../../packages/llm/content/player/common.md) · [阵营](../../../packages/llm/content/player/alignments/) · [输出](../../../packages/llm/content/player/output.md) · [任务](../../../packages/llm/content/player/tasks/) |
| 格式重试说明 | [格式重试文案](../../../packages/llm/content/player/repair.md) |
| 公开剧本的角色名和能力 | [公开角色目录](../../../packages/content/src/role-catalogue.ts) · [剧本投影](../../../apps/server/src/application/ai-player/runtime/player-content.ts) |
| 本席认知角色和当前伪装角色的打法卡，最多两张 | [角色策略卡](../../../packages/content/role-strategies/)；统一进入 system 末尾的只读 `roleStrategies.own`、`roleStrategies.bluff` |
| 本席初始说话习惯与例句 | [人设卡](../../../packages/content/personas/) · [状态初始化](../../../packages/llm/src/player/state.ts) |
| 运行中的原始记录与正式任务文字 | [本席事实](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts) · [操作任务](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts) |
| 局部更新与答案的结构规则 | [动态 JSON Schema](../../../packages/llm/src/player/contract.ts) |

[提示读取器](../../../packages/llm/src/player/content.ts)校验文案清单和摘要，[玩家消息组装](../../../packages/llm/src/player/prompts.ts)生成两条消息。模型逐轮维护自己的状态和表达。本席能看到的聊天正文原样进入 `log`。

## 说书人和 Wiki

说书人的固定说明在 [system.ts](../../../packages/llm/src/storyteller/prompts/system.ts)。[房间说书人](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)根据问题的正式角色 ID 和登记能力角色读取完整能力与统一后的规则章节（来源为运作方式或规则细节），加入 `ruleKnowledge.sections`。每段保留来源版本和段落 ID。[主持消息组装](../../../packages/llm/src/storyteller/prompts/prompt.ts)合并裁决题、上下文和答复约束。

角色和规则 Wiki 按需从 [完整资料](../../../packages/content/src/knowledge/full.ts)读取原文。网页能继续显示打法和伪装等文章章节。资料来源、导入和验证见[共享资料说明](../../../packages/content/knowledge/README.md)。
