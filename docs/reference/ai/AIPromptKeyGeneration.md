# AI 请求字段的生成

## 玩家

| 消息 / 字段 | 生成方式 |
| --- | --- |
| `system` | 依次合并通用提示、公开剧本角色表与代码声明的输出 JSON 契约骨架。同一剧本的各席共用相同 system 字节。 |
| `user.self` | 按本席权限读取自身认知角色与阵营、公开桌况、当前阶段和可见操作资格。 |
| `user.information` | 正式送达本席的读数、身份、私密信息和获准查看的魔典，连续同日期、阶段的记录共用 `{ day, phase, entries }` 组头。 |
| `user.actions` | 本席真实提交的选择、能力与投票记录，采用相同分组。 |
| `user.output` | 当前任务族的输出说明，排在 `standardSetup` 之后、公共日志之前。 |
| `user.actionCommonRules` | 行动通则，仅行动任务提供，排在 `output` 之后、公共日志之前。 |
| `user.taskGuide` | 聊天使用共享发言指引，位于公共日志之前。行动使用子类型指引，位于公共日志之后。 |
| `user.roleAction` | 行动任务按本席认知角色提供的专属卡；获赠选择省略。 |
| `user.publicLog` | 全桌公开事件、死亡与公聊，排在任务族共享的输出说明和指引之后，组成同任务族各席共享的 user 前缀。 |
| `user.alignmentGuide` | 本席认知阵营的指引，位于公开日志之后。随后发送人设、发言策略卡或角色专属行动指引。 |
| `user.privateLog` | 本席可见的私聊与邪恶频道聊天。两类日志均按正式送达顺序分组，保留原话、座位或身份称呼，移除记录和账号追踪 ID。迟到记录维持送达位置。 |
| `user.memory`、`strategy`、`persona` | 本席的唯一当前状态。怀疑沿用五档；读数可信度、角色把握和关系强度均为极低、较低、中等、较高、极高标签。 |
| `user.task` | 当前发言频道与触发条件，或正式操作及其候选范围。正式问题原文为 `prompt`。 |
| `user.contract` | 根据本轮资格和已有伪装生成 `allowMemory`、`priorBluffRole` 与 `answer.oneOf`，配合 system 中的静态契约骨架使用。 |

[权限投影](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)基于正式快照和送达历史。每席的 [协调器](../../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)维护状态版本并处理排队、提交和回执。固定与动态消息在 [prompts.ts](../../../packages/llm/src/player/prompts.ts)组装。频道、输入暂停、冷却、截止和额度均使用结构化元数据或时钟。

当前玩家协议是 `player-turn-v5`。发言答案为 `{ say: readonly string[]; mentions?: readonly number[] }` 或 `{ silent: true }`，操作答案按任务区分。`say` 为 1 至人设 `maxBubbles` 条单行文本，最多 2 条，公聊 `mentions` 至多包含两个合法在场座号。每次物理请求保留两条消息，行动格式重试的说明追加为 `user` 最后的顶层 `repair`。设置 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 时，超出完整两条消息 UTF-16 长度的请求在发送前以容量错误结束。默认发送完整输入，输出预算为 4096 tokens。

## 说书人

说书人有独立的 `{ answer }` 回合契约。[固定答案](../../../packages/llm/src/storyteller/fixed-answer.ts)适用时直接交回引擎。需要模型的题目由[主持投影](../../../packages/llm/src/storyteller/prompts/projection.ts)和[房间主持上下文](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)提供，包括主持视角、当前裁决题和完整规则段落。主持的上下文预算可移除可选历史项，完整 `ruleKnowledge.sections` 随当前问题保留。范围与失败规则见[主持消息组装](../../../packages/llm/src/storyteller/prompts/prompt.ts)。
