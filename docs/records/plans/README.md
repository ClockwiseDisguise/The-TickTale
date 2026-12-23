# 历史方案

这里保留各阶段的设计、实施清单和当时的待办。正文里的完成状态、路径和测试数量对应原文标注的版本。追查已经退役的代码时，可在仓库根目录运行 `git show <提交>:<当时的仓库路径>`。

| 阶段 | 当时的材料 | 后续去向 |
| --- | --- | --- |
| 11 月 10 日，管理与社交页面 | [前后端接入进度](FrontendTodoList.md) | [前端入口](../../reference/ui/README.md) · [当前房间权限](../../guides/operations/Runtime.md#房主与说书人) |
| 11 月 13 日，角色交互与日志 | [角色交互实施计划](2026-11-13-role-interactions.md) · [统一日志整合计划](2026-11-13-role-log-integration.md) | [角色交互验收](../validation/ui/role-interactions-validation.md) · [日志契约](../../reference/platform/Logging.md) |
| 11 月 16 日，AI 说书人 | [主持架构与后续计划](AIStorytellerPlan.md) · [裁决送达实施方案](StorytellerDeliveryImplementationPlan.md) | [当前主持权限](../../guides/operations/Runtime.md#房主与说书人) · [真实模型裁决初评](../validation/ai-storyteller/StorytellerDeepSeekFlashReview.md) |
| 11 月 17–18 日，独立单人局 | [单人局 AI 改进方案](SoloGameAIImprovementPlan.md) | [任务 1–7 验收](../validation/ai-players/SoloGameAIImplementationReview.md) · [普通房间 AI 席位](../../guides/gameplay/ai-seats.md) |
| 11 月 19 日，座位认知与 Wiki | [认知与策略性披露设计](AI-Gameplay-Architecture.md) · [Wiki 资料接入设计](AIWikiKnowledgeDesign.md) | [资料接入验收](../validation/role-knowledge/AIWikiKnowledgeImplementationReview.md) · [当前角色资料包](https://github.com/ClockwiseDisguise/The-TickTale/blob/8d6cec81ea9353a7e6aa8732f1d41a5ac54a7369/packages/characters/src/knowledge/README.md) |
| 11 月 20–21 日，普通房间 AI 重构 | [最初的分阶段实施计划](AISystemImplementationPlan.md) | [重构执行手册](AISystemRefactorRunbook.md) · [普通房间集成验收](../validation/ai-players/ai-refactor-integration-20261121.md) |
| 12 月 4 日，自定义剧本库 | [账号级保存与分享计划](2026-12-04-custom-scripts.md) | 规划中，实现后补验收记录 |
| 12 月 10 日，注册准入插件 | [注册准入插件与完整学号验证计划](2026-12-10-registration-verification-plugins.md) | 规划中，实现后补验收记录 |

按日期追溯引擎、账号、房间和界面的日常变更，见[逐日开发记录](../development/README.md)。
