# AI 玩家运行架构

此路径保留给旧书签和包内引用。普通房间的 AI 席位从[玩家运行架构](../../docs/design/ai/player-refactor-architecture.md)开始查阅，模型包的导入方式见[包说明](README.md)。

| 要回答的问题 | 现行文档 |
| --- | --- |
| 一次发言从哪里获得机会，何时算送达？ | [调度、投递与审计](../../docs/design/ai/player-refactor-architecture.md) |
| 本席能看到哪些事实，模型能返回哪些答案？ | [玩家回合协议](../../docs/design/ai/prompt.md) |
| 记忆和策略何时写入，过期草稿怎样处理？ | [玩家状态与提交](../../docs/design/ai/player-state.md) |
| 怎样维持伪装，区分人设和策略？ | [策略与表达](../../docs/design/ai/strategy-model.md) |
| 某段文字来自清单、角色卡还是房间？ | [提示词与资料来源](../../docs/reference/ai/AIPromptTextSources.md) |
| 怎样复现样本并判断效果？ | [评测与采样](../../docs/reference/ai/evaluation.md) · [本地评测入口](test/player-quality/README.md) |

遇到主持裁决或固定答案问题时，请转到独立的 [AI 说书人设计](../../docs/design/ai/storyteller.md)。
