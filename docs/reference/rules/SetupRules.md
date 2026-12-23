# 开局校验与角色配置

在准备阶段，剧本说明有哪些角色可以出现。完整开局配置还要给出实际座位、角色和角色声明的附加选择。浏览器在编辑时可以预览配比，正式提交时由服务端按同一套规则检查整张座位表。

| 规则 | 源码入口 | 检查重点 |
| --- | --- | --- |
| 人数和配比 | [setup-composition.ts](../../../packages/core/src/rules/setup-composition.ts) | 先按人数取得标准配比，再考虑角色引起的设置变化。 |
| 角色约束 | [setup-character-rules.ts](../../../packages/core/src/rules/setup-character-rules.ts) | 按在场角色检查同桌、邻座等组合条件。 |
| 待选项 | [准备期契约](SetupRequirements.md) | 验证额外声明的键、候选和实际取值。 |
| 随机生成 | [random-setup.ts](../../../packages/core/src/rules/random-setup.ts) | 为可行组合分配座位和所需选项，再校验完整配置。 |
| 正式开局 | [game-setup.ts](../../../packages/core/src/rules/game-setup.ts) | 检查完整输入，避免无效配置进入分角和能力初始化。 |

新增角色时还需核对[角色能力与行动顺序](CharacterSkills.md)、[注册表](../../../packages/characters/src/registry.ts)和[相克规则](../../../packages/characters/src/interactions/README.md)。[早期设置审计](../../records/archive/reference/rules/SetupRules.md)保留当时 122 个角色的逐项分析和未覆盖范围。
