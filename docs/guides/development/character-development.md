# 角色开发规范与流程

适用于新增、改版或复查一个角色。先找行为最接近的现有插件，列出这次改变的触发、权限与后果，再沿一条真实行动走到收件、回看和终局。可复用的环节只需注明依据。同一批角色可以共用资料版本、通用机制和房间证据。

[引擎时序](../../design/engine/Architecture.md) · [插件契约](../../reference/platform/TrustedPluginArchitecture.md) · [开局规则](../../reference/rules/SetupRules.md) · [固定夜序](../../reference/rules/CharacterSkills.md#行动顺序) · [剧本与工坊](../../reference/rules/scripts.md) · [相克与特例](../../reference/rules/interactions.md)

## 1. 按最难的实际分支判断工作量

| 路径 | 判断标准 | 交付边界 |
| --- | --- | --- |
| 直接复用 | 已有触发、题型、生命周期、权限、投影和日志能表达规则 | 实现插件、接资料。对照一条正常路径与一条最容易错的分支。已有证据覆盖的共用控件可以直接引用 |
| 局部扩展 | 缺少一种选法、一种信息载荷、一个窗口或一条已有机制能处理的相克 | 给实际缺口补最小通用能力，查到全部实际消费者。保留一个能看出扩展是否生效的场景 |
| 机制设计 | 跨角色改写目标、跨阶段保留或继承、真实和公开状态分离、保密权限变化、改变胜负或中断时序 | 先写一组正反场景和各视角预期，再让通用机制与首个使用者一起落地。用另一名受影响角色核对兼容性 |

例如，常规“每夜选一人并收到一个既有信息类型”可直接复用。额外需要允许空选时先查现有 `optional` 能否表达。需要多人同时密封作答、主持也参加对抗时，先验证现有群体选择能否保证主持先锁定自己的回答。如果复用已满足要求，就不增加新题型。只有单个角色用到的私有逻辑优先留在该插件内。

**按依赖拆分。** 先冻结来源和 ID，再完成确实缺少的通用能力、角色本身、双方都能执行的相克，最后同批刷新资料摘要。某个高风险角色需要单独设计时，其余已具备条件的角色可以独立交付。

## 2. 固定依据，写出可复现的角色条目

把角色页、合集、夜序与相克双方页面的固定修订并列记录。核对技能正文、运作、规则细节和范例。遇到两版冲突，保留各自依据、项目采用的语义和能区分两者的局面。没有可复现结论的分支单列风险。

```markdown
## 角色中文名 / engineId

- 资料版本及固定来源
- 类型、引擎 ID、图鉴 ID、别名
- 开局设置与夜间行动顺序
- 触发条件与合法候选
- 真实角色、认知身份和能力来源
- 醉毒、死亡、换角、授予后的变化
- 玩家操作
- 说书人裁决
- 线下代录
- 回执、日志和可见范围
- 相克及其他角色影响
- AI 玩家任务和 AI 说书人处理
- 既有测试及实测分支
- 尚未覆盖的明确风险
```

填写时把“能选择”具体化。写出选择者、题目打开时点、最少和最多人数、顺序、能否重复、能否选自己或死者、能否弃选、截止后的处理、锁定时取值还是结算时重读。区分全局首夜和本能力首次行动、玩家原选与实际生效、宣布死亡与真实死亡、提名与处决、处决成立与因处决死亡。

### 示例场景

以占卜师为例，按[实际插件](../../../packages/characters/src/townsfolk/fortune-teller.ts)记录一个能够观察差异的局面。

| 条件 | 可观察的预期 |
| --- | --- |
| 在没有其他信息干扰时，4 号为占卜师干扰项，6 号登记为镇民，两人均非恶魔 | 真实占卜师选 4、6，正常参考结果为“有”。另一角色查 4 号不会自动视其为恶魔 |
| 改为两个均未命中干扰项、均未登记为恶魔的目标 | 正常参考结果为“没有”。醉毒时另看允许告知的范围，强制错误另判 |
| 酒鬼认作占卜师 | 可以出现选择与回执，不给模拟实例凭空增加真实干扰项。本人界面不得借候选、按钮或来源名称揭示酒鬼 |
| 主持看到重定向后的目标 | 真实结算看实效目标，本人收到的选人回指仍用原选。旁观者不应从该私信知道查验结果 |

这一组是设计预期。实际交付应另记运行方式、触发证据和观察结果。

## 3. 先接通目录、资料、资产与剧本

当前基线是 **182 个注册角色**，按类型为 92 镇民、29 外来者、34 爪牙、27 恶魔。基础三本合计 72 个，`tb` 22、`bmr` 25、`snv` 25。另有 63 个实验角色和华灯两季 25＋22 个角色。资料分组与具体剧本名单分别维护，不能从一个剧本选择器推导已实现总数。

| 入口 | 操作与判断 |
| --- | --- |
| [图鉴索引](../../../packages/content/knowledge/roles-index.json) | 核对 `id`、`name`、`category`、`text`、`edition`、可选 `englishName` 与 `source`。分组为 `base`、`experimental`、`huadeng-1`、`huadeng-2`。保存可追溯的 URL、`revisionId` 与章节映射 |
| [图鉴正文](../../../packages/content/knowledge/roles/)与[加载器](../../../packages/content/src/knowledge/loaders.ts) | 文件按图鉴 ID 大小写命名。对照[正文类型](../../../packages/content/src/knowledge/types.ts)维护 `source`、`flavor`、`sections`。可用章节为 `overview`、`examples`、`rules`、`play`、`bluff`、`counter`。缺失章节按来源保留空缺，避免把推测写成官网内容 |
| [统一映射](../../../packages/content/src/role-catalogue.ts) | 图鉴 ID 通常转小写得到引擎 ID。例外为 `Scarletwoman → scarlet-woman`、`Nodashii → no-dashii`、`Lilmonsta → lil-monsta`。英文别名和认可的本地中文异名在目录核对，防止导入时生成第二个角色 |
| [头像](../../../public/char-avatar/) | 核对可分发的 `<图鉴ID>.webp` 文件及大小写。检查图鉴、搜索、选角、剧本预览和行动卡实际加载。不要用源文件名猜引擎 ID |
| [合集](../../../packages/content/src/edition-roles.ts)与[内置剧本](../../../packages/content/src/built-in-scripts.ts) | 按需求维护收录、排列、剧本分类与人数。角色注册后仍应验证自建剧本添加、导入导出和开局。仅添加可用角色不要求发布一套新内置剧本 |
| [共享资料清单](../../../packages/content/manifest.json) | 当前 `content-2026-12-26.1`、`roles-2026-12-21.2`、`wiki-2026-12-24.1`、`jinx-2026-12-21.3` 分属不同资料。先定修订和版本，再在整批输入完成后统一刷新摘要 |

可用狸猫验证别名链。剧本导入 `dragon_li`，图鉴解析到 `Limao`，引擎使用 `limao`。确认检索、头像、选择器、相克和再次导出仍指向同一个角色。参考[图鉴维护](../../reference/ui/wiki.md)与[工坊导入](../../../apps/web/src/features/scripts/scriptJson.ts)。

## 4. 声明插件，核对制袋与夜序

1. 在 [characters 源码](../../../packages/characters/src/)按 `townsfolk`、`outsiders`、`minions`、`demons` 找相近实现。用 `defineCharacter(id, name, definition)` 声明，中文名独立于插件字段。核对[单角校验](../../../packages/characters/src/define-character.ts)、[全表聚合](../../../packages/characters/src/registry.ts)及[导出](../../../packages/characters/src/index.ts)。仅新增文件或资料不会自动注册。
2. 先判断是否改变制袋。配比、依赖、额外角色、虚拟角色、暂缓爪牙指派、本人伪装、额外阵营与座位选择分别表达。按需复用[设置常量](../../../packages/characters/src/setup-modifiers.ts)。`requirements` 的 `kind` 可为 `role` 或 `seat`，座位答案用十进制字符串，`applies` 控制适用性，`optional` 允许缺省。`outsiderAdjustment` 在附加选择之外单独校验。
3. 同时走手动和随机开局。真人在本地改预设，提交时一次送完整配置。AI 主持由服务端生成，不能接受客户端提交隐藏分配。检查缺少必选项、非法重复、互斥搭配与调整后的可行人数。公开 `setup`、私有 `configuration` 及 `readiness` 的用途见[开局契约](../../reference/rules/SetupRules.md)。
4. 分开 `onDealIdentity`、`onPreSetup`、`onSetup`、`onFirstNight` 与 `onNight`。发牌只处理应当知道的身份。普通初始化放在 `beforeFirstNight` 或按声明留到 `firstNight`。局中换角另走获能初始化。卡扎力预设置、系统互认和延迟补排都不能硬塞入固定夜序。
5. 固定首夜与后续夜分别填 `firstNightOrder`、`order`，核对同列槽位冲突和前后依赖。`onNightSchedule` 从只读视图返回计划，行动时复核 `ability.instanceId`。需要保留迟发结算时区分整项取消与仅压住唤醒。实际醒来次数另按事件核验。

### 行动顺序表是自动检查的输入

[character-doc.test.ts](../../../packages/characters/test/character-doc.test.ts)在[角色技能](../../reference/rules/CharacterSkills.md)中寻找首个以“行动顺序”为第一单元格的表头，跳过分隔行，连续读取以竖线开头的数据行。中途空行会截断后续全部记录。

- 保持四列顺序，即行号、行动值、首夜角色、其他夜晚角色。行动值须为非负安全整数。无固定值的一列留空。
- 用插件中文名，补充说明放全角圆括号内。每个名字在每个时段至多出现一次。不能用合并单元格、额外竖线或 Markdown 链接替换角色名。
- 测试将两列映射分别与 `officialCharacters` 的固定值比较，还核对 `canonicalRoleIds`、类型和可接受的中文名。动态插入、系统任务、失能和复活资格另查调度测试。

## 5. 实现规则，并给每个副作用找到归属

角色语义归 `characters`，共用规则原语归 `core`。房间处理身份、控制权、等待、时钟和恢复。协议和 Web 按授权结果表现。先在[插件上下文](../../../packages/core/src/plugin/plugin-context.ts)找已有能力，减少多层重复维护角色名单。

| 问题 | 首选入口与反例 |
| --- | --- |
| 何时发生，谁在行动 | `ctx.action.run` 组织一次发动。`choose`、`chooseFor`、`storyteller.decide` 分别给本人、指定行动者、主持。按实际需求定义可选、数量、次序和重试规则。不能让主持裁决误记为玩家原选 |
| 哪些事实成立 | 真角色从 `self`、`players` 读取。可能“登记为”时走 `registration`。一次多目标查验用 `prepare`、`commit` 保持选项一致。历史查询走 [pluginHistory](../../../packages/core/src/engine/plugin-history.ts)，避免把当前角色倒填到过去的提名与死亡 |
| 哪种信息可告知 | 客观信息参考[信息计划](../../../packages/characters/src/ability/information-plan.ts)，主观信息参考[主观裁量](../../../packages/characters/src/ability/subjective-information.ts)。先算合法登记和答案域，再分正常、醉毒、模拟、强制错误和信息替代。保留参考与实际告知，便于数学家判断是否真的失常 |
| 何时消耗或恢复 | `await ctx.update(draft => …)` 的编辑函数同步执行。按本体或授予实例更新 `usesRemaining` 和效果 ID。首次受理即消耗与成功后消耗要写明。暂停、恢复、结束、净化选择不同操作，移除一个来源时保留其他来源 |
| 何时产生生死后果 | `ctx.kill` 返回真实死亡、保护与连锁，`ctx.revive` 独立恢复。死亡限制先于保护。穿透、替死、隐匿死亡与普通致死分别核对。条件是“因处决死亡”时，同时验证处决成立、确实致死与来源 |
| 谁继续拥有能力 | `changeRole`、`changeRoles`、`changeAlignment`、`grantAbility`、`retainAbility`、`simulate` 有各自身份语义。选择授予的干扰策略、跨死亡条件、公开来源和独立路径。`onAbilityLost` 收好特有字段，常规换角只统一清理本体次数。不能让旧计划或旧次数污染重获的同名能力 |
| 何时停止 | 选择 `winClaim`、`winCondition`、`winTransform` 或 `onFinalVerdict`，区分独立胜因、约束、变换与个人判词。按技能在多段后果间检查终局，停止无意义的后续行动。强制结束不能验证自然胜因 |

**需要反例的典型情形。** 利维坦只在能力健康有效时建立对应的善良处决记录。处决未致死仍可能计入。醉毒期间处决历史保留，恢复后不追补胜利计数。把“发生过处决”直接等同于“能力记了一次”会得到错误结论。

## 6. 对照跨角色机制，再接相克

### 先确认已有机制能否复用

| 场景 | 从哪条实现开始 | 至少能区分的两条路径 |
| --- | --- | --- |
| 白天主动能力、公开假称与私访 | [白天声明](../../../packages/core/src/day/ability-types.ts)、[日间知识](../../../packages/characters/src/ability/day-knowledge.ts) | `declarations`、`visits` 描述窗口，`project` 从本人认知推导入口，`actual` 检查真实资格。合法假称仍能完成公开动作，只有合格能力产生实效。不要由按钮缺失反推出隐藏真相 |
| 公开发言、提名时触发与疯狂 | [声明循环](../../../packages/core/src/engine/loop/declarations.ts)、[主持指令](../../../packages/core/src/engine/loop/storyteller.ts) | 核对指定说话人、频道、时点、证据和重复提交。区分旁人转述与本人发言、错过窗口与能力真实失效，不能靠关键词自动判罚 |
| 魔典 | [角色查看入口](../../../packages/characters/src/ability/view-grimoire.ts)、[能力声明](../../../packages/core/src/plugin/grimoire.ts) | 请求时与实际展示时都核对资格和投影，分别检查观察席、主持、其他席。受干扰时检查可编辑范围，撤销、关闭及重连后不能保留越权副本 |
| 邪恶互认、伪装与信息重发 | [系统互认](../../../packages/characters/src/system/evil-information.ts)、[互认投影](../../../packages/core/src/system/recognition.ts) | 真实收件人与展示名单分离。覆盖 6 与 7 名非旅行者的边界、罂粟种植者压住互认但并非一概取消伪装、魔术师混入展示却不额外收信 |
| 群体选择 | [群体决策](../../../packages/core/src/action/group-choice.ts)、[房间授权](../../../packages/room/src/session/decisions.ts) | 并行或顺序、公开或密封、草稿共享、允许改选分别决定。核对普通线上截止、线下代录后冻结，以及主持也是对手时的先后可见性 |
| 获授、死后行动与虚拟角色 | [授予实现](../../../packages/core/src/engine/context/grants.ts)、[死后持续策略](../../../packages/characters/src/ability/granted-lifecycle.ts) | 持有者与授予者分别死亡、失能、复活。0 号可承载能力，不计入玩家。角色拥有某能力与登记为该角色分开查 |
| 多次攻击、重定向与延迟 | [依次攻击](../../../packages/characters/src/ability/ordered-attacks.ts)、[选择重定向](../../../packages/core/src/engine/choice-redirect.ts) | 记录原选、实际目标、攻击与死亡四类事实。首个目标受保护也可能留下攻击记录，首击导致终局时停止后续步骤 |

### 正式相克的接入顺序

1. 检查双方角色和必要的规则事件都已具备，核对固定修订。如果只是两条普通能力自然组合，保留对应机制测试。正式相克应有可追溯的独立条款。
2. 在[公开台账](../../../packages/content/interaction-rules/official.json)登记唯一 `id`、双方引擎 ID、`revision`、`source`、`publicText` 和 `support`。双方资料都提到同一条时只注册一次。禁止把本局命中、身份或秘密写入公开说明。
3. 通过[执行注册入口](../../../packages/characters/src/interactions/index.ts)接入实际策略，注明在哪个阶段判断。按剧本展示，按当时的真实条件执行。有些实现位于设置校验或角色插件内，策略上的 `hooks` 可以为空。沿触发点验证，不能凭台账出现就宣称结算完成。
4. 对互斥条款同时检查开局、换角、获得能力。对登记、目标替换、魔典、信息和胜负改写，分别观察无相克、条件命中、来源失效和恢复。区分 `actual`、`simulated` 与附加能力，确保一个原因不会执行两次。
5. 核对版本、摘要、剧本提示、日志证据和旧局修订。当前 196 条均为 `automatic`，包括较早 122 条和华灯 74 条。`assisted`、`unsupported` 仍是契约值。华灯 [J17](../../records/archive/huadeng-roles-20261220/interactions.md#j17)缺少无神论者和“处决说书人”独立胜因，不能用普通阵营输赢伪造命中。

## 7. 从决策走到玩家、主持和线下代录

先追一条真实数据路径。由[房间会话](../../../packages/room/src/game-session.ts)绑定控制者和题目，经[游戏协议](../../../packages/protocol/src/dto/game.ts)、[服务端视图](../../../apps/server/src/application/rooms/view-mapper.ts)、[快照适配](../../../apps/web/src/features/game/adapter/projectSnapshot.ts)到[行动卡适配](../../../apps/web/src/features/game/adapter/projectActionCards.ts)。已有传输形状足够时复用。新增载荷时检查协议 v19 的实际消费者、解析、重连及版本兼容，不能只改前端类型。

1. **提出问题。** 保留角色、触发、行动归属、合法候选和选择数量。复用 [ActionDeck](../../../apps/web/src/features/game/actions/ActionDeck.tsx) 与 [ActionCardShell](../../../apps/web/src/features/game/actions/ActionCardShell.tsx)。一次发动一个主要入口。相互独立且同一人填写的输入可合卡，有先后依赖则分步，不同作答人和独立连锁要分清。
2. **受理答案。** 服务端复核局 ID、当前问题、操作者、席位、目标、数量、顺序、时限、额度与裁量范围。匹配答案要能解除正在等待的命令。过期答案不能推进，重试不得重复扣次、送信或结算。断线后核对已受理状态、待答题和实际轮次。
3. **显示后果。** 本人看原选与实际收到的消息。主持看裁量依据、实效目标、送达和真实后果。仅解释真正改变本次结果的因素。无选择的例行确认可保留回看，多种合法结果仍要给出裁量入口。跳过、耗尽、失效后不能遗留错误待办。
4. **代录。** 线下说书沿同一决策录入，保留实际行动者、操作者和收件人。递给玩家的画面只加载本席获准内容。密封、倒计时与临时魔典要核对交接前后状态。新增控件在窄屏走选择、预览、提交、返回和关闭。
5. **检查日志。** 从 [Journal](../../../packages/core/src/journal/index.ts)、[角色引用](../../../packages/characters/src/reference.ts)、[事件文案](../../../packages/characters/src/journal-text.ts)到 Web 行动卡和回看，按公开、指定席位、真相分别核对。保留事发时角色、座号、昵称、原选、实效、实际收件人与因果。相同证据去重，独立保护、延迟、复活、再死与不同胜因分别保留。

界面细节按[行动卡设计](../../design/ui/action-cards.md)、[角色交互验收](../../design/ui/role-interaction-standard.md)、[角色矩阵](../../reference/ui/role-matrix.md)和[线下说书](../gameplay/live-storytelling.md)核对。消息新增或措辞变化再查[日志契约](../../reference/platform/Logging.md)与[日志文案维护](journal-copy.md)。

## 8. 分别检查 AI 玩家、AI 说书人与正文

### AI 玩家

从[本席事实](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)核对本人认知身份、公开事件、实收消息和私信。检查[行动计划](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts)中的 `planPlayerActions` 能否生成任务，`actionCommand` 能否提交，以及失败时 `defaultAnswer` 是否仍在合法范围。只有被动收信时观察下次决策或发言输入。

新题型沿[任务上下文](../../../packages/llm/src/player/context.ts)、[提示组装](../../../packages/llm/src/player/prompts.ts)和[输出契约](../../../packages/llm/src/player/contract.ts)核对。特别检查数字、组合题、可空、有序目标、他人授权、死后窗口和群体草稿。通过正式命令提交，看到受理后才计作行动。默认答案、发言、记忆和任务候选都不得带出隐藏真相。

### AI 说书人

[主持上下文](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)根据题目角色和登记查询的能力角色加载规则与导演卡。符合[固定答案条件](../../../packages/llm/src/storyteller/fixed-answer.ts)的题检查是否按既有路径完成。多解题只给合法范围及必要裁量依据，由服务端验证。核对错误修正、超时、切换主持和恢复，防止重复送达或重复结算。无法表达的自由裁量注明真人辅助边界。详见[AI 说书人](../../design/ai/storyteller.md)。

### 三类文案分别核查

| 资料 | 何时需要 | 首要检查 |
| --- | --- | --- |
| [角色策略](../../../packages/content/role-strategies/) | 包括被动角色在内的本席打法、误判和伪装 | 按认知角色和当前伪装取用。当前清单 183 项含 `unknown`，47 项角色策略正文为空 |
| [行动策略](../../../packages/content/role-actions/) | 有需要策略指导的主动选择 | 按实际任务检查目标、时机、昼夜联动。当前 102 项中 27 项正文为空。由他人授权时避免套用无关本席打法 |
| [主持导演卡](../../../packages/content/storyteller-roles/) | 角色特有的自由裁量 | 有可用正文再登记。当前 41 项。固定答案通常无需专卡 |

[资料加载器](../../../packages/content/src/card-assets.ts)按空策略生成 `pendingAiCopy`，忽略 `unknown`。要独立检查行动文件，不能用该字段推断行动文案齐全。缺失策略允许保持空白，保留作者已有正文，不自行生成角色打法。区分技术可接题与内容已经撰写。资料归属见[AI 提示与文本来源](../../reference/ai/AIPromptTextSources.md)。

## 9. 选择验证，记录实际覆盖

从仓库根目录按影响范围使用已有脚本。更新资料、版本与索引后，整批执行一次下面的资料刷新和检查。`release:refresh` 会写入知识和共享清单，使用仓库已审核的输入，不会替维护者选定资料修订。单纯核对文档无需刷新资料。

```sh
pnpm --filter @ticktale/content release:refresh
pnpm --filter @ticktale/content wiki:verify
pnpm --filter @ticktale/server content:check
```

按变化选择相应命令，文件参数相对于对应包。无需每次全部执行。

```sh
pnpm --filter @ticktale/characters test test/character-doc.test.ts test/character-contract.test.ts
pnpm --filter @ticktale/content test test/knowledge.test.ts
pnpm --filter @ticktale/characters test test/interaction-support.test.ts test/jinx-settlement.test.ts
pnpm --filter @ticktale/room test test/role-receipt.test.ts test/system-recognition.test.ts
pnpm --filter @ticktale/web test test/game/jinx-room-timeline.test.tsx
pnpm --filter @ticktale/server test test/ai-player/room-ai-actions.test.ts test/ai-player/room-ai-context.test.ts test/storyteller/room-llm-storyteller.test.ts
```

| 风险 | 可复用证据 | 判断依据 |
| --- | --- | --- |
| 登记、信息、授予、投票或终局 | [登记回归](../../../packages/characters/test/registration-information-regression.test.ts)、[附加能力](../../../packages/characters/test/phase1c-granted-roles.test.ts)、[多角色整合](../../../packages/characters/test/phase3-final-integration.test.ts) | 用能改变结果的正反局面，查状态、真实后果与玩家所见。历史失败先辨认旧预期、环境或本次问题 |
| 魔典、临时权限与群体等待 | [房间魔典](../../../packages/room/test/grimoire-access.test.ts)、[群体规则](../../../packages/characters/test/phase4-choices-roles.test.ts)、[群体界面](../../../apps/web/test/game/phase4-group-choice-ui.test.tsx) | 比对持有者、其他席、主持三方。密封题检查定稿前后、超时和重连。不能以主持界面替代玩家视角 |
| 多批角色与相克 | [华灯 B01–B05](../../records/archive/huadeng-roles-20261220/implementation-b01-b05.md)、[B06–B10](../../records/archive/huadeng-roles-20261220/implementation-b06-b10.md)、[B11–B13](../../records/archive/huadeng-roles-20261220/implementation-b11-b13.md) | 共用流程可以引用同一局，但须标明哪一个分支实际触发，哪些仅有注册或单测 |
| 实际房间 | [早期相克复测矩阵](../../records/archive/jinx-interactions-20261214-192049/real-room-20261218.md) | 保留剧本、暗配、时点、客户端身份、操作、收信、日志、结果和重连。历史矩阵的 122 条不能外推为当前全部 196 条真房复测 |

交接记录把 **角色注册、规则实现、前端体验、真实房间验证** 各写一项结论。再写明版本、复用或新增机制、实际触发的正反分支、线下代录、AI 玩家与主持、正文状态和剩余风险。离线契约、脚本模拟、真实模型采样与多人房间分别标注。只对实际观察到的范围下结论。
