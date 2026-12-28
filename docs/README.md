# The TickTale 文档

[项目首页](../README.md) / [文档导航](README.md) · [更新日志](../CHANGELOG.md) · [协作指南](../CONTRIBUTING.md)

第一次开局，先选下面的一种玩法。排查对局时，先确认当时是谁在操作、谁收到了消息，再对照对应的规则和接口。前四节收录现行文档，最后一节保留历史测量及评审材料。

## 我要开始玩

| 场景 | 从这里开始 |
| --- | --- |
| 和朋友远程开局，或让 AI 补齐空位 | [联机用户指南](guides/user-guide.md)讲解游客、邀请、AI 席位、发牌、夜间行动、提名和投票。 |
| 自己试一条规则 | 在[单人模拟](guides/gameplay/simulator.md)里切换说书人与玩家视角，对照同一次行动的结果。 |
| 围桌主持，大家共用一台设备 | 按[线下说书指南](guides/gameplay/live-storytelling.md)排座、代录，遮屏后向指定玩家展示信息，离场前处理存档。 |

## 我要开发角色

| 开发步骤 | 查阅内容 |
| --- | --- |
| 界定角色的职责 | 从[角色开发流程](guides/development/character-development.md)列出交付项，按[可信插件契约](reference/platform/TrustedPluginArchitecture.md)划分角色策略、宿主能力与授权边界。 |
| 确定何时能上场、何时行动 | 查[剧本与角色池](reference/rules/scripts.md)、[开局配比和设置要求](reference/rules/SetupRules.md)、[角色技能与夜序表](reference/rules/CharacterSkills.md)。 |
| 处理其他能力的影响 | 查[相克与能力交互](reference/rules/interactions.md)中的注册方式、触发条件和特例。 |
| 让玩家和说书人完成操作 | 按[行动卡设计](design/ui/action-cards.md)处理选择、确认与回看，按[日志文案规范](guides/development/journal-copy.md)写出各视角能看到的结果。 |
| 验收 | 先读[角色双端交互与实局验收标准](design/ui/role-interaction-standard.md)，再到[182 角色交互矩阵](reference/ui/role-matrix.md)查特例、已验证场景和缺口。 |

## 我要维护系统

### 引擎、房间与账号

| 问题 | 入口 |
| --- | --- |
| 一条命令经过哪些应用和包？ | [工程架构与源码导航](reference/platform/GameArchitecture.md) · [HTTP、WebSocket 与主持适配](reference/platform/CommunicationAndStorytellerDevelopment.md) |
| 谁推进昼夜，死亡、复活和换角怎样结算？ | [引擎架构与能力生命周期](design/engine/Architecture.md) |
| 谁能看到某次行动，重连后怎样补读？ | [Journal 事件、因果链与可见性](reference/platform/Logging.md) |
| 谁能注册，哪些对局计入战绩？ | [注册准入插件接口](reference/platform/RegistrationAdmission.md) · [对局档案、战绩与存档](reference/platform/archives.md) |

### 工作台与大厅

- [双面板工作台](design/ui/workbench.md)解释联机、模拟和线下说书怎样共用界面。查路由、适配器和组件时读[前端实现参考](reference/ui/frontend.md)。
- [时钟大厅](reference/ui/clock-lobby.md)说明轮播与布局同步。[好友与邀请](reference/ui/friends.md)覆盖申请、备注和状态刷新。
- [角色百科](reference/ui/wiki.md)说明资料来源、搜索、详情阅读与按需加载。

### AI 玩家与说书人

| 要追查的行为 | 入口 |
| --- | --- |
| 谁获得发言机会，草稿最终有没有送达？ | [玩家运行架构与审计](design/ai/player-refactor-architecture.md) · [席位状态、记忆与提交](design/ai/player-state.md) |
| 模型看到什么，如何选择伪装和措辞？ | [玩家回合协议](design/ai/prompt.md) · [策略与表达](design/ai/strategy-model.md) |
| 裁决依据从哪里来，失败后怎样恢复？ | [AI 说书人](design/ai/storyteller.md) |
| 需要改哪份提示文案，怎样判断效果？ | [提示词与资料来源](reference/ai/AIPromptTextSources.md) · [离线评测、真实采样与指标](reference/ai/evaluation.md) |

## 我要部署和排障

- **服务启动失败或需要回退版本**　[运行与部署手册](guides/operations/Runtime.md)涵盖环境变量、账号命令、存储、发布和恢复。
- **注册入口缺失或验证失败**　[注册准入操作指南](guides/operations/RegistrationAdmission.md)说明启动白名单、后台启停和配置迁移。
- **能进房间却听不到声音**　[公共语音与一对一语音私聊](guides/operations/PublicVoice.md)说明媒体服务、网络和通话权限。

## 我要查看历史证据

先读[《项目演进与重大决策备忘录》](records/README.md)，按日期找到设计取舍、回退原因和旧稿所在的固定提交。下表的数字沿用采集时的版本。

| 复核对象 | 原始证据 |
| --- | --- |
| 12 月 22 日的验证 | [最终回归与跳过项](records/validation/release/quality-20261222.md) · [性能、资源与复测条件](records/validation/release/runtime-20261222.md) |
| AI 请求与发言 | [固定前缀配对实验](records/experiments/two-fixed-front-validation.md) · [配对数据 JSON](records/experiments/two-fixed-front-validation.json) · [发言节奏实验](records/experiments/speech-pacing-261203.md) |
| 早期 Wiki 与模型资料 | [资料接入复核](records/validation/role-knowledge/AIWikiKnowledgeImplementationReview.md) · [建议章节来源 JSON](records/validation/role-knowledge/wiki-guides-20261118.json) · [Wiki 对照 JSON](records/validation/role-knowledge/ai-wiki-knowledge-20261119.json) · [语义复核 JSON](records/validation/role-knowledge/ai-semantic-cards-20261121.json) |
| 实验角色的相克来源 | [A 组 14 角色](records/archive/experimental-roles-jinx-20261204/06-a-jinx-coverage-20261206.md) · [哥布林、国王、唱诗男孩](records/archive/experimental-roles-jinx-20261204/07-goblin-king-choirboy-backend-20261206.md) · [Alsaahir、公主、鹰身女妖](records/archive/experimental-roles-jinx-20261204/09-alsaahir-princess-harpy-backend-20261206.md) · [寡妇、罂粟种植者、魔术师](records/archive/experimental-roles-jinx-20261204/12-widow-poppy-magician-backend-20261207.md) |
| 相克在房间内的实际效果 | [原 122 条相克的分视角复验](records/archive/jinx-interactions-20261214-192049/real-room-20261218.md) |
| 华灯两季 | [J01–J75 来源与待接入条件](records/archive/huadeng-roles-20261220/interactions.md) · [第 1–5 批](records/archive/huadeng-roles-20261220/implementation-b01-b05.md) · [第 6–10 批](records/archive/huadeng-roles-20261220/implementation-b06-b10.md) · [第 11–13 批](records/archive/huadeng-roles-20261220/implementation-b11-b13.md) |

[2026 年 12 月 22 日评审冻结快照](submission/README.md)收录需求、设计、图文手册、测试与性能报告及对应 PDF。复现评审演示时使用这套材料，今天开局或部署请按上面的现行指南操作。
