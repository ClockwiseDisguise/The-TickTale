# The TickTale 文档

第一次运行项目，从[安装、创建账号和启动](guides/operations/Runtime.md#首次启动)开始。已经进入大厅，可以查[创建房间、加入房间与转交说书人](guides/gameplay/room-entry.md)。作为玩家或说书人想了解完整玩法，请看[用户手册](guides/user-guide.md)。

## 按用途查找

| 你要回答的问题 | 文档入口 | 例子 |
| --- | --- | --- |
| 这件事怎么做？ | [操作指南 · guides](guides/README.md) | 配置模型、给普通房间补 AI 席、修改固定文案 |
| 当前架构或设计依据在哪里？ | [需求与设计 · design](design/README.md) | 房间准备页的交互、AI 玩家状态与回合协议、规则引擎的分层 |
| 当前实现在哪里，遵循什么契约？ | [实现参考 · reference](reference/README.md) | 提示词原文的出处、角色行动顺序、对局日志的可见范围 |
| 当时提出、实施或验证了什么？ | [项目记录 · records](records/README.md) | AI 问题清单、逐日开发日志、五人局评测与原始数据 |

本地工作区另有 `learning/`，收录后端课程、练习和讲义 PDF。该目录由本机维护。

## 按主题跨目录查找

| 主题 | 操作或设计 | 实现或记录 |
| --- | --- | --- |
| 新增角色 | [后端、前端与 AI 开发规范](guides/development/character-development.md) | [华灯初上与山雨欲来 47 人分批计划](huadeng-roles-20261220/README.md) · [相克索引](huadeng-roles-20261220/interactions.md) |
| 实验性角色阶段 1–2 | [21 角色推进指引](experimental-roles-phase1-2-20261208/README.md) | [后端实施与验收报告（2026-12-08）](experimental-roles-phase1-2-20261208/04-implementation-report.md) |
| 房间与说书人 | [开房与转交主持](guides/gameplay/room-entry.md) · [准备阶段交互需求](design/ui/requirements/03-房间准备阶段.md) | [服务端通信与主持接入](reference/platform/CommunicationAndStorytellerDevelopment.md) |
| AI 玩家 | [在普通房间添加 AI](guides/gameplay/ai-seats.md) · [玩家运行架构](design/ai/player-refactor-architecture.md) · [历史提示词设计](design/ai/old/AICognitionArchitecture.md) | [何时请求模型、如何投递](reference/ai/README.md) · [提示词文本出处](reference/ai/AIPromptTextSources.md) · [请求字段的生成](reference/ai/AIPromptKeyGeneration.md) · [历史五人局实测](records/validation/ai-players/ai-five-seat-deepseek-20261121.md) |
| 角色与规则 | [规则引擎设计](design/engine/Architecture.md) · [实验性角色开发评估（2026-12-04）](experimental-roles-jinx-20261204/01-experimental-roles.md) · [相克规则与解耦方向（2026-12-04）](experimental-roles-jinx-20261204/02-jinx-rules-and-decoupling.md) | [行动顺序表](reference/rules/CharacterSkills.md) · [开局配比](reference/rules/SetupRules.md) · [准备期角色选择](reference/rules/SetupRequirements.md) · [A 组后端实施（2026-12-06）](experimental-roles-jinx-20261204/03-a-backend-implementation-20261206.md) · [七组相克后端解耦（2026-12-06）](experimental-roles-jinx-20261204/04-jinx-backend-20261206.md) · [白天能力插件声明（2026-12-06）](experimental-roles-jinx-20261204/05-day-ability-decoupling-20261206.md) · [A 组 14 角色相克补核（2026-12-06）](experimental-roles-jinx-20261204/06-a-jinx-coverage-20261206.md) · [哥布林／国王／唱诗男孩后端（2026-12-06）](experimental-roles-jinx-20261204/07-goblin-king-choirboy-backend-20261206.md) · [后端分步提交与验证（2026-12-06）](experimental-roles-jinx-20261204/08-backend-staged-submission-20261206.md) · [Alsaahir／公主／鹰身女妖后端（2026-12-06）](experimental-roles-jinx-20261204/09-alsaahir-princess-harpy-backend-20261206.md) |
| 前端交互 | [按游戏阶段查需求](design/ui/requirements/00-索引.md) · [角色交互设计](design/ui/implemented-role-interactions.md) | [前端实现入口](reference/ui/README.md) · [角色交互验收](records/validation/ui/role-interactions-validation.md) |

新增文档时按它主要回答的问题选择一级目录。同一功能可以有多份用途不同的文档，例如 AI 提示词的设计目标、当前源码出处和真实调用样本分别归入设计、参考和记录，通过链接互查。

- [魔典授权与认知展示插件化（2026-12-07）](experimental-roles-jinx-20261204/10-grimoire-decoupling-20261207.md)

- [邪恶互认系统能力（2026-12-07）](experimental-roles-jinx-20261204/11-system-recognition-20261207.md)
