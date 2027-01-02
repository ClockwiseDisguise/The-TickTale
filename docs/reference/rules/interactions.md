# 相克注册、能力交互与规则特例

[公开台账](../../../packages/content/interaction-rules/official.json)版本 `jinx-2026-12-28.1`，共 **198 条唯一规则，全部为 `automatic`**。其中 122 条来自较早的跨剧本和实验角色，75 条来自华灯两季，另有[暴乱与无神论者](https://wiki.bloodontheclocktower.com/index.php?title=Atheist&oldid=3585)。`automatic` 表示机制已接入，主持仍会处理有多种合法答案的登记、实际告知、缺失证据或规则明定的裁量。

**定位一条相克时依次查三件事。** 先在台账按 `id` 找双方与来源，再从[角色层注册入口](../../../packages/characters/src/interactions/index.ts)追踪策略，最后看触发该策略的角色、能力实例和事件。房间显示的组合只说明公开剧本的可能性。

## 1. 数据、策略与存档

| 字段 | 对照方式 |
| --- | --- |
| `id` | 唯一，匹配 `^[a-z][a-z0-9-]*$`。例 `scarlet-woman-fang-gu`。不能按连字符切割还原角色 |
| `participants` | 两个不同、非空的引擎 ID。上例为 `["scarlet-woman", "fanggu"]`，目录名、图鉴名和引擎名分别维护 |
| `revision` | 具体条款的修订标识，上例 `djinn-3669`。与整套台账的 `version` 分开。早期记录也有日期型修订，不能推断成 Wiki 的 oldid |
| `source.url`、`source.checkedAt` | HTTPS 来源与核对日期。可能引用角色页或相克总页，保留原地址与修订 |
| `publicText` | 中文规则说明。上例说明方古转移时红唇女郎不会额外成为第二个恶魔。不能含本局在场、命中或授权信息 |
| `support` | 枚举 `automatic`、`assisted`、`unsupported`。后两种为契约保留值，当前 198 条都取第一种 |
| `hooks` | 仅在可执行 `InteractionRule` 中，不能序列化成客户端规则脚本 |

[内容读取器](../../../packages/content/src/interaction-rules.ts)冻结描述，通过 `getInteractionDescription(id)` 取条款。各归属模块复用该描述并附加策略，根入口按公开台账次序排序后调用 [createInteractionRegistry](../../../packages/core/src/interactions/registry.ts)。相同组合从双方角色页都能查到时只维护一份策略。注册器拒绝重复 ID，但不会代替维护者证明角色对没有重复或行为已经覆盖。

- **公开匹配**。`forScript` 仅在两方都属于剧本 ID 集合时返回去掉钩子的描述。引擎存入 `setup.interactionRules`，命中 `unsupported` 时在建局阶段报错。前端[剧本说明](../../../apps/web/src/shared/roles/scriptInteractions.ts)按名单匹配，跳过不支持项。只有已知修订和正文一致才可用展示摘要，否则沿用保存的原文。
- **恢复**。[上下文工厂](../../../packages/core/src/engine/context.ts)检查保存的版本，并按 ID 核对修订、支持状态、正文、来源地址、核对日期和双方顺序。发生差异会报错，不能直接用最新资料解释旧局。
- **执行**。[策略分发](../../../packages/core/src/interactions/context.ts)遍历注册表，具体规则判断当前能力、目的、在场者、时点和历史。执行并非只遍历公开匹配结果。某些判断在角色或设置函数内完成，例如提线木偶认作巡山人、气球驾驶员时的两项设置。单看 `hooks` 是否为空无法判定支持程度。
- **审计**。调用分发器的 `applied` 回调时写入仅真相可见的 `interaction.applied`，带 `ruleId`、`revision` 和 `stage`。并非每个钩子都写这类日志。另查原事件、行动结果及实际私信，不能从提示是否出现推断身份。

## 2. 先确定适用范围

| 问题 | 依据 | 正反例 |
| --- | --- | --- |
| 是否仅要求在剧本 | `scriptRoles` | 剧本含戏法师或调查员会影响维齐尔公告。剧本有戏子即可开特定恶魔的求死入口，不证明戏子在场 |
| 是否限制实际同场 | `setupAllowed`、`allowsRoleChange`、具体授能限制 | 异端分子与寡妇可同列剧本，不能同时入场。替换预设先释放旧席。戏子与卡扎力、堤丰之首只有开局互斥 |
| 是否要求曾经在场 | 插件记忆与真实历史 | 间谍、寡妇对于落难少女的中毒条款包含曾经在场，当前只查存活者会漏判 |
| 是否要求持有或有效 | `abilityProviders`、`abilityIsEffective`、`ability.mode` 及来源 | 借来的查看魔典能力也受对应策略限制。认知为某角色不自动产生真实授能 |
| 是否由本次事件产生 | 处决序号、提名者、事件快照、攻击来源、实例 ID | 先提名后由别人重新提名并处决，不能把胜因算给第一次提名者。保护阻止死亡不撤销处决 |

普通交互依靠通用语义即可得到，例如投毒导致信息失准、僧侣保护挡住恶魔攻击、侍女观察真实夜醒。正式相克要有独立来源条款。不能因为两个角色会相互影响就增加组合，也不能因为某个既有钩子足以实现条款而删掉来源。

## 3. 按触发位置追踪

### 候选、强制目标与转移

角色候选取剧本内基础集合，再合并 `characterCandidates` 的补充，例如洗脑师可指定哥布林。玩家候选由 `playerChoiceCandidates` 依次变换，`requiredPlayerSeats` 并集去重。提交时同时验证人数、互异、成员资格、必选席位和 `validatePlayerChoice`。可放弃的题目仍按题型处理，不可把空选当作伪造目标。

炼金术士的间谍、寡妇、幽魂和蛊雕配方要求对应角色在场，转为处决后公开猜一名存活玩家。魔术师也有猜幽魂的声明。按声明来源和当夜限制存证，猜中后的恶魔只看到必选目标，不获知猜测来源。多选允许合法排序，分刀攻击在已满足限制后放开其余选择。

[目标转移](../../../packages/core/src/engine/choice-redirect.ts)保留原选及顺序。半仙、掮客、使节的提议只来自有效、真实且未受干扰的能力。多选逐项处理，排除原组与实效组中已有的目标。多个来源竞争时由主持裁定，每项最多改一次，无合法替代则保留原选。玩家回执、原选禁重和管家认定的主人沿用原选。莽夫等选中反应、后续伤害和效果查最终目标。镇长替死发生在死亡管道，不产生一次新的玩家选择。

鸩指向半仙时 J26 禁止对该项转移。痢蛭指定宿主时 J64–J66 排除对应转移来源，不能扩大到普通夜杀。`onChosenWhen` 可在通知目标反应前检查隐藏资格，不合格也不能用重问或缩窄公开候选暴露真相。

### 魔典、互认与私密消息

[系统互认](../../../packages/characters/src/system/evil-information.ts)将爪牙互认、恶魔互认与伪装分开。普通计划要求至少七名参与者。首夜互认结束后，[换成恶魔或爪牙](https://wiki.bloodontheclocktower.com/Abilities)不会重新触发互认，也不会补发恶魔伪装。例如，舞蛇人此时与恶魔交换，只会得知自己的新角色和阵营，爪牙也不会收到换人的通知。

[罂粟种植者](https://wiki.bloodontheclocktower.com/Poppy_Grower)阻断互认时，恶魔仍会获得首夜伪装。如果罂粟种植者在能力有效时死亡，系统会在当夜安排当前的恶魔与爪牙互认，不重发伪装。单纯醉毒或换角不触发互认。魔术师能混入对方的候选名单，不能据此扩展正式收件人、固定邪恶群权限或实际阵营。维齐尔、军团、提线木偶和梼杌另有投影限制。

[查看请求](../../../packages/characters/src/ability/view-grimoire.ts)按 `abilityRole` 匹配间谍或寡妇。魔术师遮去相关恶魔、魔术师及能力宿主的角色、认知角色和阵营，保留座位行。罂粟种植者有效时直接拒绝。拒绝优于已产生的遮蔽结果。送达前再核对查看授权，隐藏字段不能从回看、AI 输入或断线恢复中补齐。寡妇被拒看魔典与能否继续选人是两项判断。参见[互认和魔典证据](../../records/archive/experimental-roles-jinx-20261204/12-widow-poppy-magician-backend-20261207.md)。

### 登记、信息与失常

早期七组跨剧本案例仍适合作为回归入口。以下说明关键判据，具体候选和证据由注册表构造。

| 规则 ID | 要保留的行为 |
| --- | --- |
| `mathematician-chambermaid` | 侍女可计入预计稍后会醒的数学家。预测与已醒座位去重，不提前执行一次能力 |
| `mathematician-drunk` | 比较模拟能力的正常参照与实际收信。正常为 0 且收到 0 时不能仅因是酒鬼就计失常。非信息行动看实际效果和已有证据 |
| `mathematician-lunatic` | 比较攻击时的目标集合，不以最终死者倒推。多目标不依赖次序，蓄力、放弃和按角色选取要区分。缺来源、多恶魔无法配对等情况保留裁定 |
| `recluse-sage` | 陌客可向贤者登记为恶魔并影响合法信息组合。不能把所有真实恶魔都当成此次击杀者，也不向贤者泄露误登记依据 |
| `mastermind-vigormortis` | 亡骨魔保留的主谋能力可在来源死亡后继续，不把这个例外扩大到全部死爪牙 |
| `pit-hag-goon` | 麻脸巫婆创造的邪恶莽夫不能因自己的能力转善。约束绑定该次角色与转变来源，不能永久锁死座位 |
| `scarlet-woman-fang-gu` | 方古转移时不允许红唇女郎额外接任。查转化与原恶魔死亡的先后，避免中途多判一次胜负 |

[攻击声明](../../../packages/core/src/interactions/types.ts)区分 `attack`、`charge`、`pass`，包含目标及可选角色。日志还要保留行动与批次、实例、真实宿主与执行能力、当时恶魔集合等依据。数学家按不同玩家计数，不把一次行动的多个异常累加。只能确定失常人数时仍可能需要选择本次实发数字。

### 授予、换角与继承

- 瘟疫医生死亡时可选剧本中的爪牙，包括在场者。普通路径给主持 0 号位独立实例。转授恐惧之灵、哥布林、红唇女郎、间谍、幽魂及指定华灯能力时检查实际接收的爪牙与私告。男爵可令至多两人变外来者，炸弹人、镜像双子和提线木偶走角色改变路径。获能不能冒充真实角色在场。
- 科学怪人的附加善良能力按授予来源判断干扰。酒鬼、异端分子、食人魔、政客、悟道者的禁授与莽夫、异教领袖的转善限制分开。村夫另查备用标记。提名、登记、计票和失能都要考虑附加实例。
- 食人族依赖实际处决致死。替换所得能力时撤销旧实例，邪恶食物的中毒模拟与有效授予分开。管家和狂热者有明确告知例外。杂耍艺人用首个白天原猜测的正确数，零也送达，没有有效猜测则不凭空造数。公主另核当天提名、处决和死亡。
- 工程师、帽匠、卡扎力对整批终态校验。工程师、帽匠遇既有军团受限，创造军团则按相克批量改造邪恶席。帽匠死亡后的选择依据真实存活、恶魔集合与隐藏互认资格，不按初始爪牙名单硬编码。选小怪宝时还要处理承载者原角色和追加爪牙选择。
- 召唤师通常第三夜召唤，普卡和典狱长可提前到第二夜，完成后不再重复。召出第二名存活恶魔时按适用组合处理当夜任意死亡。召来军团、已死的僵怖或姑获鸟各有后续变更。传教士、侍臣或工程师导致的无恶魔风险还要检查主持接管。

### 死亡、投票与终局

- 猎手命中痢蛭宿主时追加命中资格，实际死亡仍由死亡管道处理。宿主因处决死亡且主谋生效时另查痢蛭保留生存与失能。哈迪寂亚与主谋的处决后试炼绑定原实例，只有选到三名善良者且都选生才产生相应邪恶胜因。
- 维齐尔可获知恐惧之灵的选择并受到立即处决限制。传教士与侍臣造成的失能不自动取消其特定白天防死。照看小怪宝时被处决的维齐尔、精神病患者另有死亡规则。普通举手与风琴手盲投的管家差异见[基础剧本](scripts.md)。
- [利维坦](../../../packages/characters/src/demons/leviathan.ts)按实际处决序号去重。健康有效时才记录本次登记善良者被处决，无须致死。醉毒时只保留处决历史，恢复后不追补胜利计数。超过一次或到第五日黄昏可形成邪恶胜因。镇长、祖母、保护对象被提名处决等特例另查事件来源与胜因。
- [暴乱](../../../packages/characters/src/demons/riot.ts)第三夜末批量把爪牙转为暴乱。第三天开始连续提名，目标经带穿透的恶魔死亡管道结算，每次公告实际死亡后检查终局。上一目标有三秒选择下一存活目标，超时或无人起头由主持代选。
- 剧本包含无神论者时，存活玩家可提名说书人，按普通门槛计票。说书人不占玩家座位，从首席开始计票。处决说书人时检查真实角色，死亡的无神论者仍算在场。在场则善良胜，否则邪恶胜。`riot-atheist` 使暴乱连续提名遇到说书人时暂停并开票，成为待处决者则立即处决，否则由说书人继续提名。
- [无常规夜杀时的补偿](../../../packages/characters/src/interactions/leviathan/night-benefit.ts)按恶魔实例和条款分别保存历夜已选。用公开存活名单出题，守鸦人条款不要求善良，农夫、贤者、报丧女妖、狸猫等另查资格。秘密不合格仍消耗当次尝试，不能提示玩家重选。农夫等触发能力不伪造死亡，报丧女妖则须实际致死。
- 戏子、异端分子的胜负反转在胜利声明与延迟之后处理，政客再处理个人结果。戏子依据直接胜因排除处决说书人、哥布林与恐惧之灵，用原因前缀防重复反转。不能把“剧本有戏子”当作反转条件。

## 4. 实验与华灯角色提供的通用机制

| 机制 | 如何复用与验证 |
| --- | --- |
| 实验信息与声明 | 先形成可登记候选，再分开保存客观依据和实收。哥布林的提名后声明、戏法师的类型猜测、公主的前置致死限制分别检验时点、登记与穿透 |
| 初期能力解耦 | 用外部登记、失能、独立授予和 0 号位处理半兽人、传教士、科学怪人、瘟疫医生。发言证据与实际效果分开，陌生人或私聊不能替代指定说话人与频道 |
| 批量换角与白天政策 | 预设置、完整方案校验、提名资格、计票后立即处决、盲投保密、非致死触发分属不同入口。不要把魔像的已用义务、报丧女妖的死后权限与正常玩家共用一个开关 |
| 群体决策与虚拟恶魔 | 异教领袖公开征集、精神病患者密封猜拳、炸弹人倒数改指、哈迪寂亚逐人公告和小怪宝协商都独立于普通票。代币持有与角色不同，军团共享夜杀 |
| 华灯两季 | 先保留原选和实效，再做影响拦截、登记与延迟信息。绑定当次处决的胜因、死后换角、永久失能、秘密授能和全体转化分别验收 |

华灯原始相克按[来源索引](../../records/archive/huadeng-roles-20261220/interactions.md)保留角色页修订、验收场景和编号。J01–J75 是资料编号，与首批 122 条实测的序号相互独立。华灯注册主要见[前五批](../../../packages/characters/src/interactions/huadeng.ts)、[中间五批](../../../packages/characters/src/interactions/huadeng-later.ts)和[后三批](../../../packages/characters/src/interactions/huadeng-final.ts)，另有炼金术士、瘟疫医生、异端分子、数学家、科学怪人等原归属目录。按台账取并集，不能只数三个文件。

- J01–J08 和 J44 限制同场。J09、J16 限制开局。J10–J15 由[剧本中的戏子](../../../packages/characters/src/ability/xizi-request.ts)开放私下请求，白天可提出，当夜 396 处理。同角多人或军团需要全员同意。僵怖走真死。J18、J19 只豁免指定直接胜因。
- [J17 戏子与无神论者](../../../packages/characters/src/atheist/nomination.ts)仅在直接胜因为 `storyteller-executed` 时豁免戏子反转。普通善恶胜负和说书人持有的能力都不触发这条例外。
- J20–J22 的狸猫交换要保留教授用量、抑制报丧女妖特例、区分恶魔获能与直接变角。J29–J32 的入殓师要核对处决前人数、继任者、照看者和复活。J38、J39 注意孟婆的两次私选与换角后死亡分别落到谁。
- J45–J52 中六项保护胜因取本人提名并实际处决。和尚按处决前邻座，打更人和巡察读取上夜记录。另两项为狸猫补偿。J54–J63 要区分梼杌被创造性改角和交换，J67–J75 将姑获鸟本体行动与所授爪牙能力分开。来源称“亡魂”的组合在这里使用幽魂的引擎 ID `wraith`。

### 华灯编号与执行 ID

| 来源编号 | 角色对 | 台账 ID |
| --- | --- | --- |
| [J01](../../records/archive/huadeng-roles-20261220/interactions.md#j01) | 戏子 × 间谍 | `xizi-spy` |
| [J02](../../records/archive/huadeng-roles-20261220/interactions.md#j02) | 戏子 × 教父 | `xizi-godfather` |
| [J03](../../records/archive/huadeng-roles-20261220/interactions.md#j03) | 戏子 × 镜像双子 | `xizi-eviltwin` |
| [J04](../../records/archive/huadeng-roles-20261220/interactions.md#j04) | 戏子 × 麻脸巫婆 | `xizi-pithag` |
| [J05](../../records/archive/huadeng-roles-20261220/interactions.md#j05) | 戏子 × 寡妇 | `xizi-widow` |
| [J06](../../records/archive/huadeng-roles-20261220/interactions.md#j06) | 戏子 × 提线木偶 | `xizi-marionette` |
| [J07](../../records/archive/huadeng-roles-20261220/interactions.md#j07) | 戏子 × 亡魂 | `xizi-wraith` |
| [J08](../../records/archive/huadeng-roles-20261220/interactions.md#j08) | 戏子 × 召唤师 | `xizi-summoner` |
| [J09](../../records/archive/huadeng-roles-20261220/interactions.md#j09) | 戏子 × 堤丰之首 | `xizi-lordoftyphon` |
| [J10](../../records/archive/huadeng-roles-20261220/interactions.md#j10) | 戏子 × 暴乱 | `xizi-riot` |
| [J11](../../records/archive/huadeng-roles-20261220/interactions.md#j11) | 戏子 × 军团 | `xizi-legion` |
| [J12](../../records/archive/huadeng-roles-20261220/interactions.md#j12) | 戏子 × 利维坦 | `xizi-leviathan` |
| [J13](../../records/archive/huadeng-roles-20261220/interactions.md#j13) | 戏子 × 普卡 | `xizi-pukka` |
| [J14](../../records/archive/huadeng-roles-20261220/interactions.md#j14) | 戏子 × 僵怖 | `xizi-zombuul` |
| [J15](../../records/archive/huadeng-roles-20261220/interactions.md#j15) | 戏子 × 牙噶巴卜 | `xizi-yaggababble` |
| [J16](../../records/archive/huadeng-roles-20261220/interactions.md#j16) | 戏子 × 卡扎力 | `xizi-kazali` |
| [J17](../../records/archive/huadeng-roles-20261220/interactions.md#j17) | 戏子 × 无神论者 | `xizi-atheist` |
| [J18](../../records/archive/huadeng-roles-20261220/interactions.md#j18) | 戏子 × 哥布林 | `xizi-goblin` |
| [J19](../../records/archive/huadeng-roles-20261220/interactions.md#j19) | 戏子 × 恐惧之灵 | `xizi-fearmonger` |
| [J20](../../records/archive/huadeng-roles-20261220/interactions.md#j20) | 狸猫 × 教授 | `limao-professor` |
| [J21](../../records/archive/huadeng-roles-20261220/interactions.md#j21) | 狸猫 × 报丧女妖 | `limao-banshee` |
| [J22](../../records/archive/huadeng-roles-20261220/interactions.md#j22) | 狸猫 × 科学怪人 | `limao-boffin` |
| [J23](../../records/archive/huadeng-roles-20261220/interactions.md#j23) | 引路人 × 侍女 | `yinluren-chambermaid` |
| [J24](../../records/archive/huadeng-roles-20261220/interactions.md#j24) | 引路人 × 数学家 | `yinluren-mathematician` |
| [J25](../../records/archive/huadeng-roles-20261220/interactions.md#j25) | 鸩 × 罂粟种植者 | `zhen-poppygrower` |
| [J26](../../records/archive/huadeng-roles-20261220/interactions.md#j26) | 鸩 × 半仙 | `zhen-banxian` |
| [J27](../../records/archive/huadeng-roles-20261220/interactions.md#j27) | 悟道者 × 村夫 | `wudaozhe-villageidiot` |
| [J28](../../records/archive/huadeng-roles-20261220/interactions.md#j28) | 悟道者 × 数学家 | `wudaozhe-mathematician` |
| [J29](../../records/archive/huadeng-roles-20261220/interactions.md#j29) | 入殓师 × 红唇女郎 | `rulianshi-scarlet-woman` |
| [J30](../../records/archive/huadeng-roles-20261220/interactions.md#j30) | 入殓师 × 哈迪寂亚 | `rulianshi-alhadikhia` |
| [J31](../../records/archive/huadeng-roles-20261220/interactions.md#j31) | 入殓师 × 小怪宝 | `rulianshi-lil-monsta` |
| [J32](../../records/archive/huadeng-roles-20261220/interactions.md#j32) | 入殓师 × 痢蛭 | `rulianshi-lleech` |
| [J33](../../records/archive/huadeng-roles-20261220/interactions.md#j33) | 瘟疫医生 × 赶尸人 | `plague-doctor-ganshiren` |
| [J34](../../records/archive/huadeng-roles-20261220/interactions.md#j34) | 瘟疫医生 × 狐媚娘 | `plague-doctor-humeiniang` |
| [J35](../../records/archive/huadeng-roles-20261220/interactions.md#j35) | 瘟疫医生 × 养蛊人 | `plague-doctor-yangguren` |
| [J36](../../records/archive/huadeng-roles-20261220/interactions.md#j36) | 异端分子 × 狐媚娘 | `heretic-humeiniang` |
| [J37](../../records/archive/huadeng-roles-20261220/interactions.md#j37) | 科学怪人 × 悟道者 | `boffin-wudaozhe` |
| [J38](../../records/archive/huadeng-roles-20261220/interactions.md#j38) | 孟婆 × 罂粟种植者 | `mengpo-poppygrower` |
| [J39](../../records/archive/huadeng-roles-20261220/interactions.md#j39) | 孟婆 × 红唇女郎 | `mengpo-scarlet-woman` |
| [J40](../../records/archive/huadeng-roles-20261220/interactions.md#j40) | 蛊雕 × 炼金术士 | `alchemist-gudiao` |
| [J41](../../records/archive/huadeng-roles-20261220/interactions.md#j41) | 蛊雕 × 魔术师 | `gudiao-magician` |
| [J42](../../records/archive/huadeng-roles-20261220/interactions.md#j42) | 蛊雕 × 食人魔 | `gudiao-ogre` |
| [J43](../../records/archive/huadeng-roles-20261220/interactions.md#j43) | 蛊雕 × 瘟疫医生 | `plague-doctor-gudiao` |
| [J44](../../records/archive/huadeng-roles-20261220/interactions.md#j44) | 蛊雕 × 戏子 | `gudiao-xizi` |
| [J45](../../records/archive/huadeng-roles-20261220/interactions.md#j45) | 暴乱 × 打更人 | `riot-dagengren` |
| [J46](../../records/archive/huadeng-roles-20261220/interactions.md#j46) | 暴乱 × 和尚 | `riot-heshang` |
| [J47](../../records/archive/huadeng-roles-20261220/interactions.md#j47) | 暴乱 × 狸猫 | `riot-limao` |
| [J48](../../records/archive/huadeng-roles-20261220/interactions.md#j48) | 暴乱 × 巡察 | `riot-xuncha` |
| [J49](../../records/archive/huadeng-roles-20261220/interactions.md#j49) | 利维坦 × 和尚 | `leviathan-heshang` |
| [J50](../../records/archive/huadeng-roles-20261220/interactions.md#j50) | 利维坦 × 打更人 | `leviathan-dagengren` |
| [J51](../../records/archive/huadeng-roles-20261220/interactions.md#j51) | 利维坦 × 狸猫 | `leviathan-limao` |
| [J52](../../records/archive/huadeng-roles-20261220/interactions.md#j52) | 利维坦 × 巡察 | `leviathan-xuncha` |
| [J53](../../records/archive/huadeng-roles-20261220/interactions.md#j53) | 典狱长 × 召唤师 | `dianyuzhang-summoner` |
| [J54](../../records/archive/huadeng-roles-20261220/interactions.md#j54) | 梼杌 × 红唇女郎 | `taowu-scarlet-woman` |
| [J55](../../records/archive/huadeng-roles-20261220/interactions.md#j55) | 梼杌 × 镜像双子 | `taowu-eviltwin` |
| [J56](../../records/archive/huadeng-roles-20261220/interactions.md#j56) | 梼杌 × 主谋 | `taowu-mastermind` |
| [J57](../../records/archive/huadeng-roles-20261220/interactions.md#j57) | 梼杌 × 街头风琴手 | `taowu-organgrinder` |
| [J58](../../records/archive/huadeng-roles-20261220/interactions.md#j58) | 梼杌 × 提线木偶 | `taowu-marionette` |
| [J59](../../records/archive/huadeng-roles-20261220/interactions.md#j59) | 梼杌 × 帽匠 | `taowu-hatter` |
| [J60](../../records/archive/huadeng-roles-20261220/interactions.md#j60) | 梼杌 × 麻脸巫婆 | `taowu-pithag` |
| [J61](../../records/archive/huadeng-roles-20261220/interactions.md#j61) | 梼杌 × 工程师 | `taowu-engineer` |
| [J62](../../records/archive/huadeng-roles-20261220/interactions.md#j62) | 梼杌 × 舞蛇人 | `taowu-snakecharmer` |
| [J63](../../records/archive/huadeng-roles-20261220/interactions.md#j63) | 梼杌 × 理发师 | `taowu-barber` |
| [J64](../../records/archive/huadeng-roles-20261220/interactions.md#j64) | 痢蛭 × 半仙 | `lleech-banxian` |
| [J65](../../records/archive/huadeng-roles-20261220/interactions.md#j65) | 痢蛭 × 使节 | `lleech-shijie` |
| [J66](../../records/archive/huadeng-roles-20261220/interactions.md#j66) | 痢蛭 × 掮客 | `lleech-qianke` |
| [J67](../../records/archive/huadeng-roles-20261220/interactions.md#j67) | 姑获鸟 × 驱魔人 | `guhuoniao-exorcist` |
| [J68](../../records/archive/huadeng-roles-20261220/interactions.md#j68) | 姑获鸟 × 主谋 | `guhuoniao-mastermind` |
| [J69](../../records/archive/huadeng-roles-20261220/interactions.md#j69) | 姑获鸟 × 镜像双子 | `guhuoniao-eviltwin` |
| [J70](../../records/archive/huadeng-roles-20261220/interactions.md#j70) | 姑获鸟 × 哥布林 | `guhuoniao-goblin` |
| [J71](../../records/archive/huadeng-roles-20261220/interactions.md#j71) | 姑获鸟 × 精神病患者 | `guhuoniao-psychopath` |
| [J72](../../records/archive/huadeng-roles-20261220/interactions.md#j72) | 姑获鸟 × 提线木偶 | `guhuoniao-marionette` |
| [J73](../../records/archive/huadeng-roles-20261220/interactions.md#j73) | 姑获鸟 × 维齐尔 | `guhuoniao-vizier` |
| [J74](../../records/archive/huadeng-roles-20261220/interactions.md#j74) | 姑获鸟 × 召唤师 | `guhuoniao-summoner` |
| [J75](../../records/archive/huadeng-roles-20261220/interactions.md#j75) | 姑获鸟 × 亡魂 | `guhuoniao-wraith` |

## 5. 如何复核覆盖

[首批 122 条房间矩阵](../../records/archive/jinx-interactions-20261214-192049/real-room-20261218.md)记录 2026-12-18 的分视角复核，74 条修后复测，48 条原本达标。`jinx-2026-12-18.4` 将第 2、3、63 条转为自动，不重复计数。华灯按共用机制验证，[19 角色与 12 对](../../records/archive/huadeng-roles-20261220/implementation-b01-b05.md)、[19 角色与 14 对](../../records/archive/huadeng-roles-20261220/implementation-b06-b10.md)、[9 角色与 48 对](../../records/archive/huadeng-roles-20261220/implementation-b11-b13.md)合计 74 对，不能据此宣称逐对跑完多人整局。

变更时先对照描述、注册顺序及版本，再准备“只在剧本、实际同场、触发成功、条件缺一”四类输入。涉及能力来源时加入借用、模拟、醉毒恢复、换角再换回及死亡后的保留。分别查主持真相、操作者原选、接收者实收、其他玩家与旁观者、重连和复盘。参考[注册检查](../../../packages/characters/test/huadeng-b13.test.ts)、[能力组合回归](../../../packages/characters/test/interaction-migrations.test.ts)和[交互验收标准](../../design/ui/role-interaction-standard.md)。
