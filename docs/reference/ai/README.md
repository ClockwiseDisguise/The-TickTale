# AI 玩家与 AI 说书人

普通房间分别选择主持和玩家席。AI 玩家依据自己座位可见的信息发言或行动，AI 说书人依据主持视角回答引擎提出的裁决问题。要在本地开一局，见[普通房间的 AI 玩家](../../guides/gameplay/ai-seats.md)和[账号模型配置](../../guides/operations/Runtime.md#ai-模型配置)。

## 按调用职责查源码

| 要追的问题 | 入口 |
| --- | --- |
| 哪些座位由 AI 控制？何时取消本局任务？ | [房间 AI 生命周期](../../../apps/server/src/application/ai-player/runtime/room-ai-runtime.ts) |
| 什么时候考虑发言、提名、投票或夜间行动？ | [玩家控制器](../../../apps/server/src/application/ai-player/runtime/room-ai-players.ts) · [发言时机](../../../packages/llm/src/player/speech-timing.ts) |
| 这次请求能看到哪些聊天、证词和角色知识？ | [任务上下文](../../../packages/llm/src/player/task-context.ts) · [证据归属](../../../packages/llm/src/player/evidence.ts) · [玩家资料适配](../../../apps/server/src/application/ai-player/player-wiki-knowledge.ts) |
| 发言和行动用哪段固定提示词？ | [提示词与两条消息的组装](../../../packages/llm/src/player/prompts.ts)按任务选择发言或决策指令。[玩家模型入口](../../../packages/llm/src/player/provider.ts)组装上下文、发起请求并校验回答。[预设目录](../../../apps/server/src/application/ai-player/presets/)保存节奏、披露策略和口吻。 |
| 模型生成的话在什么时候真正送达？ | [房间投递](../../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts) · [分席记忆](../../../apps/server/src/application/ai-player/runtime/room-ai-memory.ts) |
| 主持何时需要模型，哪些题可以直接作答？ | [房间说书人接线](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts) · [主持模型入口](../../../packages/llm/src/storyteller/provider.ts) · [固定答案](../../../packages/llm/src/storyteller/fixed-answer.ts) · [主持提示词](../../../packages/llm/src/storyteller/prompts/) |
| 一局内实际发出了多少请求？ | [按局汇总用量](../../../apps/server/src/application/rooms/room-game-usage.ts) · [五人真实模型对照](../../records/validation/ai-players/ai-five-seat-deepseek-20261121.md) |

逐条追查最终请求中的固定文字，可对照玩家和说书人的[提示词原文、选取条件与源码位置](AIPromptTextSources.md)；每个 key 的值怎么生成、预算不够时怎么取舍，见[请求字段的生成与选择](AIPromptKeyGeneration.md)。

## 设计和验收

[玩家架构设计](../../design/ai/old/AISystemArchitecture.md)定义发言时机、依据、披露策略和风格。[提示词框架](../../design/ai/old/AIPromptFramework.md)用一份合成请求解释各部分的来源，示例按文内基线区分已有行为与目标。[重构执行手册](../../records/plans/AISystemRefactorRunbook.md)记录切换步骤与可复跑检查；各阶段结果和待补的真人评阅见[集成验收](../../records/validation/ai-players/ai-refactor-integration-20261121.md)。

早期说书人、单人局和 Wiki 方案按时间收在[历史方案索引](../../records/plans/README.md)。
