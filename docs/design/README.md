# 系统设计

[系统设计文档](../submission/02-系统设计文档.md)通过一次占卜串起规则、权限和交互。以下专题面向开发者，按调用关系解释设计决定，并链接到各自的实现入口。

| 专题 | 阅读顺序 |
| --- | --- |
| 应用和规则 | [工作区与依赖方向](platform/ProjectStructure.md) → [对局引擎](engine/Architecture.md) → [可信插件](../reference/platform/TrustedPluginArchitecture.md) → [事件日志](../reference/platform/Logging.md) |
| AI 玩家 | [运行架构](ai/player-refactor-architecture.md) → [回合协议](ai/prompt.md) → [状态更新](ai/player-state.md) → [策略与表达](ai/strategy-model.md) |
| 对局交互 | [工作台与视角](ui/workbench.md) → [行动卡](ui/action-cards.md) → [角色验收](ui/role-interaction-standard.md) |

字段、调用位置与调试入口见[实现参考](../reference/README.md)。已结束的设计讨论和分批实施结果归入[项目记录](../records/README.md)。
