# AI 玩家与 AI 说书人

普通房间分别选择主持和玩家席。AI 玩家根据本席可见事实发言和行动。AI 说书人根据主持视角处理引擎裁决。开局步骤见[普通房间的 AI 玩家](../../guides/gameplay/ai-seats.md)和[账号模型配置](../../guides/operations/Runtime.md#ai-模型配置)。

| 职责 | 当前入口 |
| --- | --- |
| 启动资料和账号模型绑定 | [服务端启动](../../../apps/server/src/server.ts) · [资料组合](../../../apps/server/src/application/ai-player/runtime/player-content.ts) · [房间 AI 生命周期](../../../apps/server/src/application/ai-player/runtime/room-ai-runtime.ts) |
| 本席可见事实和状态协调 | [授权事实投影](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts) · [座位协调器](../../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts) |
| 发言机会、送达与正式行动 | [投递](../../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts) · [发言队列](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts) · [操作资格](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts) |
| 模型消息和结构契约 | [两消息组装](../../../packages/llm/src/player/prompts.ts) · [回合解析](../../../packages/llm/src/player/contract.ts) · [玩家模型](../../../packages/llm/src/player/provider.ts) |
| 主持裁决及完整资料 | [房间说书人](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts) · [固定答案](../../../packages/llm/src/storyteller/fixed-answer.ts) · [主持提示](../../../packages/llm/src/storyteller/prompts/) |
| 用量与版本退出 | [房间用量](../../../apps/server/src/application/rooms/room-game-usage.ts) · [发布和排空](../../../apps/server/src/infrastructure/release-gate.ts) |

[提示词来源](AIPromptTextSources.md)说明固定文本和资料位置。[请求字段的生成](AIPromptKeyGeneration.md)说明当前输入的结构、授权来源和容量。[玩家架构](../../design/ai/player-refactor-architecture.md)记录权限、回执和发布边界。[离线评测](../../../packages/llm/test/player-quality/README.md)通过当前正式组装记录两条实际消息、回合输出及用量。

五席工具默认运行脚本局直至终局。显式选择在线采样时，工具按实际经过时间观察一席 AI 的首夜选择、第一天开场发言和提名，记录模型选择的合法分支及部分失败结果。[采样范围与产物](../../../packages/llm/test/player-quality/README.md#在线采样)

[过去的五人真实模型对照](../../records/validation/ai-players/ai-five-seat-deepseek-20261121.md)与[旧版提示词 PDF](../../records/archive/design/ai/old/AIPromptTextSources.pdf)为历史记录。
