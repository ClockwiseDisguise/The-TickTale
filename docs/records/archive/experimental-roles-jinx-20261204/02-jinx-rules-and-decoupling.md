# 相克规则开发指引：现有缺口、规则分层与解耦方向

评估日期：2026-12-04。源码核对基线：`f74af14`。本文保留当时的规则评估与分阶段设计；七组相克的首阶段后端解耦已于 2026-12-06 落地，当前目录、行为与验收见[后端解耦实施报告](04-jinx-backend-20261206.md)。以下“当前／未来”均按原评估基线阅读。

最新实施：A 组与两批 B 组角色接入后，统一注册表现有 18 条规则（6 automatic、2 assisted、10 unsupported），按官网归属分为 12 个角色目录。本轮新增的维齐尔／Alsaahir、食人族／公主、哈迪寂亚／公主仍等待对手角色，不允许完整组合开局；策略边界与后续解锁条件见 [Alsaahir、公主与鹰身女妖实施报告](09-alsaahir-princess-harpy-backend-20261206.md)。

配套文档：[实验性角色范围与实现状态](01-experimental-roles.md)。历史证据：[首次评估与最小复现](../../validation/role-knowledge/role-expansion-and-jinx-assessment-20261204.md)。

## 1. 结论与采用的规则基线

应采用“**版本化相克清单 + 类型明确的阶段策略 + 统一因果记录**”逐步改造。角色插件仍负责自身能力，内核负责通用结算，跨角色条款由 `characters` 层的交互模块提供。第一阶段不需要建立规则语言，也不需要重写全部插件。

本次重新读取官网时，[Djinn 当前固定修订为 3669](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669)，页面标注最后修改于 2026-12-04。其条款列表本次去重计数为 **131 组**；其中两端均在当前 73 个已注册角色中的仍为 **7 组**。这个数字是本次规则快照，不应写成永久常量，也不包括所有自然发生的角色互动。

此前报告使用[修订 3378](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3378)，应保留其历史证据，但后续开发采用新快照前必须记录版本变化。官网个别示例也可能滞后：Djinn 的旧 Pit-Hag/Heretic 示例和当前条款表的限制表达不同，应同时核对[当前 Pit-Hag 条款](https://wiki.bloodontheclocktower.com/Pit-Hag)，不能让抓取顺序决定规则。

### 1.1 三类问题不要混在一起

| 类别 | 示例 | 处理位置 |
| --- | --- | --- |
| 普通规则互动 | 中毒导致能力失效、保护与击杀、错误登记 | 通用状态、登记、死亡管道；不为每对角色另写相克 |
| 官网明确相克 | Recluse/Sage、Mathematician/Lunatic | 相克清单中的版本化专用策略 |
| 产品规则选择或待裁决问题 | 管家的现有定制规则、自由能力、三方条款仍有歧义 | 明确的产品规则版本或说书人裁决记录 |

官网要求开局公开剧本所包含的相克，**即使对应角色没有实际在场**。相克通常是允许角色共处剧本的修正方案，不等于一律禁止同剧本；少数条款才限制同时在场。[Djinn 说明](https://wiki.bloodontheclocktower.com/Djinn)

官网更新说明强调类似冲突采用相近解决方式，也有旧相克移入角色细则的情况。因此不能把“当前表中没有这对角色”推断为完全不需要处理。[官方相克更新说明](https://bloodontheclocktower.com/blogs/news/notes-from-the-clocktower-jinx-updates)

### 1.2 来源管理建议

每条规则分别记录稳定 ID、两个角色的规范 ID、官方 URL/修订、核对日期、公开中文摘要、实现状态和测试。角色正文、细则、相克、项目定制规则分别保存来源；开局冻结一份规则集及摘要哈希，进行中的对局不随官网或服务器内容热更新而改变。

对同一规则出现不同来源表述时，先做人工核对并记录选定版本。没有官方统一总优先级的地方，不自行宣称存在一张“相克优先级表”；代码中的排序只能落实已确认的语义或明确的本局裁决。

## 2. 当前代码结构：有可复用管道，缺统一相克入口

| 模块 | 已有基础 | 本轮确认的限制 |
| --- | --- | --- |
| [角色注册](../../../../packages/characters/src/registry.ts) | 73 个实际插件 | 未挂载统一相克注册表；设置声明不等于插件 |
| [插件上下文](../../../../packages/core/src/plugin/plugin-context.ts) | 真实/模拟能力、借用、保留能力、来源化效果、历史 | 缺统一交互策略查询和结构化攻击历史 |
| [登记](../../../../packages/core/src/registration/registration-context.ts) | 角色、阵营、状态查询及说书人选择 | 信息插件仍可能跳过登记，直接用真实身份限制候选 |
| [死亡管道](../../../../packages/core/src/death/death-resolver.ts) | 防护收集、穿透仲裁、条件防死、实际死亡与触发 | 需要保留意图、重定向及最终死亡的因果区分；不宜另建相克专用击杀通路 |
| [状态效果](../../../../packages/core/src/status/status-effects.ts) | 来源能力实例、挂起/结束和醉毒层 | 没有完整的无能力状态与多能力分别失效语义 |
| [能力保留](../../../../packages/core/src/plugin/ability-presence.ts) | 按来源角色/实例判断，支持来源死亡后的例外 | 不能直接当作任意能力授予系统 |
| [换角](../../../../packages/core/src/rules/role-change.ts) | 旧能力失效、新实例、夜间重排 | 单人修改，尚无统一相克约束与批量最终状态校验 |
| [提名](../../../../packages/core/src/day/nomination.ts) / [房间阶段](../../../../packages/room/src/game-session.ts) | 已有受理、辩论、开始投票的拆分 | 辩论期能力入口目前只放行 Slayer；处决事件对插件缺少提名因果 ID |
| [胜负](../../../../packages/core/src/rules/win-condition.ts) | 基础胜负、角色覆盖、`defer` | 依座位顺序串行改写，延后即返回；多种终局转换需要明确阶段 |

这些缺口应按实际角色依赖逐步补齐。不要为了集中相克，把所有角色技能搬到一份巨型条件判断中。

## 3. 已注册角色的七组相克：逐条评估

“有实现”只表示已经找到相关代码和既有测试依据，不表示完成了新清单中的全部边界验收。“部分实现”和“缺口”必须在支持清单中明确区分。

### J01 Mathematician / Chambermaid：预计唤醒

**规则含义**：侍女能判断数学家本夜稍后是否会醒来。[数学家相克](https://wiki.bloodontheclocktower.com/Mathematician)

**当前行为**：侍女顺序为 312，数学家为 316。内核已有 `nightExpectedAwakened`，数学家声明 `expectedNightWake`，已有普通数学家与哲学家借用数学家的交互测试。因此不是简单交换两个角色的夜间顺序。

**未来落点**：将此条登记为 `wakePrediction` 策略，继续复用实际唤醒与预计唤醒两份证据。预计唤醒不代表任意外部消息都算本人的能力唤醒。

**验收**：数学家正常、死亡、失去能力、借用/模拟；侍女本人醉毒；同一玩家实际与预计记录去重。迁移前后已有测试结果一致。

代码：[chambermaid.ts](../../../../packages/characters/src/townsfolk/chambermaid.ts)、[mathematician.ts](../../../../packages/characters/src/townsfolk/mathematician.ts)、[交互测试](../../../../packages/characters/test/snv-philosopher-interactions.test.ts)。

### J02 Mathematician / Drunk：模拟能力的实际失常

**规则含义**：酒鬼所认为拥有的能力产出错误信息或没有正常工作时，数学家能获知这种失常。[数学家相克](https://wiki.bloodontheclocktower.com/Mathematician)

**当前行为**：数学家读取本日能力结果，比较 `referenceMessage` 与 `actualMessage`，按 actor 去重。酒鬼的模拟信息能进入这个比较，但没有信息输出的能力失效、保护等仍依赖说书人补数。

**缺口**：醉毒状态本身不是一次失常；消息不相等也未必充分描述“因其他能力而异常”。不能改成数场上所有醉毒玩家。

**未来落点**：记录 `MalfunctionEvidence`，包括当事能力、预期效果、实际效果、其他能力原因、发生时间和裁决引用。信息比较保留为一种证据生成器；非信息能力由各管道提供证据，无法自动确定的仍交说书人。

**验收**：模拟信息碰巧正确不计；错误信息计一次；同一玩家多项失常只计一人；数学家自身排除；借用能力的来源和玩家去重口径分开。

### J03 Mathematician / Lunatic：攻击目标比较

**规则含义**：疯子与真实恶魔攻击不同玩家时，数学家能获知。[数学家相克](https://wiki.bloodontheclocktower.com/Mathematician)

**复现事实**：此前五席测试中，疯子模拟小恶魔攻击 4 号，真小恶魔攻击 5 号，数学家的自动候选为 `[]`、建议为 `0`。说书人仍可输入 `1`，所以这是自动证据缺失，不是表单禁止正确裁决。

**根因**：疯子的目标主要存于局部记忆与恶魔通知；数学家仅比较信息结果，没有攻击记录。最终死亡记录不能替代攻击，防护、代死、蓄力、多目标都会使两者不同。

**未来落点**：先增加来源化 `AttackRecord`，再实现这一条证据比较。普通选人不是攻击；模拟攻击也应记录，但不能真的落入死亡管道。

**验收**：同目标、不同目标、攻击被保护、代死、多目标、未攻击/蓄力、真实恶魔更换，以及同夜多个真实恶魔。后两类的对应关系须先从角色细则或裁决确定，不能随意取第一个恶魔。

代码：[lunatic.ts](../../../../packages/characters/src/outsiders/lunatic.ts)、[历史投影](../../../../packages/core/src/engine/plugin-history.ts)。当前疯子只模拟五种恶魔；扩展其模拟池与补攻击证据应分别验收。

### J04 Recluse / Sage：合法信息允许误登记

**规则含义**：陌客可以向贤者登记为恶魔。[贤者相克](https://wiki.bloodontheclocktower.com/Sage)

**复现事实**：五席为贤者、陌客、小恶魔、士兵、圣徒，小恶魔夜杀贤者后提交“陌客与士兵”，当前校验拒绝；过程没有登记问题，不含实际击杀者的合法候选为零。

**根因**：[sage.ts](../../../../packages/characters/src/townsfolk/sage.ts)以 `containsKiller` 直接构造普通与涡流候选，只看真实击杀者。该限制在内核插件内，前端放宽表单不能修复。

**未来落点**：仍由真实恶魔击杀事实决定贤者是否触发；触发后，信息候选生成通过登记与相克策略计算允许的“恶魔”读法。不要为了放宽输出而把陌客当作真实死亡来源。

**验收**：说书人允许/拒绝陌客登记、陌客失效、贤者醉毒、涡流错误信息、Philosopher 借用贤者。参考信息、合法选择、最终校验必须使用同一份登记决策，不能生成时允许而校验时拒绝。

### J05 Mastermind / Vigormortis：特定保留能力不随来源死亡结束

**规则含义**：由亡骨魔保留能力的主谋，在亡骨魔死亡后仍保有该能力。[主谋相克](https://wiki.bloodontheclocktower.com/Mastermind)

**当前行为**：[vigormortis.ts](../../../../packages/characters/src/demons/vigormortis.ts)对主谋设置 `persistAfterSourceDeath`，清理时保留对应记录；已有实现与测试依据。

**未来落点**：将例外归入能力保留策略，并记录被保留的能力实例与来源实例。只保留该能力，不把亡骨魔的所有关联效果一并延命。

**验收**：亡骨魔死后主谋可延后终局，原相邻镇民中毒不被错误保留；主谋换角、来源换角、失效/恢复、复活后不得继承过期记录。

### J06 Pit-Hag / Goon：受来源限制的阵营变化

**规则含义**：麻脸巫婆把邪恶玩家变成莽夫后，该玩家不能因为自己的能力变为善良。[麻脸巫婆相克](https://wiki.bloodontheclocktower.com/Pit-Hag)

**当前行为**：麻脸巫婆写入 `pithag.evilGoon.<seat>` 标志，莽夫据此限制自行转善，换角时清理。已有实现，但来源语义藏在命名约定中。

**未来落点**：改为目标能力实例上的 `alignmentChangeConstraint`，明确只约束特定自身能力发起的转变，不是永久锁住玩家所有阵营变化。

**验收**：正常善良莽夫不受影响；被创造为邪恶时不能自行转善；其他来源改阵营单独判定；再次换角或重新取得能力不复用旧标志。

该模型以后可支撑 Cult Leader/Ogre/Politician 的同类条款，但只共享约束结构，不默认其触发时机完全相同。

### J07 Scarlet Woman / Fang Gu：转换期间避免额外恶魔

**规则含义**：方古转移产生恶魔时，红唇女郎不能再因旧恶魔死亡额外成为第二个恶魔。[红唇女郎相克](https://wiki.bloodontheclocktower.com/Scarlet_Woman)

**当前行为**：[fang-gu.ts](../../../../packages/characters/src/demons/fang-gu.ts)先创造新方古，再处理旧恶魔死亡；[scarlet-woman.ts](../../../../packages/characters/src/minions/scarlet-woman.ts)检查其他存活恶魔，从而阻止额外接班。

**未来落点**：保留当前已正确工作的顺序，用转换批次和接班资格策略表达其因果；不要先统一“全部死亡”再单独运行各继承者。

**验收**：正常转移、目标受保护、死亡或转换被阻止、已有多个恶魔、同批连锁死亡；未来 Al-Hadikhia 的恢复原角色条款与 Lil' Monsta 的持有权接管另写策略，不能硬套方古逻辑。

### 3.1 第一阶段支持台账

| 稳定 ID 建议 | 当前判断 | 第一阶段动作 |
| --- | --- | --- |
| `mathematician-chambermaid` | 已有实现 | 建档并保留预计唤醒回归 |
| `mathematician-drunk` | 部分实现，非信息效果依赖人工 | 明确证据范围和人工裁决状态 |
| `mathematician-lunatic` | 自动攻击比较缺失 | 补攻击记录与证据比较 |
| `recluse-sage` | 合法候选过窄 | 接入登记并修复候选验证 |
| `mastermind-vigormortis` | 已有实现 | 将生命周期例外显式登记 |
| `pit-hag-goon` | 已有专用标志 | 先建档，后迁移来源约束 |
| `scarlet-woman-fang-gu` | 已有实现 | 保留转换顺序和回归，逐步加入批次因果 |

这些是拟用规则 ID，不等于所有角色的引擎 ID。角色别名必须显式映射；当前 `scarlet-woman`、`fang-gu` 与设置声明中的 `fanggu` 等命名并不统一。

## 4. 实验性角色引入后，相克应按什么机制展开

本节是开发依赖索引和代表条款解析，不是 131 组完整条文的复制。某角色进入开发批次时，还必须从选定官方快照枚举其全部相克，逐条标注自动支持、人工支持或未支持；不能把下面的示例当作穷尽表。

### 4.1 共存约束与可授予能力限制

- **Heretic 相关**：Baron、Godfather、Lleech、Pit-Hag、Spy、Widow 等条款限制的是同时在场。必须覆盖开局与局中变更，不能只过滤剧本列表。[Heretic](https://wiki.bloodontheclocktower.com/Heretic)
- **Boffin 相关**：有些善良能力不可授予恶魔；Cult Leader/Goon 还有限制因自身能力转善的规则。筛选“善良且不在场”本身不够。[Boffin](https://wiki.bloodontheclocktower.com/Boffin)
- **Village Idiot 相关**：Pit-Hag/Boffin 要看剩余角色标记，且创建新村夫可能影响哪一名醉酒。应使用按角色定义的多实例约束。[Village Idiot](https://wiki.bloodontheclocktower.com/Village_Idiot)

**设计结论**：约束的输入必须是“变更后的候选状态”，并区分拥有角色与仅拥有能力。死亡一般不等于离场；是否满足某条“在场”条件应依据条文，不能统一 `alive === true`。

### 4.2 认知、互认与历史在场

- **Magician / Spy、Widow**：魔典需要隐藏特定角色标记，而非改变真实角色。互认名单与魔典视图都应由观察者策略产生。[Magician](https://wiki.bloodontheclocktower.com/Magician)
- **Poppy Grower / Spy、Widow**：有能力时封锁魔典查看；解除普通状态不等于补发邪恶互认。[Poppy Grower](https://wiki.bloodontheclocktower.com/Poppy_Grower)
- **Damsel / Spy、Widow**：这些角色曾经在场也可能继续使 Damsel 中毒。当前活着且有能力的角色集合无法回答该条件。[Damsel](https://wiki.bloodontheclocktower.com/Damsel)
- **Ogre / Recluse、Spy**：选择相同玩家时，允许的登记和是否告知转邪结果不同。真实阵营、登记阵营、玩家所知阵营是三个字段层次。[Ogre](https://wiki.bloodontheclocktower.com/Ogre)

**设计结论**：引擎保有真相，视图只输出允许知道的内容；相克可以限制特定通知或登记，却不能直接覆盖玩家的真实身份来模拟认知。

### 4.3 获得、复制、失去和转交能力

- **Alchemist 相关**：某些被复制能力会变成不同玩法，不能只执行对应爪牙插件。例如 Spy/Widow/Wraith 类需要公开猜测流程；Mastermind/Marionette 各有不同的在场约束。[Alchemist](https://wiki.bloodontheclocktower.com/Alchemist)
- **Cannibal 相关**：Butler/Zealot 要告知获得的能力；Juggler/Princess 还读取被继承者或食人族当天的历史条件。[Cannibal](https://wiki.bloodontheclocktower.com/Cannibal)
- **Plague Doctor 相关**：有的能力由说书人直接拥有，有的令玩家换角，有的交给现存爪牙。不能统一“给说书人添加插件”。[Plague Doctor](https://wiki.bloodontheclocktower.com/Plague_Doctor)
- **Hermit 相关**：同时获得多个外来者能力时，相关相克随能力一起进入评估；官网还允许在冲突未被解决时公开补充裁决。[Hermit](https://wiki.bloodontheclocktower.com/Hermit)

**设计结论**：采用多能力实例容器，每个实例记录宿主、来源、实际/模拟模式、资源和状态；保留角色身份作为独立概念。能力选择器要能应用相克替代策略。

### 4.4 创造角色与特殊开局

- **Marionette 相关**：与 Kazali、Lil' Monsta、Summoner 共存时，需要先确定恶魔，再落实木偶邻座；其认知为 Balloonist/Huntsman 时又影响设置。[Marionette](https://wiki.bloodontheclocktower.com/Marionette)
- **Bounty Hunter / Kazali、Philosopher**：设置效果可能被开局身份转换取消，也可能因获得能力而在局中触发特殊阵营调整。[Bounty Hunter](https://wiki.bloodontheclocktower.com/Bounty_Hunter)
- **Summoner 相关**：能力被禁用/移除时可能由说书人接管；创造特定恶魔还改变时点、目标选择或邻座角色。[Summoner](https://wiki.bloodontheclocktower.com/Summoner)
- **Legion / Engineer、Hatter、Summoner**：创造军团可能是全体邪恶玩家的集合变换，而不是一次单人换角。[Legion](https://wiki.bloodontheclocktower.com/Legion)

**设计结论**：设置修正、首夜身份决定、局中创造不是一条没有上下文的 `changeRole(role)`。应先收集方案，检查最终约束，再统一提交和调度；批量过程不能暴露中间身份或提前结束游戏。

### 4.5 无普通夜杀的恶魔与死亡触发能力

Leviathan/Riot 为若干依赖夜间死亡的角色提供额外操作，但具体效果不同：有的使用能力而不死亡，有的确实死亡，有的改为新的胜负条件；King 的信息阈值也会改变。[Leviathan](https://wiki.bloodontheclocktower.com/Leviathan)、[Riot](https://wiki.bloodontheclocktower.com/Riot)

**设计结论**：把“角色被杀”“有一条死亡记录”“允许触发某个能力”分开。相克授权一次能力触发时，应有独立原因与来源，不能捏造一条死亡再复活来诱导钩子，否则会误触 Undertaker、Farmer、Choirboy、胜负统计等其他逻辑。

具体落地应逐角色设计适配器，例如 `triggerDeathAbility` 只是候选接口名，不能在尚未澄清触发者、目标、次数和顺序前做一个可任意唤起所有死亡能力的通道。

### 4.6 提名、投票和处决

- **Cerenovus / Goblin**：允许疯狂对象选哥布林，虽然它是爪牙。[Goblin](https://wiki.bloodontheclocktower.com/Goblin)
- **Butler / Organ Grinder**：隐藏投票下管家可举手，最终是否计票仍依主人实际投票。玩家可见性和真实计票分开。[Organ Grinder](https://wiki.bloodontheclocktower.com/Organ_Grinder)
- **Vizier / Fearmonger**：维齐尔知道恐惧目标并受强制处决限制；与 Courtier/Preacher 又有失去能力后的生存例外。[Vizier](https://wiki.bloodontheclocktower.com/Vizier)
- **Lil' Monsta / Psychopath、Vizier**：照看者被处决的结算有专门例外，不能无条件沿用其角色通常的防死机制。[Lil' Monsta](https://wiki.bloodontheclocktower.com/Lil%27_Monsta)

**设计结论**：分别处理行动资格、投票前声明、举手、计票、计票后能力、处决事实与死亡。只在 `onVoteResult` 或 `onDeath` 加分支无法表达整个窗口。

### 4.7 终局延后、恶魔继承与生死绑定

- **Lleech / Mastermind、Slayer**：宿主的被处决/被击杀会改写恶魔生死或攻击合法性。[Lleech](https://wiki.bloodontheclocktower.com/Lleech)
- **Al-Hadikhia / Mastermind**：需要新的三人选择终局，而非普通的额外一天；与 Princess 又影响当夜致死效果。[Al-Hadikhia](https://wiki.bloodontheclocktower.com/Al-Hadikhia)
- **Scarlet Woman / Al-Hadikhia、Lil' Monsta**：分别涉及恢复原角色和恶魔持有权，不能都建模成复制死者 `role`。[Scarlet Woman](https://wiki.bloodontheclocktower.com/Scarlet_Woman)
- **Heretic、Politician**：前者转换胜负，后者有个人责任裁决和阵营改变，要求比团队 winner 更清晰的终局过程。[Heretic](https://wiki.bloodontheclocktower.com/Heretic)、[Politician](https://wiki.bloodontheclocktower.com/Politician)

**设计结论**：应给胜负处理明确阶段与原因链。不得假设“最后一个回调获胜”，也不能仅为某角色调换座位顺序。

### 4.8 信息强制错误与公开事实

[Vortox/Banshee](https://wiki.bloodontheclocktower.com/Banshee)明确保留公开死亡身份通知的特殊处理；[Nightwatchman](https://wiki.bloodontheclocktower.com/Nightwatchman)向他人提供能力信息，也不能因为接收者不是自己就绕过信息规则。

**设计结论**：信息模型至少区分初始身份认知、能力信息、公开事件事实、公开规则公告，并携带发送能力来源和接收者。不能用所有 `informPlayer` 消息统一“永远为真”或“全部反转”。

## 5. 推荐的模块边界

### 5.1 三种方案比较

| 方案 | 近期成本 | 长期问题 | 判断 |
| --- | --- | --- | --- |
| 在每个角色文件继续写角色名判断 | 最低 | 条款难查、重复分支、来源清理不一致 | 仅用于小范围修复，并补清单 |
| 相克清单 + 类型明确的交互策略 | 可渐进迁移 | 需要定义少量稳定阶段接口 | 推荐 |
| 通用规则 DSL + 全自动冲突求解 | 高 | 自由裁决难表达，解释器和迁移风险大 | 暂不推进 |

### 5.2 依赖方向

```mermaid
flowchart TD
  App[应用装配层] --> Core[core 通用执行器与策略接口]
  App --> Characters[characters 角色插件与相克策略]
  App --> Content[content 公开规则摘要与角色资料]
  Characters --> Core
  Room[room 决策窗口与权限] --> Core
  Room --> Protocol[protocol 公开 DTO 与命令]
  Core --> Journal[Journal 真实事件与因果记录]
  Journal --> Projection[按观察者投影]
  Projection --> Room
```

`core` 不导入官方角色 ID，不依赖 `characters`。由装配层注入规则策略；`characters` 决定某条官方相克如何修改候选、设置或生命周期。`content` 不执行技能，公开说明必须引用同一规则 ID 与版本，避免页面说已修正但实际仍走旧代码。

建议未来目录（均为设计目标，当前不存在这些新模块）：

```text
packages/core/src/interactions/           # 规则接口、阶段上下文与冲突结果
packages/characters/src/interactions/     # 官方相克清单及具体执行策略
packages/content/interaction-rules/       # 中文公开摘要与来源元数据
```

### 5.3 规则数据与执行逻辑分开

以下仅示意数据契约，不是可直接复制进当前项目的完整 API：

```ts
type RuleSupport = 'automatic' | 'assisted' | 'unsupported';

interface InteractionDefinition {
  id: string;
  revision: string;
  participants: readonly RoleId[];
  source: { url: string; checkedAt: string };
  publicTextKey: string;
  phases: readonly InteractionPhase[];
  support: RuleSupport;
  strategyKey?: string;
  testRefs: readonly string[];
}
```

元数据回答“是什么、来自哪里、是否支持”；策略代码回答“此时如何生效”。不要在 JSON 中存任意可执行代码，也不要以一个全能 `beforeAnyEvent` 接口取代类型检查。

`assisted` 必须有正式的裁决问题、合法答案验证和事件落账。仅在文本里提醒说书人“自己处理”仍应视为未完成支持。

### 5.4 分开四种适用范围

| 范围 | 用途 | 典型问题 |
| --- | --- | --- |
| `script` | 生成开局公开相克说明 | 两角色是否出现在剧本，不能泄漏实际在场者 |
| `inPlay` | 配置与转换后的共存校验 | 死亡是否仍算在场、是否已有同角色 |
| `abilityInstances` | 借用、复制、模拟、禁用或保留能力的运行条件 | 角色不同但拥有相关能力时是否适用 |
| `history` | 曾在场、死亡来源、创造来源、一次性事件 | Spy 离场后对 Damsel 的影响是否继续 |

这些是查询维度，不是统一生效开关。生命周期由每条规则声明：设置时一次性效果、当前有能力时、来源死亡后继续、历史事实永久记录，各不相同。不能统一写成“双方活着、清醒、健康才生效”。

## 6. 关键接口如何解耦

### 6.1 配置与换角：先计划，后校验，最后提交

建议将发牌、随机配置、角色创造、批量换角和能力授予接入同一约束查询，但保留不同操作的语义：

1. 生成变更方案，注明来源能力、目标、当前阶段及设置/局中模式。
2. 对最终状态校验角色数量、共存、邻座、可授予能力和时间限制。
3. 对说书人有裁量的部分发出结构化问题，保存裁决。
4. 原子提交，清理旧能力来源，建立新实例，再统一安排通知和夜间动作。
5. 稳定状态形成后执行所需胜负检查；不得用临时“没有恶魔”的中间状态结束游戏。

单人 `changeRole` 可以保留为便利入口，但应委托同一计划/提交服务。Hatter 或 Engineer 的多角色互换必须以最终方案校验；失败不能出现一半已变角、一半未变角。

### 6.2 能力宿主：角色、接收者、来源分离

建议建立 `AbilityInstance`，至少包括实例 ID、能力角色、拥有者、授予来源、实际/模拟模式、创建事件、资源状态、失效原因与生命周期。拥有者未来可以是玩家，也可以是说书人或非座位实体；这不等于给它们强行创建座位号。

Preacher 使能力禁用；Drunk/Marionette 让玩家执行模拟能力；Boffin 给恶魔额外真实能力；Vigormortis 保留死者原能力。这四类不要都压成 `status.drunk` 或 `Player.role = borrowedRole`。

状态设计需分清“玩家醉毒”与“本能力是否受这个状态影响”。Boffin 说明了整体玩家状态不能直接作为所有能力的总开关；Puzzlemaster 则说明效果来源死亡与效果结束不是同一件事。

### 6.3 登记与信息：同一次查询共用结果

推荐流程为：读取真实事实 → 发起有上下文的登记 → 应用相克对本次登记/候选的限制 → 生成合法信息 → 说书人选择 → 同一快照验证 → 按接收者投影。

登记上下文携带查询能力实例、目的、时点与查询 ID。不要全局缓存某玩家“本局就是恶魔”；不同能力、不同查询可得到不同允许的登记。也不要在生成候选与提交校验时各问一次说书人，让两个相互独立的答案产生矛盾。

第一阶段以 Sage/Recluse 为试点；接着用于 Noble/Knight 等组合信息。正常、醉毒和 Vortox 的真假约束应作用于一致的语义基线，而非只比较底层对象是否相等。

### 6.4 攻击与死亡：保留意图链

拟新增的攻击记录应至少包含：

```ts
interface AttackRecord {
  id: string;
  actionId: string;
  batchId: string;
  abilityInstanceId: string;
  actor: AbilityOwnerRef;
  mode: 'actual' | 'simulated';
  phase: Phase;
  day: number;
  night: number;
  selectedRole?: RoleId;       // 例如 Ojo 的原始选择
  selectedTargets: readonly number[];
  resolvedTargets: readonly number[];
  outcome: 'attempted' | 'suppressed' | 'resolved';
  deathIntentIds: readonly string[];
}
```

该模型尚须具体化“没有攻击”“蓄力”“目标被重定向”的表示；不能把缺一条记录直接当成某个目标。真实死亡结果继续由现有 DeathIntent/DeathOutcome 表达，攻击记录只通过 ID 引用。

数学家先对语义对应的真实与模拟攻击做比较，再产生按玩家去重的失常证据。未来 Lycanthrope/Princess/Yaggababble 也能使用这些记录，但禁止杀人与改变选择是不同阶段的策略。

### 6.5 白天行动：资格、声明与后果分层

保留现有受理提名和开始投票的拆分。先为 Goblin 增加辩论期的合法声明，再逐步抽出 `nominationEligibility`、`ballotAllowance`、`voteVisibility`、`postTallyAction` 等接口。

执行记录建议增加 `nominationId`、`executionId`、执行原因、提名者、当时阵营快照、触发能力与关联死亡 ID。Fearmonger/Princess 要判断谁的提名导致处决；Cannibal 要判断处决是否实际致死；这些问题不能靠同一天的松散日志拼接。

玩家义务与服务端计票应分开。Golem/Zealot 的认知和伪装需有一致交互设计；服务端不得为了“自动合规”秘密补票、取消未公开的合法动作或通过按钮状态泄漏真实角色。

### 6.6 胜负：明确阶段，但不伪造官方总优先级

建议先收集事实和终局请求，再区分终止阻止/延后、候选胜负裁定、结果转换、个人结算、最终发布。各阶段的确切先后关系要由实际角色规则验证，尤其是 Mastermind、Heretic、Politician 和特殊恶魔组合。

迁移时先为现有规则建立行为等价测试；新增 Heretic 前必须消除“换一个座位就换结果”的风险。保留现有基础规则中恶魔全灭与两人存活同时发生时善良优先的处理，但不能拿这条基础优先关系覆盖所有角色特殊结局。

若两个策略要同时替换同一个终局且没有已确认组合规则，应产生显式待裁决结果，不靠字符串 ID、注册顺序或座位号取最后一个。

## 7. 多条相克同时命中时的处理

相克是成对说明，但运行时可能同时命中多对。例如 Alchemist 获得 Boffin 能力、恶魔获得 Cult Leader 能力，既涉及获得能力时的通知，又涉及之后的阵营变化。两条都应按各自阶段作用，而不是找一条“最高优先级”覆盖全部行为。

建议每个策略声明读写领域与组合方式：

| 输出类型 | 合并原则 | 冲突时如何处理 |
| --- | --- | --- |
| 候选约束 | 对合法候选求交，但先确认规则允许该含义 | 空集给出具体原因或裁决，不私自扩大范围 |
| 追加记录/通知 | 按稳定事件顺序执行，按事件 ID 幂等 | 不因多个规则重复通知或消费次数 |
| 替换行为 | 必须有明确互斥条件或组合策略 | 多个替换命中且无规则时返回待裁决 |
| 效果授予/禁用 | 按来源实例管理，保留多个同时存在的原因 | 移除一个来源不误删另一个来源的效果 |
| 胜负变换 | 由已确认语义安排阶段 | 不以插件遍历顺序仲裁 |

以上是工程建议，不是官方补充规则。对尚未支持的三方组合，准备阶段应说明支持边界；运行中发现意料外的冲突，应冻结该次操作等待有记录的裁决，保留此前稳定状态。

## 8. 公开信息、AI 与恢复能力

### 8.1 公开规则不泄漏实际角色

开局展示按整个剧本生成的相克列表和规则版本。玩家不可见“当前激活了哪条相克”或未公开的具体原因；这些只进入说书人/真相日志。公开说明存在并不意味着相关两角色都实际在场。

Organ Grinder、Wraith、Magician、Poppy Grower 的可见性必须在服务端投影层限制，同时影响玩家客户端、AI 观察、重连快照和历史回放。仅遮住网页文本仍会通过 DTO 或日志泄露。

### 8.2 人工说书人与 AI 共用裁决契约

同一问题向人工和 AI 提供同一合法候选、规则 ID 与版本；AI 的自然语言解释不能替代候选校验。自由裁决保存结论、引用事件与必要理由，不能让下一次模型调用重新猜测上一次已经决定的登记或疯狂状态。

每条相克进入角色策略资料时，应引用规则清单；玩家 AI 只接收其有权知道的规则与观察，不能通过“相克已触发”提示获知隐藏角色。

### 8.3 可恢复性与幂等

复杂的多人选择、处决后猜拳、倒数、无恶魔等待期都要保存阶段、待答者、截止时间、已提交答案和已落地效果 ID。重连或重复命令不能再次消费能力、再次转化或重复杀人。

本局采用的规则版本应随存档保存。恢复旧对局时加载同版策略或显式迁移，不以最新规则静默重演旧事件。

## 9. 分阶段实施路线

| 阶段 | 修改范围 | 出口条件 |
| --- | --- | --- |
| P0：清单与证据 | 七组台账、角色 ID 映射、来源版本；将已有最小复现保存为回归测试 | 能列出支持状态；测试先暴露 Sage 和 Lunatic 两项缺口 |
| P1：修复现有组合 | Sage 登记候选；攻击记录；数学家证据；复用现有四组已支持逻辑 | 两项缺口修复，既有行为不回退；Drunk 非信息失常明确保留人工状态 |
| P2：接入扩展角色 | 第一批 A 类及其完整接线；设置/转换统一约束入口；公开规则版本 | 可用角色、资料、策略和相克状态一致 |
| P3：能力与身份 | 多能力实例、禁用/恢复、来源约束、互认与认知投影 | 先用 Preacher/Cannibal 等代表角色验证，再扩至 Boffin/Hermit |
| P4：白天和终局 | 行动资格、秘密投票、处决子阶段、终局阶段 | Banshee/Organ Grinder/Heretic 等无需座位顺序技巧 |
| P5：特殊恶魔与自由能力 | 多恶魔/非座位恶魔、批量换角、替代白天流程、模板化自由能力 | 逐角色确认支持范围；不一次承诺 Wizard/Atheist 的完全自动化 |

P0/P1 的具体目标文件是现有 `sage.ts`、`mathematician.ts`、Journal、`plugin-history.ts` 与登记上下文，加上 `characters` 的新相克清单。优先让两个真实缺口解决并可验证，再迁移已经工作的分支，避免先大改结构却没有改善行为。

内容层、协议层和房间层应在对应角色进入开发时同步修改；无须为了这次文档直接创建空模块或提前铺设未使用接口。

## 10. 验收矩阵与追踪模板

### 10.1 所有规则的共同检查

| 维度 | 至少覆盖 |
| --- | --- |
| 范围 | 仅在剧本、实际在场、死亡仍在场、局中进入/离开、历史曾在场 |
| 能力 | 原角色、借用、模拟、额外授予、失去能力、死后保留 |
| 状态 | 清醒健康、醉毒、多个来源、来源死亡/换角、恢复 |
| 时间 | 设置、首夜、普通夜、辩论期、投票后、处决、夜末/黄昏 |
| 信息 | 正常、强制错误、登记许可、第三方通知、公开/私密投影 |
| 事件 | 攻击未致死、死亡非处决、处决未死亡、同批转换、重复命令 |
| 组合 | 单条命中、两条可组合、互斥输出、交换座位后语义一致 |
| 恢复 | 裁决等待时重连、提交后重试、旧规则版本恢复 |

矩阵不是要求对每条规则做所有维度的笛卡尔积。依据规则实际依赖选择有意义的案例；不适用的维度记录理由。

### 10.2 单条规则的开发记录模板

```text
规则 ID / 修订：
官网链接与核对日期：
公开摘要：
关联角色 ID 与能力匹配方式：
生效阶段 / 适用范围 / 失效与清理：
已有行为与缺口：
执行策略 / 读写领域 / 组合方式：
人工或 AI 裁决问题与合法答案：
公开、玩家私密、说书人私密日志：
自动 / 人工辅助 / 未支持：
正常、失效、换角、组合与恢复测试：
实现提交与验证结果：
```

### 10.3 本次证据边界

本次交付只有文档与导航。角色包 56 文件 / 791 测试、内核包 48 文件 / 534 测试通过，以及两项最小复现，均来自[首次评估记录](../../validation/role-knowledge/role-expansion-and-jinx-assessment-20261204.md)。本次重新检查了关键源码和官方规则，但没有把未来接口写入运行时，也没有宣称上述缺口已修复。

后续实施必须先把最小复现变成正式回归测试，再据测试实现修复；既有测试全绿只能证明已覆盖的行为，不能证明 131 组官网相克全部支持。
