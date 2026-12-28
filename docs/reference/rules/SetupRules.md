# 开局校验与角色配置

一张可开局的配置要同时回答三个问题。当前剧本能否容纳这批玩家，实际座位能否组成合法角色表，各角色要求的附加选择是否齐全。验证对象是**本次发牌前的真实配置**。局中换角、死亡、继任不会重新套用制袋配比。

[剧本和人数规划](scripts.md) · [发牌与夜序](CharacterSkills.md) · [角色开发](../../guides/development/character-development.md) · [相克限制](interactions.md)

## 1. 谁维护配置

| 数据 | 生产者与可见范围 | 判断方法 |
| --- | --- | --- |
| `setup` | 房间成员可读。包括剧本、座位数、时间、投递延迟、AI 发言参数和 `readiness` | 仅表达服务端当前准备状态，不含真实预设 |
| `configuration` | `getConfiguration` 要求真人说书人权限。包括按座位的预设、候选、`distribution`、`pendingChoices` 和 `setupIssues` | 读取的是房间侧配置。浏览器编辑时按本地草稿另外生成预览 |
| `readiness` | `scriptSelected`、`seatCountInRange`、`allSeatsOccupied`、`allSeatsPreset`、`assignmentValid`、`canStart` | 真人房的服务端 `assignmentValid` 容许仅缺 `setup-choice-required`，`canStart` 还要求待选项清空并通过完整校验。本地检查直接用校验的 `ok`。AI 房把预设和指派两项视为满足，前三项决定能否尝试启动 |
| `game.start.configuration` | 真人说书人一次上传完整配置。AI 说书人房由房主发起且省略此字段 | 不能把包含提示、候选和诊断的展示 DTO 回传给严格的启动 schema |

[准备期 DTO](../../../packages/protocol/src/dto/preparation.ts)与[命令定义](../../../packages/protocol/src/dto/game.ts)分别约束字段和外层请求。下例为真人房六人暗流配置的 `configuration`，示例剧本只列出演示所需的角色子集，作为自定义剧本提交。酒鬼占外来者名额，认知的洗衣妇不占第二个座位。

```json
{
  "seatCount": 6,
  "script": {
    "id": "demo-six",
    "name": "六人认知示例",
    "minPlayers": 6,
    "maxPlayers": 6,
    "roles": ["chef", "empath", "soldier", "washerwoman", "drunk", "poisoner", "imp"]
  },
  "times": { "night": 45, "chat": 300, "nomination": 30, "debate": 180, "vote": 5 },
  "rolePresets": [
    { "seat": 1, "role": "chef" },
    { "seat": 2, "role": "empath" },
    { "seat": 3, "role": "soldier" },
    { "seat": 4, "role": "drunk", "choices": { "disguise": "washerwoman" } },
    { "seat": 5, "role": "poisoner" },
    { "seat": 6, "role": "imp" }
  ]
}
```

时间单位为秒。`night` 15–120，`chat` 60–600，`nomination` 10–120，`debate` 15–180，`vote` 5–30。投递延迟、AI 发言节奏和常规行动确认沿用各自的房间设置，不能塞入这个对象。启用 AI 说书人或补入 AI 玩家时还要检查操作者与房主的注册身份以及对应账号的模型可用性。

## 2. 基础人数与配比

[基础配比表](../../../packages/core/src/rules/setup-composition.ts)按非旅行者人数索引。`baseSetupComposition` 对非安全整数和表外人数返回 `null`。房间协议可表达 20 个座位，不扩展下表。

| 人数 | 镇民 | 外来者 | 爪牙 | 恶魔 |
| ---: | ---: | ---: | ---: | ---: |
| 5 | 3 | 0 | 1 | 1 |
| 6 | 3 | 1 | 1 | 1 |
| 7 | 5 | 0 | 1 | 1 |
| 8 | 5 | 1 | 1 | 1 |
| 9 | 5 | 2 | 1 | 1 |
| 10 | 7 | 0 | 2 | 1 |
| 11 | 7 | 1 | 2 | 1 |
| 12 | 7 | 2 | 2 | 1 |
| 13 | 9 | 0 | 3 | 1 |
| 14 | 9 | 1 | 3 | 1 |
| 15 | 9 | 2 | 3 | 1 |

[结构校验](../../../packages/core/src/rules/setup.ts)与[内核校验](../../../packages/core/src/rules/game-setup.ts)共享 `validateSetupKernel`，入口的假设不同。

- `validateSetup({ script, seats, setupChoices, outsiderChoices }, { registry })` 检查剧本非空、ID 格式、范围和指派。按角色类型构造初始阵营，关闭显式阵营校验，允许候选池含未注册 ID，但实际座位必须有有效插件。此入口拒绝旅行者、传奇及虚拟角色入座。`expectedOptions` 列出可行配比，只有一个时 `expected` 才非空。`actual` 是真实四类人数。`assertValidSetup` 失败抛 `SetupError`。
- `validateGameSetup({ players, scriptRoles, ... }, registry)` 接收显式阵营，严格检查剧本注册与开局阵营。可容纳旅行者但不计入基础人数，传奇与虚拟角色不能占座。`expected` 本身是数组。`assertGameSetup` 失败抛 `GameSetupError`。调用方另验剧本人数范围。
- 房间还检查编号覆盖 `1..seatCount`、每席有人且各一份预设。内核本身要求座号为互异正安全整数，按座号排序后判断环形相邻。不能只调用内核代替鉴权和占座检查。

## 3. 从角色表推导许可配比

依据[角色声明](../../../packages/core/src/plugin/character-plugin.ts)和[设置规则解释器](../../../packages/core/src/rules/setup-character-rules.ts)。下表和下一节按功能覆盖初始化时机以外的设置声明，角色可能跨行。其余角色的资料、被动效果、首夜提问不自动形成制袋条件。[设置辅助常量](../../../packages/characters/src/setup-modifiers.ts)只是一部分插件复用的输入，不能按其中的键统计上线角色。

1. 从剧本内**实际入座**的角色出发，合并 `dynamic(view, choices)` 返回的修饰，静态与动态 `extraRoles` 取并集。按角色 ID 去重，沿已入座的依赖继续展开。两个不合法的场外角色不能互相担保。相克的 `setupAllowed` 另以实际候选视图检查。
2. 常规配比从基础爪牙数叠加 `minionDelta`，按 `noStartingDemon` 决定是否先把恶魔数置零。必带角色按不同 ID 为各类型建立下限，要求真有其人。人数调整和类型下限要一起满足。
3. 固定和已选外来者增量求和后，与零及必带外来者下限取最大。存在 `'any'` 时枚举 0 至总人数，仍检查其他选择与最终下限。剩余席位给镇民。去掉负数、非安全整数或低于必带人数的方案。`actual` 必须逐类命中一个可行方案。
4. 默认同一角色仅能分配一席。`maxInstances`、允许重复的整体替换规则和局中能力限制各有自己的检查位置。公开剧本的角色 ID 仍须唯一。

| 规则 | 当前角色和边界 |
| --- | --- |
| 固定外来者变化 | 男爵 +2，方古、穷奇、饕餮各 +1，亡骨魔、赶尸人各 −1。固定量不用另交选项 |
| 多选一 | 气球驾驶员 `[0, 1]`，教父 `[-1, 1]`，隐士 `[0, -1]`。用对应座位的 `outsiderAdjustment` 提交整数，零是有效值。教父没有零选项 |
| 任意外来者 | 无神论者、限、堤丰之首及卡扎力声明 `'any'`。卡扎力走专用预设置分支。`'any'` 不要求填一个增量数 |
| 无神论者 | `no-evil-characters` 仅看开局的真实角色。由镇民和外来者补足全部座位，保留必带角色和附加选择。不得分配爪牙、恶魔或邪恶阵营，不引入虚拟恶魔、不预留爪牙，赏金猎人不指定转邪。卡扎力指派爪牙和戏子整体替换与这份配置互斥。剧本中列有无神论者或酒鬼认作无神论者时，仍以真实发牌决定配比 |
| 必带 | 巡山人要求落难少女，唱诗男孩要求国王。六人局已有落难少女就已满足该类一人下限，无须再增一名外来者。内核允许由活动依赖引入已注册的剧本外角色，手选候选仍从剧本过滤 |
| 额外副本 | 村夫最多三席。多枚时谁醉酒由角色初始化处理。戏子声明上限 20，仍服从总人数 |
| 赏金猎人 | `one-evil-townsfolk` 不改变类型名额。普通局进入首夜后，说书人在其他角色初始化前指定一名真实镇民转邪，可选赏金猎人本人。仅向该席更新阵营，保留认知角色。引擎调用方若已显式提供邪恶镇民，则不重复指定。严格入口仍检查恰一名邪恶镇民 |
| 提线木偶 | 普通局用 `demon-neighbor` 检查是否与恶魔直接相邻，首尾相连。无起始恶魔且允许延后定位时，可以预留名额，等恶魔确定后再指定邻座 |
| 堤丰之首 | +1 爪牙，`evil-contiguous-demon-interior` 要求左右两座都可计入邪恶连续段，段内包含全部恶魔和爪牙。可跨首尾，恶魔不能在端点。解释器也接受显式邪恶阵营作为连接点，结构入口按类型推初始阵营 |
| 召唤师 | 无起始恶魔、延后邻座要求，仍占爪牙名额。召唤时点由插件及相克决定 |
| 小怪宝 | 虚拟恶魔，不给玩家发此牌。仅当实际恶魔数为零且无其他活动的无起始恶魔修饰时，尝试匹配剧本中的虚拟方案。按无恶魔、+1 爪牙与真实配比比对。唯一命中写入 `virtualRoles`，多重命中报冲突，运行时由 0 号位承载 |
| 军团 | `majority-self` 要求严格超过非旅行者的一半，其他席只能是镇民或外来者。六人至少四军团。与数值调整或任意外来者修饰叠加报冲突，不能先套标准爪牙数再替换 |
| 卡扎力 | `deferredMinionSetup` 初牌为 1 恶魔、0 爪牙，其余任意镇民和外来者。剧本须有不少于基础爪牙数的不同有效爪牙。此分支不以普通角色的配比、必带、邻座和赏金猎人转邪要求约束初牌。仍检查角色合法性、上限和适用的选择 |
| 戏子 | `replace-good-with-self` 允许全善良位已是戏子的方案在满足下限时取零外来者。建局时把善良镇民、外来者换成戏子。与赏金猎人同场时，在替换前保留一名非戏子镇民为邪恶，未显式给定时随机选取。另查同场及仅开局互斥，见[相克契约](interactions.md) |

整体配比规则 `no-evil-characters`、`replace-minions-with-self`、`majority-self` 不能叠加。暴乱开局保留爪牙，第三夜才发生转化。

## 4. 附加选择与动态修饰

`SetupCandidateView` 含 `scriptRoles`、`seats`、`registry`。`setupRequirements` 先用 `applies(view)` 过滤。通过过滤的要求由 `id`、`kind`、`prompt`、`candidates(view)` 和可选的 `optional: true` 描述。`rolePresets[].choices` 是以要求 ID 为键的字符串记录。`kind: 'seat'` 使用十进制座号字符串。展示 DTO 仅对座位题传 `kind: 'seat'`，角色题省略该字段。

| 声明者 | 键 | 可接受的值 |
| --- | --- | --- |
| 酒鬼 | `disguise` | 剧本中已注册的镇民，优先全体不在场镇民。只有该集合为空时才退回全部可用镇民 |
| 疯子 | `disguise` | 剧本与插件支持的 `imp`、`pukka`、`zombuul`、`shabaloth`、`po`、`ojo`、`taowu` 的交集 |
| 提线木偶 | `disguise` | 按座位预设时选择剧本内不在场的镇民或外来者。认作巡山人时引入落难少女，认作气球驾驶员时还要从 `[0, 1]` 选择外来者调整。预留名额时无需选择 |
| 悟道者 | `disguise` | 剧本内不在场的非虚拟外来者，排除酒鬼与疯子 |
| 炼金术士 | `ability` | 可选，按[配方策略](../../../packages/characters/src/interactions/alchemist/ability-policy.ts)筛选剧本内爪牙。间谍、寡妇、幽魂、蛊雕、提线木偶、街头风琴手须在场，主谋须不在场。可选中配方不保证直接取得原能力 |

无起始恶魔且允许延后定位的剧本中，说书人可选择「提线木偶 → 预留」。私有配置记录 `reservedMinion: 'marionette'`，相应配比少发一张爪牙、多发一张镇民。发牌时每人都拿到自己的真实角色。小怪宝首次确定照看者或召唤师创造恶魔后，只有一名符合条件的善良邻座时自动指定，有两名时由说书人选择。提线木偶保留原有认知，之后更换照看者不会重新指定。旧档的占座预设仍可读取，发牌期间临时换角只确定认知，解谜大师等角色的技能留到首夜处理。

炼金术士仅预选会改变初始牌袋的配方，由 `preparationCandidates` 筛选声明了 `outsiderDelta` 或 `noStartingDemon` 的爪牙。其他配方留到首夜选择，准备页和随机发牌都不会代选。已有对局按完整的 `candidates` 校验旧配方。

- 省略可选项时跳过该项。已提交的可选值照常验证。空候选报 `unsatisfiable-setup-requirement`，缺少必填值报 `setup-choice-required`，越界值、未声明或已失效的键、无对应座位的选择报 `invalid-setup-choice`。候选函数抛错或不返回数组按声明错误处理。
- `outsiderAdjustment` 与 `choices` 同级。`outsiderChoicesFromPresets` 按座位构造数值 Map。普通分支只接受当前声明数组中的数，固定修饰不应携带该字段。缺选时即使能展示多种配比，校验仍失败。
- 直接调用内核时完全省略 `setupChoices` 会跳过该组要求检查，允许插件自行提问。房间总会传 Map，即使其中没有任何条目。构造测试必须选择与被测入口相同的方式。

## 5. 编辑、随机与重算

[本地草稿](../../../apps/web/src/features/game/preparation/draft.ts)按房间 ID、创建时间和账号隔离在标签页 `sessionStorage`，缓存失效或禁用时仍可在内存编辑。普通模式按稳定 `seatIds` 迁移，线下代录优先跟随成员账号。删除座位时清除该席预设，同时重映射其他人的座位型答案，已无对应席位就删除答案。主动换剧本清空预设，换角色、名单或候选变化后剔除失效选择。

[编辑检查](../../../apps/web/src/features/game/preparation/rules.ts)临时释放被编辑席，再看其余座位的副本、相克与可确定的类型上限。未完成的布局可以继续调整。待选的外来者修饰按总增量合并，保留各座赋值，优先取目标外来者人数最接近当前实际数的方案。提交时从检查结果去除候选和提示，保留落到每席的具体数值。

[随机生成器](../../../packages/core/src/rules/random-setup.ts)由浏览器和房间共用，随机源由宿主注入。先取 `poolPlans`，打乱计划与池内候选，合并固定角色和依赖，再洗牌分座。按整表生成每席要求，保留计划已经固定的值，只为剩余必选项抽取候选。每个计划至多尝试 64 次，每次都带两张 Map 做完整校验。穷尽返回 `null`，房间转为 `invalid-game-setup`。邻座、相克等条件可能在抽样后才失败。

普通修饰角色超过 10 个时停止一般子集搜索，仍可能有军团、戏子、卡扎力专用方案。动态选择和修饰变体的展开另有 4096 项保护。自动规划找不到组合不能证明每一种手动座位表都非法。剧本人数上限还考虑场外伪装，见[剧本可行性](scripts.md)。

## 6. 正式提交、发牌与失败恢复

1. [房间开局](../../../packages/room/src/manager/game.ts)在房间操作内验证控制权、当前大厅与会话。真人配置的座位数须等于当前值，预设条数、去重座号和范围须全符。AI 房带完整配置直接报 `forbidden`，服务端从当前剧本生成预设。
2. [startSeats](../../../packages/room/src/preparation.ts)检查剧本、人数、空座、缺牌和最终配比。诊断摘要最多取前三项并限制长度，详细定位可在主持侧查 `setupIssues`。缺人先补座，`team-count-mismatch` 对照类型差额，`missing-extra-role` 补依赖，`seat-topology` 或 `demon-neighbor-required` 调整座次，`setup-interaction-conflict` 检查实际互斥。
3. 在副本上创建会话，以旧版本为条件保存 `playing`。版本竞争失败关闭候选会话并重新读取房间。注册后先接玩家控制器再启动引擎，以便有人接收首个决策。命令被受理与成功发牌是两个时点。
4. [引擎启动](../../../packages/core/src/engine/game-engine.ts)重做结构校验，保存剧本相克快照并拦截命中的 `unsupported`。按真实座位建状态，`onDealt` 仅交付本席认知。发牌期只按初始化契约询问身份。普通 `beforeFirstNight` 初始化在进入首夜后完成，`firstNight` 的其他处理留给角色夜间流程。
5. 卡扎力先发临时身份，再运行 `onPreSetup`。清掉已换角座位的旧选择，重计初始外来者，按最终角色重新处理身份，只对认知变化者补发。该步骤不占固定首夜槽。
6. 注册后启动异常时回收会话，[rollbackStart](../../../packages/room/src/manager/lifecycle.ts)只在存储仍是本次 `playing` 且版本一致时尝试回退并通知。回退失败保留原始异常。先核对版本、房间状态与会话是否存在，再决定是否重新提交，不能用旧草稿覆盖更新的房间。

完整配置、候选缺口、收件人与真实配比仅供授权排障。玩家只能据实收身份行动，旁观或重连不得从诊断、公共准备状态或相克提示还原隐藏选择。
