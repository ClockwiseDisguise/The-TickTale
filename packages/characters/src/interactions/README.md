# 相克策略：按角色归属分类

当前版本 `jinx-2026-12-28.1` 收录 198 条，全部按 `automatic` 注册。数学家按实收信息和攻击声明判定失常，食人族沿用杂耍艺人猜测时的正确数。记录不全、结果有歧义或需要选择实际告知时，仍由说书人裁定。魔术师与炼金术士猜测幽魂时，按声明来源记录当夜的选人限制。暴乱与利维坦复用夜间选人流程，按每项相克分别排除旧目标。前 122 条详见[逐条房间实测](../../../../docs/records/archive/jinx-interactions-20261214-192049/real-room-20261218.md)。

华灯前五批新增 12 条，统一从 [huadeng.ts](huadeng.ts) 注册。选角时按剧本匹配，引路人、入殓师等角色在结算时读取相应条件。参见[华灯相克索引](../../../../docs/records/archive/huadeng-roles-20261220/interactions.md)和[本阶段验证记录](../../../../docs/records/archive/huadeng-roles-20261220/implementation-b01-b05.md)。

华灯第六至十批新增 14 条。[蛊雕登记与六项提名胜因](huadeng-later.ts)共用查询时点。炼金术士公开猜测、瘟疫医生转授、异端分子互斥分别沿用各自的策略。具体场景及边界见[第六至十批验证记录](../../../../docs/records/archive/huadeng-roles-20261220/implementation-b06-b10.md)。

华灯第十一至十三批新增 48 条。[后三批策略](huadeng-final.ts)接入戏子、梼杌、狸猫、孟婆、姑获鸟与村夫相关规则。悟道者与数学家、科学怪人的条款在原有策略目录注册。详见[后三批验证和边界](../../../../docs/records/archive/huadeng-roles-20261220/implementation-b11-b13.md)。

[无神论者](../atheist/nomination.ts)补齐华灯 J17 和暴乱相克。戏子不会反转 `storyteller-executed`。暴乱期间提名说书人仍须投票，未通过则说书人继续提名。

## 早期目录和分批接入记录

下文保留各批次当时的目录与支持状态，当前状态以 [official.json](../../../content/interaction-rules/official.json) 和注册表为准。

分类依据：[官网 Djinn 相克清单](https://wiki.bloodontheclocktower.com/Djinn)，核对日期为 2026-12-07。以清单中角色组合的首位角色作为本仓库的归属目录，文件名使用另一方角色的英文名称。例如数学家相关的侍女、酒鬼、疯子条款统一放入 `mathematician/`。

官网角色页的 Related Jinxes 可以从双方查到同一组合。本仓库每组规则只保留一份实现，按 Djinn 清单的归属集中维护，避免从双方目录重复注册。

```text
interactions/
├── index.ts                    # 汇总各角色规则组，创建唯一官方注册表
├── mathematician/
│   ├── index.ts
│   ├── chambermaid.ts
│   ├── drunk.ts
│   └── lunatic.ts
├── recluse/
│   ├── index.ts
│   └── sage.ts
├── mastermind/
│   ├── index.ts
│   └── vigormortis.ts
├── pit-hag/
│   ├── index.ts
│   └── goon.ts
├── scarlet-woman/
│   ├── index.ts
│   └── fang-gu.ts
├── plague-doctor/              # unsupported：等待能力授予与对手角色
│   ├── index.ts
│   ├── fearmonger.ts
│   └── goblin.ts
├── vizier/                     # unsupported：等待维齐尔及公告／立即处决策略
│   ├── index.ts
│   ├── fearmonger.ts
│   └── alsaahir.ts
├── leviathan/                  # unsupported：等待非致死能力触发与对手角色
│   ├── index.ts
│   ├── farmer.ts
│   └── king.ts
├── riot/                       # unsupported：等待非致死能力触发与对手角色
│   ├── index.ts
│   ├── farmer.ts
│   └── king.ts
├── cerenovus/
│   ├── index.ts
│   └── goblin.ts
├── cannibal/                   # unsupported：等待食人族与首日历史继承
│   ├── index.ts
│   └── princess.ts
├── al-hadikhia/                # unsupported：等待哈迪寂亚与批次死亡／复活
│   ├── index.ts
│   └── princess.ts
├── alchemist/                  # unsupported：寡妇能力替换与公开猜测
│   ├── index.ts
│   └── widow.ts
├── heretic/                    # unsupported：寡妇互斥入场
│   ├── index.ts
│   └── widow.ts
├── magician/
│   ├── index.ts
│   ├── legion.ts               # unsupported
│   ├── marionette.ts           # unsupported
│   ├── spy.ts                  # automatic：移除恶魔／魔术师角色标记
│   ├── vizier.ts               # unsupported
│   ├── widow.ts                # automatic：移除恶魔／魔术师角色标记
│   └── wraith.ts               # unsupported
├── lil-monsta/                 # unsupported：小怪宝照看者选择
│   ├── index.ts
│   ├── magician.ts
│   └── poppy-grower.ts
├── spy/
│   ├── index.ts
│   └── poppy-grower.ts         # automatic：禁止查看魔典
├── summoner/                   # unsupported：召唤目标选择
│   ├── index.ts
│   └── poppy-grower.ts
└── widow/
    ├── index.ts
    ├── damsel.ts               # unsupported
    └── poppy-grower.ts         # automatic：禁止查看魔典
```

每个角色目录的 `index.ts` 导出该角色的只读规则数组，根 `index.ts` 统一注册。新增条款时，在官网归属角色的目录下添加另一方角色文件，加入该目录的规则数组；新增归属角色时再接入根入口。

目录使用角色英文名称的 kebab-case，与规则 ID、引擎角色 ID 分开：例如目录 `pit-hag/` 对应引擎角色 `pithag`，文件 `fang-gu.ts` 对应角色 `fanggu`。目录调整不改变既有规则 ID、参与角色 ID、版本、公开资料或结算行为。

公开条款仍由 `@ticktale/content/interaction-rules` 提供，通用分发机制仍位于 `core/src/interactions/`。目录归属只负责组织源码，不参与运行时规则匹配。

该批次当时共 19 个归属目录、32 条规则：10 条 `automatic`、2 条 `assisted`、20 条 `unsupported`。空 `hooks` 表示尚无结算实现；它们进入同一个注册表，由现有通用开局检查拒绝包含完整组合的剧本。仅补上对手角色插件不会自动解除限制。哥布林／国王／唱诗男孩批次的实施与调用链见[三角色后端报告](../../../../docs/records/archive/experimental-roles-jinx-20261204/07-goblin-king-choirboy-backend-20261206.md)。

寡妇／罂粟种植者／魔术师批次依据 [Djinn 3669](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669)、[寡妇 3616](https://wiki.bloodontheclocktower.com/index.php?title=Widow&oldid=3616)、[罂粟种植者 3550](https://wiki.bloodontheclocktower.com/index.php?title=Poppy_Grower&oldid=3550) 和[魔术师 3556](https://wiki.bloodontheclocktower.com/index.php?title=Magician&oldid=3556) 新增 14 条相克，覆盖各角色页组合并去重。4 条自动魔典规则经 `grimoireProjection` 注册表统一分发，按查看能力 `abilityRole` 匹配间谍／寡妇，也适用于实际借用能力的查看者。保护源经通用 `abilityProviders` 查询，健康存活时生效；魔术师隐藏所有恶魔、实际魔术师和实际魔术师能力宿主的角色、认知角色与阵营字段，罂粟种植者直接拒绝投影。`grimoire-protection.ts` 只复用两组条款的投影策略，不另行注册规则。

其余 10 条保留 `unsupported`：炼金术士／寡妇、异端分子／寡妇、魔术师／军团、魔术师／提线木偶、魔术师／维齐尔、魔术师／怨魂、小怪宝／魔术师、小怪宝／罂粟种植者、召唤师／罂粟种植者、寡妇／落难少女。官方页面未列罂粟种植者／食人族独立相克，不创建条目。详细范围见[本批后端报告](../../../../docs/records/archive/experimental-roles-jinx-20261204/12-widow-poppy-magician-backend-20261207.md)。

Alsaahir／公主／鹰身女妖批次按 [Djinn 固定修订 3669](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) 新增三条 `unsupported`：维齐尔／Alsaahir 不公开宣布维齐尔在场；食人族须今天提名公主且公主被处决并因此死亡，才阻止当夜恶魔击杀；公主首日提名并处决玩家后，当夜无人因哈迪寂亚能力死亡。三名对手角色均未实现，描述不代表可执行策略。鹰身女妖页面未列独立正式相克，不创建空目录。角色固定修订分别为 [3588](https://wiki.bloodontheclocktower.com/index.php?title=Alsaahir&oldid=3588)、[3684](https://wiki.bloodontheclocktower.com/index.php?title=Princess&oldid=3684)、[3629](https://wiki.bloodontheclocktower.com/index.php?title=Harpy&oldid=3629)，本批边界见[实施报告](../../../../docs/records/archive/experimental-roles-jinx-20261204/09-alsaahir-princess-harpy-backend-20261206.md)。

A 组中，农夫和恐惧之灵各关联两条官网相克；其余 12 个角色本次未查到正式条款，不建立空目录，也不把醉毒、涡流等普通交互另造为相克。完整 14 角色核对表、固定来源与后续接入条件见 [A 组相克补核报告](../../../../docs/records/archive/experimental-roles-jinx-20261204/06-a-jinx-coverage-20261206.md)。
