# 扩展角色与相克规则评估

日期：2026-12-04。源码基线：`8f14cba`。相克基线为官网 Djinn 的[修订 3378](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3378)。本次交付为角色可行性评估、规则差异复现和代码方案，运行时代码尚未修改。

后续展开文档：[66 个实验性角色的技能、状态与架构亲和度](../../archive/experimental-roles-jinx-20261204/01-experimental-roles.md)、[相克规则与未来解耦方向](../../archive/experimental-roles-jinx-20261204/02-jinx-rules-and-decoupling.md)。展开稿重新核对了官网（Djinn 修订 `3669`）与源码，并补充 Riot、Organ Grinder 等旧资料差异；本篇保留首次评估及测试、复现的历史基线。

当前实际注册 **73 个角色**：三大基础剧本的 72 个角色，以及气球驾驶员。建议先补齐现有跨剧本相克，再扩展普通角色；第一批可优先选择贵族、事务官、骑士、修行者、将军、女祭司、守夜人、告密者。

## 角色范围与实现状态

[实际注册表](../../../../packages/characters/src/registry.ts)决定能力是否存在。[基础剧本成员表](../../../../packages/content/src/edition-roles.ts)、[角色设置声明](../../../../packages/characters/src/setup-modifiers.ts)和 [CharacterSkills.md](../../../reference/rules/CharacterSkills.md)不能单独证明角色已经实现。例如赏金猎人、巡山人、提线木偶已有设置声明，但没有注册运行时插件。

本轮候选范围为英文官网 [Experimental](https://wiki.bloodontheclocktower.com/Experimental) 的镇民、外来者、爪牙、恶魔四类，共 66 个，扣除气球驾驶员后为 **65 个待实现角色**。以下分级是根据现有接口作出的工程判断，第一档已逐项核对能力页面，后两档为后续需求拆分；不表示角色已经可以直接启用。

旅行者的加入、放逐和人数规则，以及传奇、Loric 的全局规则，需要独立的宿主入口。当前开局校验不允许旅行者与传奇入座，`Team` 也没有 Loric。华灯角色需要另行核对中文官网；本次中文官网页面访问失败，以下数量不包含这部分。

### 主要复用现有接口的十四个角色

| 角色 | 可复用的代码能力 | 仍需处理的边界 |
| --- | --- | --- |
| [贵族 Noble](https://wiki.bloodontheclocktower.com/Noble) | 首次获得信息、说书人选择组合、阵营登记 | 三人恰有一邪恶；醉毒与涡流；局中获得角色 |
| [事务官 Steward](https://wiki.bloodontheclocktower.com/Steward) | 单人信息、阵营登记 | 善良候选；局中首次获得能力；错误信息 |
| [骑士 Knight](https://wiki.bloodontheclocktower.com/Knight) | 两人信息、角色登记 | 两人均非恶魔；陌客与间谍登记；涡流 |
| [修行者 Shugenja](https://wiki.bloodontheclocktower.com/Shugenja) | 座位环、距离计算、阵营登记 | 两向等距的裁决；首个夜晚与换角 |
| [将军 General](https://wiki.bloodontheclocktower.com/General) | 每夜说书人裁决、私密信息 | 三值信息类型；主观判断；涡流下的错误信息 |
| [女祭司 High Priestess](https://wiki.bloodontheclocktower.com/High_Priestess) | 说书人选人、每夜私密信息 | 主观建议与醉毒、涡流的裁决边界 |
| [守夜人 Nightwatchman](https://wiki.bloodontheclocktower.com/Nightwatchman) | 限次夜选、向其他玩家发私密信息 | 被告知者的唤醒不属于自身能力；涡流下改发错误身份指向 |
| [渔夫 Fisherman](https://wiki.bloodontheclocktower.com/Fisherman) | 白天私访、限次、说书人自由文本 | 私访协议增加类型；建议质量与错误建议的裁决 |
| [杂技演员 Acrobat](https://wiki.bloodontheclocktower.com/Acrobat) | 夜选、状态登记、状态变化事件、死亡管道 | 当前为镇民；选择时及当夜稍后醉毒都要检测；本人醉毒时不触发自身死亡 |
| [农夫 Farmer](https://wiki.bloodontheclocktower.com/Farmer) | 夜间死亡反应、登记、换角及私密身份通知 | 连续死亡产生新农夫；善良登记；多个死亡农夫留场；旧能力清理 |
| [告密者 Snitch](https://wiki.bloodontheclocktower.com/Snitch) | 首次信息、恶魔伪装选择与信息送达 | 每个爪牙可得不同伪装；局中创造时也发放；未来提线木偶的认知保护 |
| [恐惧之灵 Fearmonger](https://wiki.bloodontheclocktower.com/Fearmonger) | 夜选、提名记录、处决事件、胜负钩子 | 必须由本人的那次提名导致处决；未死也可能触发；公告不泄漏目标 |
| [限 Xaan](https://wiki.bloodontheclocktower.com/Xaan) | 任意外来者设置、来源化中毒效果、黄昏清理 | 锁定开局外来者数 X；覆盖其他外来者数量调整；X 为零及局中换角 |
| [奥赫 Ojo](https://wiki.bloodontheclocktower.com/Ojo) | 选角色、说书人选人、恶魔死亡意图 | 选的是角色；重复角色只杀一人；不在场角色分支可能按剧本模拟多杀 |

这十四个仍需要各自的插件、资料、策略、行动信息类型和前后端接线。低成本是指不需要先改造游戏的主要阶段，并非只增加一个角色文件。

### 需要先补局部通用机制的二十个角色

| 分组 | 角色 | 主要依赖 |
| --- | --- | --- |
| 镇民 9 个 | Alsaahir、Bounty Hunter、Choirboy、Cult Leader、Huntsman、King、Magician、Poppy Grower、Princess | 分类猜测、初始邪恶镇民、互认策略、身份通知、关联角色和恶魔行动限制 |
| 外来者 4 个 | Damsel、Golem、Ogre、Puzzlemaster | 公开猜测与提名资格、认知阵营、跨死亡保留的状态效果 |
| 爪牙 5 个 | Goblin、Harpy、Marionette、Mezepheles、Widow | 提名后的宣称窗口、疯狂裁决、模拟身份、发言触发、受约束的魔典查看 |
| 恶魔 2 个 | Lleech、Yaggababble | 宿主绑定的生死条件、特殊胜负、发言计数与说书人死亡裁决 |

哥布林接入时需要同时处理洗脑师相克：当前洗脑师只提供镇民、外来者候选，无法选择哥布林。提线木偶还会影响告密者、数学家、气球驾驶员和恶魔互认流程。[官网相克表](https://wiki.bloodontheclocktower.com/Djinn)

### 需要引擎扩展的三十一个角色

| 分组 | 角色 | 主要阻碍 |
| --- | --- | --- |
| 镇民 10 个 | Alchemist、Amnesiac、Atheist、Banshee、Cannibal、Engineer、Lycanthrope、Pixie、Preacher、Village Idiot | 通用能力授予、批量换角、能力禁用、自定义能力、死亡后的提名投票资格、重复角色 |
| 外来者 6 个 | Hatter、Heretic、Hermit、Plague Doctor、Politician、Zealot | 多能力、无座位能力来源、集体换角、个人胜负、胜负转换和强制投票资格 |
| 爪牙 8 个 | Boffin、Boomdandy、Organ Grinder、Psychopath、Summoner、Vizier、Wizard、Wraith | 多能力来源、全局信息可见性、特殊处决或决斗、无恶魔阶段、额外流程 |
| 恶魔 7 个 | Al-Hadikhia、Kazali、Legion、Leviathan、Lil' Monsta、Lord of Typhon、Riot | 多恶魔及复合身份、特殊开局、集体选择、恶魔持有者、日期胜负和替换提名流程 |

例如，[传教士](https://wiki.bloodontheclocktower.com/Preacher)造成的是失去能力，不能直接等同醉毒；[报丧女妖](https://wiki.bloodontheclocktower.com/Banshee)需要死者反复提名、投票；[村夫](https://wiki.bloodontheclocktower.com/Village_Idiot)需要容许多个相同角色。[Boffin](https://wiki.bloodontheclocktower.com/Boffin)授予的能力还能在恶魔醉毒时运行，需要区分玩家状态与能力实例状态。现有哲学家的 `borrow`/`simulate` 可提供部分基础，不能直接覆盖这些语义。

## 官网规则与本地资料差异

应区分角色能力正文、角色细则、Djinn 相克，以及项目已经明确采用的定制规则。相克不等同禁止同剧本：官网要求在开局公布剧本上的相克条款，无论相关角色是否实际在场；部分条款只限制同时在场。[Djinn](https://wiki.bloodontheclocktower.com/Djinn)

官网相克更新说明采用相近问题复用相近规则的思路，并把部分旧相克移入角色细则。使用能力时通常要求拥有能力且清醒健康；设置规则、历史触发和死亡后保留能力等必须按具体条文处理。含糊处仍由说书人裁决。[官方相克更新说明](https://bloodontheclocktower.com/blogs/news/notes-from-the-clocktower-jinx-updates)

本地扩展角色材料存在至少三处差异，新增插件前应核对并决定采用的规则版本：

- `CharacterSkills.md` 将杂技演员列为外来者并使用邻座醉毒版本；[当前官网](https://wiki.bloodontheclocktower.com/Acrobat)将其列为镇民，改为每夜选择目标。
- 本地炼金术士只写不在场爪牙能力；[当前官网](https://wiki.bloodontheclocktower.com/Alchemist)允许复制在场能力，并允许说书人要求重新选择。
- 本地国王要求死亡人数大于存活人数；[当前官网](https://wiki.bloodontheclocktower.com/King)在两者相等时也给信息。

已明确采用的管家定制规则应继续保留并标注版本；新增官方相克不能顺带改写既有产品约定。来源见[现有角色交互约定](../../archive/design/ui/implemented-role-interactions.md)。

## 已有角色的七组相克覆盖

按本次官网 Djinn 表筛选，两端角色均已注册的相克共七组。覆盖情况按源码、现有测试和下述最小复现判定。

| 组合 | 当前代码状态 | 后续处理 |
| --- | --- | --- |
| 侍女与数学家 | 已有预计唤醒接口与交互测试 | 纳入统一清单，保留调度语义 |
| 数学家与酒鬼 | 能比较模拟信息与参考信息；非信息类失常仍依赖人工核数 | 分别记录假信息及模拟能力未生效，按玩家去重 |
| 数学家与疯子 | 自动建议未比较攻击目标；说书人可手动改数 | 增加结构化攻击记录与专用比较 |
| 陌客与贤者 | 贤者候选硬性要求包含实际击杀者，未询问陌客登记 | 在信息合法性检查中支持这条相克 |
| 主谋与亡骨魔 | 已有死亡后保留主谋能力的实现和相关测试 | 将来源生命周期例外登记为明确规则 |
| 麻脸巫婆与莽夫 | 以游戏标志阻止被创造的邪恶莽夫自行转善，换角清理 | 保留来源和清理条件，避免旗标散落 |
| 红唇女郎与方古 | 先创造新方古，再处理旧恶魔死亡，阻止额外接班 | 保留现有回归场景，核对同批死亡及换角 |

代码入口包括 [数学家](../../../../packages/characters/src/townsfolk/mathematician.ts)、[贤者](../../../../packages/characters/src/townsfolk/sage.ts)、[侍女](../../../../packages/characters/src/townsfolk/chambermaid.ts)、[亡骨魔](../../../../packages/characters/src/demons/vigormortis.ts)、[麻脸巫婆](../../../../packages/characters/src/minions/pit-hag.ts)和[方古](../../../../packages/characters/src/demons/fang-gu.ts)。

### 最小案例的实际结果

两个案例均通过 `createTestHost` 使用正式上下文、死亡管道、Journal 和脚本决策网关，在独立内存对局中运行。

1. 五席依次为贤者、陌客、小恶魔、士兵、圣徒。小恶魔在夜晚杀死贤者。提交“陌客与士兵”作为信息，按相克本可在陌客登记为恶魔时合法；当前结果为 `scripted answer did not pass validation`。没有产生任何登记问题，候选中不含实际击杀者的组合为零。根因在 `sage.ts` 的 `containsKiller` 约束，不在界面。
2. 五席依次为数学家、疯子、小恶魔、士兵、圣徒。疯子认知为小恶魔，模拟攻击 4 号，真小恶魔攻击 5 号，再运行数学家。实际得到 `candidates: []` 和建议 `count: 0`。根因是自动候选只比较 `referenceMessage` 与 `actualMessage`，不读取攻击目标。说书人仍可输入 1，因此这是规则证据和自动建议缺口，并非禁止正确裁决。

## 代码端处理方案

### 三种路径的比较

| 路径 | 代价与效果 |
| --- | --- |
| 继续在每个角色内追加组合分支 | 初期改动少；规则覆盖、版本和生命周期继续分散，后续扩展容易漏组合 |
| 明确的相克注册表配合现有阶段接口 | 推荐。统一来源、适用条件和覆盖检查，具体执行保留为类型明确的代码 |
| 通用规则语言与自动冲突求解器 | 需要额外解释器与迁移，难以表达说书人自由裁决，不适合作为当前第一步 |

推荐路径复用现有死亡仲裁、状态来源、登记和夜间调度。普通的保护与穿透等冲突继续由现有管道处理；官网明确列出的相克通过专用策略改变对应阶段。

### 规则注册与执行边界

1. **统一规则清单。** `characters` 提供角色 ID 对、稳定规则 ID、来源修订、适用阶段、实现状态和明确的判定函数。`content` 提供对应公开说明。`core` 只消费通用接口，保持不依赖官方角色 ID 的现有分层。
2. **区分剧本、真实角色和获得的能力。** 剧本决定公开哪些规则；实际在场状态决定是否触发共存约束；能力授予场景还要读取能力实例及来源。不能只判断 `Player.role` 是否等于某个 ID。
3. **逐条声明生命周期。** 区分设置时、使用能力时、过去曾在场、保留能力等条件。不能给所有相克统一套“双方活着且无醉毒”。本局冻结规则版本，换角、复活和能力失效按实例清理。
4. **校验所有状态入口。** 共存约束同时覆盖发牌、随机设置、局中换角及能力授予。允许两角色同剧本的规则不得被误写成禁止同剧本。对已知但未实现的适用条款，返回具体原因，不能默默按普通能力继续。
5. **保持裁决可审计。** 有自由度时仍由说书人从合法选项中裁决。AI 说书人使用同一候选和验证器。真实触发原因进入说书人日志；公开信息只给全剧本相克说明，避免暴露实际在场角色。

### 第一阶段的明确改动范围

| 位置 | 改动目标 |
| --- | --- |
| `packages/characters/src/interactions/`（新增） | 七组已有相克的版本化清单与执行策略；已支持组合迁移时保留原行为 |
| `packages/core/src/plugin/`、`registration/`、`engine/context.ts` | 增加相克策略查询入口，接入现有能力实例及登记上下文 |
| `packages/characters/src/townsfolk/sage.ts` | 正常信息、醉毒及涡流场景均通过合法候选约束，支持陌客登记 |
| `packages/core/src/journal/`、`engine/plugin-history.ts` | 记录攻击来源、能力实例、真实或模拟模式、批次和目标；区分尝试攻击与实际死亡 |
| `packages/characters/src/townsfolk/mathematician.ts` | 根据攻击记录补入疯子相克证据，合并其他失常证据后按玩家去重；保留人工核定 |
| `packages/content/`、`packages/protocol/`、`packages/room/` | 共享公开相克说明与规则版本，向准备阶段及 AI 裁决传递必要规则 |

攻击比较需要覆盖同目标、不同目标、未行动、蓄力、多目标、保护、转移和多个真恶魔。不能用“谁最终死亡”替代“攻击了谁”，也不能把每次选人都当作攻击。

第二阶段再接第一批八个角色，随后扩展其余六个低依赖候选。每次新增镇民必须同步酒鬼的硬编码模拟池；新增恶魔必须处理疯子的模拟池，当前疯子只支持五个恶魔。长期可把这些池改为注册表驱动，但需先去除当前插件循环导入，并保留模拟能力的资格约束。

多能力、能力禁用、特殊投票和复合恶魔分别拆为后续工作，不在第一阶段同时重写。现有 `win-condition.ts` 按座位依次覆盖结果，并在 `'defer'` 时提前返回；接入异端等角色前，应定义胜负的具体阶段与规则优先关系，并测试交换座位不改变同一规则冲突的结果。

### 验收条件

- 现有七组相克都有稳定 ID、来源、实现状态和对应测试；贤者可发放本次相克允许的信息。
- 数学家自动提示疯子攻击差异，正常跟刀不增加该项，重复失常只计同一玩家一次；说书人可以核定最终人数。
- 醉毒、死亡、换角、复活、模拟及借用能力有各自覆盖，不把清理过程绑定到旧角色名。
- 设置与局中转换共用适用约束；随机设置失败能报告具体原因；公开相克不泄漏在场角色。
- 新角色同时具备运行时插件、角色目录、规则核对、策略卡、必要的行动卡和信息投影；`role-strategy-coverage.test.ts` 继续要求注册角色的策略完整。

## 本次验证

通过包内已安装的 Vitest 直接执行，未使用真实模型调用：

```powershell
# 在 packages/characters 下
node node_modules/vitest/vitest.mjs run --reporter=dot
# 在 packages/core 下
node node_modules/vitest/vitest.mjs run --reporter=dot
```

角色包 **56 个测试文件、791 项测试通过**；内核包 **48 个测试文件、534 项测试通过**。这证明现有测试基线通过，不能证明所有官网相克已实现；上面两个最小案例正好揭示覆盖之外的差异。本次没有实施修复，后续应把这些案例保存为正式回归测试，再实现规则改动。
