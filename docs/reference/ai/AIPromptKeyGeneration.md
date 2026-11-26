# AI 请求字段的生成

## 玩家

| 消息 / 字段 | 生成方式 |
| --- | --- |
| `system` | 合并通用提示、认知阵营说明、输出约束、公开剧本角色表及本席打法卡。固定前缀依据资料及协议摘要、剧本与本席认知复用。 |
| `user.self` | 按本席权限读取自身认知角色与阵营、公开桌况、当前阶段和可见操作资格。 |
| `user.information` | 正式送达本席的读数、身份、私密信息和获准查看的魔典，连续同日期、阶段的记录共用 `{ day, phase, entries }` 组头。 |
| `user.actions` | 本席真实提交的选择、能力与投票记录，采用相同分组。 |
| `user.log` | 按正式送达顺序排列的全量授权聊天和公开事件原文，采用相同分组，保留原话、座位或身份称呼，移除记录和账号追踪 ID。迟到记录不按日期重排。 |
| `user.memory`、`strategy`、`persona` | 本席的唯一当前状态。怀疑沿用五档；读数可信度、角色把握和关系强度均为极低、较低、中等、较高、极高标签。 |
| `user.task` | 当前发言频道与触发条件，或正式操作及其候选范围。任务文案为 `instruction`，正式问题原文为 `prompt`。 |
| `user.contract` | 从任务、状态和注册范围实时生成的 JSON Schema，要求模型同时返回 `update` 与 `answer`。 |

[权限投影](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)基于正式快照和送达历史。每席的 [协调器](../../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)维护状态版本并处理排队、提交和回执。固定与动态消息在 [prompts.ts](../../../packages/llm/src/player/prompts.ts)组装。频道、输入暂停、冷却、截止和额度均使用结构化元数据或时钟。

当前玩家协议是 `player-turn-v4`。发言答案为 `{ say: readonly string[]; mentions?: readonly number[] }` 或 `{ silent: true }`，操作答案按任务区分。`say` 为 1 至人设 `maxBubbles` 条单行文本，最多 2 条，公聊 `mentions` 至多包含两个合法在场座号。每次物理请求保留两条消息，格式重试的说明进入同一 `user.task`。设置 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 时，超出完整两条消息 UTF-16 长度的请求在发送前以容量错误结束。默认发送完整输入，输出预算为 4096 tokens。

## 说书人

说书人有独立的 `{ answer }` 回合契约。[固定答案](../../../packages/llm/src/storyteller/fixed-answer.ts)适用时直接交回引擎。需要模型的题目由[主持投影](../../../packages/llm/src/storyteller/prompts/projection.ts)和[房间主持上下文](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)提供，包括主持视角、当前裁决题和完整规则段落。主持的上下文预算可移除可选历史项，完整 `ruleKnowledge.sections` 随当前问题保留。范围与失败规则见[主持消息组装](../../../packages/llm/src/storyteller/prompts/prompt.ts)。
