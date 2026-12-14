# 相克规则的双端交互评估

2026 年 12 月 14 日 · 对照提交 `dc0cf89e` · 规则版本 `jinx-2026-12-09.2`

以下为实施前的评估。参见[五批优化方案](./plan.md)与[实际改动和验证](./results.md)。

## 范围与结论

从仓库 `packages/content/interaction-rules/official.json` 读取 122 条。加载 132 个角色及运行时相克注册表，逐条核对编号、参与角色和支持标记。完整角色列表能匹配 113 条，另 9 条涉及尚未注册的暴乱、幽魂、狂热者。数字以本仓库的版本为准。

原提纲的五个维度有用。同一对角色经常同时影响操作、信息、结算。把提纲中的组合逐一展开，每类分别有 27、17、11、31、31 条，共 117 次，去重后 112 条。维齐尔与恐惧之灵、食人魔与陌客、炼金术士与间谍、寡妇、街头风琴手分别跨类。漏列了麻脸巫婆与政客，见编号 85。

本表按前端最先需要解决的问题分配主类，每条仅计一次，原分类编号保留交叉关系。数字是建议的分工口径。操作流程变化包含换人操作、少选一步和既有表单的延伸，无须为每条另做卡片。

| 主类 | 数量 | 关注点 |
|---|---:|---|
| 操作流程变化 | 32 | 谁来选、选什么、何时选择或是否需要额外裁定。优先复用现有控件。 |
| 信息可见与通知 | 15 | 核对信息的接收者、内容和时机。隐藏的公告不应留下可推断身份的提示。 |
| 身份认知与失常判断 | 11 | 检查本次查询的结果、候选差异和可用证据，保留独立的身份认知机制。 |
| 设置与候选限制 | 26 | 共同出现在剧本中不代表必须同时入场。公开列表不得反向透露隐藏角色。 |
| 自动结算与胜负 | 29 | 后端决定实际结果。只有相克确实改变这次行动的结果或可选分支，才向有权知晓的人解释。 |
| 暂不支持 | 9 | 以下九条保留在目录中，等相关角色接入后重新评估。 |

自动 110 条，辅助 3 条，暂不支持 9 条。这是目录的处理标记。自动规则也可能要求真人作决定。数学家与提线木偶标为自动，在缺少可比较的信息时，后端仍可提供需人工核对的证据。

## 本地房间复现

使用正式角色注册表、房间会话、服务端视图和前端组件。以下证据只覆盖列出的分支。其余条目的建议用于后续验收，未逐条完整走局。

1. **炼金术士与间谍、寡妇**。五人局分别让炼金术士取得这两种配方。贞洁者触发提名者被处决后，炼金术士存活，房间进入 `complete`，两次提交公开猜测均收到“当前阶段不能提交声明”。当前配置只允许聊天和提名，前端也缺少对应猜测入口。先把机会绑定到当次处决并在入夜前关闭，再接入目标选择、公开回执及当夜强制选择。另测正常投票处决、处决免死、连续处决、放弃、重连和多目标恶魔。根据[炼金术士规则](https://wiki.bloodontheclocktower.com/Alchemist)，猜测者和被猜者均须存活。
2. **瘟疫医生与红唇女郎**。六人局，场上爪牙为刺客，红唇女郎只在剧本中。瘟疫医生死亡后，说书人看到了 `scarlet-woman`，刺客收到“你得知红唇女郎在场”。应告知“你获得了红唇女郎的能力。”实际授予与角色在场应使用不同的消息。恐惧之灵、哥布林、间谍复用同一路径，建议一并核对。[瘟疫医生规则](https://wiki.bloodontheclocktower.com/Plague_Doctor)
3. **猎手与痢蛭**。两局均由 5 号痢蛭选择 3 号僧侣为宿主。猎手射 3 号时宿主和痢蛭死亡，射 2 号士兵时两人均存活。两次审核均显示“当前行动不受任何特殊效果影响”。建议只在宿主条件改变本次命中判定时，私下说明“3 号是痢蛭的宿主，猎手这次能命中。”仍用“驳回／确认射击”。只有不同认知确实导致不同结果时才提供成功和失败分支。[痢蛭规则](https://wiki.bloodontheclocktower.com/Lleech)
4. **利维坦与四个夜间条款**。五人局，农夫、守鸦人在场，报丧女妖、贤者只在剧本中。第二夜出现四次选择，其中三次提示相同。逐次选同一名普通玩家后，确认区分别并列展示该玩家与对应的相克角色，可能让人误以为这是目标身份。界面须区分适用条款与所选目标。按[利维坦规则](https://wiki.bloodontheclocktower.com/Leviathan)，守鸦人只要求存活，另外三条要求存活且善良。命中报丧女妖会死亡并获得能力，其余三者使用能力但不因此死亡。多条共存时是否共用一次选择和历史记录，需要独立确认。不能用真实阵营筛选公开候选或通过失败重选泄密。

## 开发和验收顺序

- 先处理处决后无法行动、授予通知错误、命中解释缺失，再确认多条利维坦共存的选择口径。
- 然后检查魔典遮挡、互认、私信、重连与历史回看。确认说书人私有依据不会投影给其他玩家。
- 再处理召唤师、小怪宝、换角和说书人接管。最后回归准备候选、投票、处决、死亡和胜负。
- 每条至少对照同剧本未触发、触发但无差异、改变实际结果、必须由人裁定这四种情况中适用的分支。静态说明放在剧本页，操作要求放在引导，选择区只呈现对象与输入。没有额外影响时用通用文案。后台能自动决定就不加裁定按钮。
- 现有五个专项测试文件共 115 项通过，涉及注册表、数学家、利维坦、魔典相关规则与角色联动。测试数量不代表逐条覆盖。

## 逐条评估

编号采用仓库 JSON 的顺序。原类 1 至 5 对应原提纲的额外决策、信息、身份登记、配置限制和结算。链接指向仓库记录的规则出处，未逐页复核官网所有历史版本。角色名称按当前游戏目录统一。下表“建议核对”表示预期交互或需要验证的条件。

### 1. 操作流程变化 · 32 条

| 编号 | 组合 | 原类 | 目录 | 建议核对 |
|---:|---|---|---|---|
| [8](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 恐惧之灵 | 1 | 自动 | 明确哪名爪牙得到恐惧之灵能力，私下告知获得能力，保留原身份。 |
| [9](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 哥布林 | 1 | 自动 | 明确接收爪牙。验证本人可使用哥布林声明，旁人不能看到能力来源。 |
| [12](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 利维坦 × 农夫 | 1 | 自动 | **实测 · 多条同夜**　命中农夫时让其发动能力并保留生命。多条同夜规则的步骤需可区分。 |
| [19](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 寡妇 | 1、4 | 自动 | **实测 · 处决后被拒绝**　处决后让存活的炼金术士公开猜一名存活玩家。校验次数、目标、公开时点与当夜恶魔选择。 |
| [27](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 小怪宝 × 魔术师 | 1 | 自动 | 由说书人在爪牙中指定照看者，隐藏原共同选择。与罂粟种植者同在时核对先后。 |
| [28](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 小怪宝 × 罂粟种植者 | 1 | 自动 | 爪牙依次私下回答，首个接手者确定后停止。另测全员拒绝时的后续处理。 |
| [30](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 召唤师 × 罂粟种植者 | 4 | 自动 | 第三夜玩家仅选恶魔角色。说书人另选人，核对罂粟种植者醉毒时的条件和可见性。 |
| [38](https://wiki.bloodontheclocktower.com/Bounty_Hunter) | 赏金猎人 × 哲学家 | 1 | 自动 | 哲学家获得能力时可以额外选择一名镇民变邪恶。保留不选，通知当事人。 |
| [41](https://wiki.bloodontheclocktower.com/Damsel) | 麻脸巫婆 × 落难少女 | 1 | 自动 | 选中落难少女角色后由说书人决定变身者。确认卡区分原选择与最终对象。 |
| [48](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 男爵 | 1 | 自动 | 可选零至两人，再逐人选外来者，显示正在变更的玩家。核对可用角色不足时的处理。 |
| [49](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 炸弹人 | 1 | 自动 | 明确谁变成炸弹人，后续按新身份行动。变角和只获得能力要区分。 |
| [50](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 邪恶双子 | 1 | 自动 | 先选变成邪恶双子的玩家，再处理对立双子。统一中文角色名和私下通知。 |
| [51](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 提线木偶 | 1 | 自动 | 候选限定恶魔的善良邻座，检查变角后的认知身份以及恶魔可见范围。 |
| [52](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 红唇女郎 | 1 | 自动 | **实测 · 授予通知有误**　说书人需要看到中文能力名。接收者应获知自己获得红唇女郎能力，不能据此断言红唇女郎在场。 |
| [53](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 间谍 | 1 | 自动 | 告知接收者获得间谍能力。与魔术师、罂粟种植者并存时重新检查魔典可见性。 |
| [69](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 间谍 | 1、4 | 自动 | **实测 · 处决后被拒绝**　核对处决后猜测、当夜强制选择和次日清理。不能误发间谍魔典，不能把猜测留到下个白天。 |
| [70](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 召唤师 | 4 | 自动 | 处理无恶魔开局、不发伪装、只选角色和行动前死亡判负。身份选择权不能传错人。 |
| [73](https://wiki.bloodontheclocktower.com/Lord_of_Typhon) | 堤丰之首 × 召唤师 | 1 | 自动 | 校验邻座后再处理另一侧成为邪恶爪牙。明确说书人给谁选角色，另测两侧已是爪牙。 |
| [81](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 传教士 × 军团 | 2 | 自动 | 军团保留能力，有意义的决定是是否告知传教士。不要先显示“已失能”。 |
| [82](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 传教士 × 召唤师 | 1 | 自动 | 存活召唤师因传教士失能时交给说书人。恢复后核对是否仍有重复行动。 |
| [92](https://wiki.bloodontheclocktower.com/index.php?title=Banshee&oldid=3582) | 报丧女妖 × 利维坦 | 1 | 自动 | **实测 · 多条同夜**　需选择此前未选过的存活善良玩家。命中报丧女妖会死亡并获得能力，与另外三条区分。 |
| [94](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 工程师 × 召唤师 | 1 | 自动 | 存活召唤师因工程师换角离场后由说书人接手。不要将普通死亡视为离场接管。 |
| [96](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 帽匠 × 召唤师 | 1 | 自动 | 仅创造第二名存活恶魔时才调整当夜死亡。核对重叠来源只出现一次裁定。 |
| [97](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 帽匠 × 小怪宝 | 1 | 自动 | 恶魔选小怪宝后额外选一个爪牙角色。本人只看自己的后续选择。 |
| [98](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 卡扎力 × 召唤师 | 1 | 自动 | 检查召唤前后存活恶魔数量。接管当夜死亡不能重复执行原击杀。 |
| [106](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 守鸦人 | 1 | 自动 | **实测 · 多条同夜**　守鸦人这条只要求存活，不限制善良。命中后开启查验，不让守鸦人死亡。 |
| [107](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 贤者 | 1 | 自动 | **实测 · 多条同夜**　命中贤者时在不死亡的情况下获得信息。若遇陌客，另行处理本次认知。 |
| [111](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 哈迪寂亚 × 主谋 | 1 | 自动 | 先核对哈迪寂亚死于处决、主谋存活，再处理三名善良玩家的生死选择与胜负。 |
| [113](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 军团 × 吟游诗人 | 2 | 自动 | 军团被处决而死后保有能力。是否告知吟游诗人由说书人决定，核对通知对象。 |
| [118](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 召唤师 × 侍臣 | 1 | 自动 | 存活召唤师因侍臣失能时由说书人接管。核对恢复、过期和重复接管。 |
| [119](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 召唤师 × 麻脸巫婆 | 1 | 自动 | 第二名存活恶魔出现后由说书人裁定当夜死亡。核对麻脸巫婆相关的重复触发。 |
| [120](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 召唤师 × 普卡 | 4 | 自动 | 第二夜提前召唤普卡或等到第三夜。放弃提前召唤不消耗第三夜的正常机会。 |

### 2. 信息可见与通知 · 15 条

| 编号 | 组合 | 原类 | 目录 | 建议核对 |
|---:|---|---|---|---|
| [10](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 维齐尔 × 恐惧之灵 | 2、5 | 自动 | 私下告知目标，并在投票后拦截针对该目标的立即处决。核对隔夜换目标。 |
| [11](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 维齐尔 × 戏法师 | 2 | 自动 | 检查剧本含戏法师但实际未入场的对照。公开区不能用“公告已隐藏”暴露身份。 |
| [13](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 利维坦 × 国王 | 5 | 自动 | 至少一人死亡后改变国王获知信息的时机。按实际存活角色生成选项。 |
| [21](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 魔术师 × 军团 | 2 | 自动 | 分组送达各自可见的互认内容。对照组间信息、旁观及历史回看。 |
| [22](https://wiki.bloodontheclocktower.com/Marionette) | 魔术师 × 提线木偶 | 2 | 自动 | 检查恶魔的互认、后续通知与日志。不能从额外标记推断哪位邻座是提线木偶。 |
| [23](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 魔术师 × 间谍 | 2 | 自动 | 魔典只遮指定角色标记。检查可编辑预览、最终发送及重连，其他字段不得反向泄露。 |
| [25](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 魔术师 × 寡妇 | 2 | 自动 | 魔典移除指定标记，同时保留寡妇自己的选人与通知步骤。 |
| [29](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 间谍 × 罂粟种植者 | 2 | 自动 | 核对罂粟种植者能力有效时不发魔典，失效后恢复。不要给间谍多余身份提示。 |
| [32](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 寡妇 × 罂粟种植者 | 2 | 自动 | 禁看魔典不等于跳过寡妇的投毒。验证说书人预览、玩家端和回看权限。 |
| [62](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 食人族 × 管家 | 2 | 自动 | 食人族应私下得知获得管家能力，次夜核对主人选择与投票约束。 |
| [65](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 科学怪人 | 2 | 自动 | 检查炼金术士的回执、额外能力栏、日志和断线重连，均不显示恶魔获得的具体能力。 |
| [83](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 传教士 × 维齐尔 | 2 | 自动 | 维齐尔获知失能，同时保留白天免死。分别核对私信和死亡处理。 |
| [86](https://wiki.bloodontheclocktower.com/index.php?title=Vizier&oldid=3618) | 维齐尔 × 侍臣 | 2 | 自动 | 失能时告知维齐尔，白天仍然免死。检查侍臣影响到期后恢复。 |
| [87](https://wiki.bloodontheclocktower.com/index.php?title=Vizier&oldid=3618) | 维齐尔 × 调查员 | 2 | 自动 | 调查员在剧本即检查公告限制。对照未入场、实际在场、两种隐藏来源同时存在。 |
| [90](https://wiki.bloodontheclocktower.com/index.php?title=Banshee&oldid=3582) | 报丧女妖 × 涡流 | 2 | 自动 | 仅在涡流确实杀死报丧女妖时公开死亡，避免多发公告或泄露死亡来源。 |

### 3. 身份认知与失常判断 · 11 条

| 编号 | 组合 | 原类 | 目录 | 建议核对 |
|---:|---|---|---|---|
| [1](https://wiki.bloodontheclocktower.com/index.php?title=Mathematician&oldid=3365) | 数学家 × 侍女 | 3 | 自动 | 核对本夜稍后是否会醒来。只有改变侍女所得数字时才解释，不能把预计醒来写成已醒来。 |
| [2](https://wiki.bloodontheclocktower.com/index.php?title=Mathematician&oldid=3365) | 数学家 × 酒鬼 | 3 | 辅助 | 只列可能出错的实际信息或失效行为。同一次失常不能重复计数。 |
| [3](https://wiki.bloodontheclocktower.com/index.php?title=Mathematician&oldid=3365) | 数学家 × 疯子 | 3 | 辅助 | 对齐真实恶魔和疯子同夜攻击的目标。核对多次攻击、未选目标和证据不足时的裁定。 |
| [4](https://wiki.bloodontheclocktower.com/index.php?title=Sage&oldid=3346) | 陌客 × 贤者 | 3 | 自动 | 贤者获知的两人组合确实因陌客而变化时才解释。不能向贤者透露陌客是谁。 |
| [35](https://wiki.bloodontheclocktower.com/Ogre) | 食人魔 × 间谍 | 3 | 自动 | 对食人魔固定视为邪恶，不提供无效阵营选项，避免向食人魔泄露间谍。 |
| [36](https://wiki.bloodontheclocktower.com/Ogre) | 食人魔 × 陌客 | 2、3 | 自动 | 先决定本次阵营。只有陌客被视为邪恶时，向食人魔私下说明其阵营。 |
| [44](https://wiki.bloodontheclocktower.com/Marionette) | 数学家 × 提线木偶 | 3 | 自动 | 有前后信息可比较时自动判断。只有不确定是否失常时才需说书人判断。 |
| [63](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 食人族 × 杂耍艺人 | 3 | 辅助 | 追溯杂耍艺人自己首日的猜测及处决记录。只有确需确认时才追问说书人。 |
| [79](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 政客 × 军团 | 3 | 自动 | 对军团投票或其他阵营查询分别核实登记用途，仅影响实际计算时说明。 |
| [80](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 政客 × 维齐尔 | 3 | 自动 | 政客在维齐尔的相关判断中可能视为邪恶，不能全局改写阵营。 |
| [117](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 召唤师 × 钟表匠 | 3 | 自动 | 钟表匠计算距离时把召唤师视为恶魔。只在改变可告知的数字时说明。 |

### 4. 设置与候选限制 · 26 条

| 编号 | 组合 | 原类 | 目录 | 建议核对 |
|---:|---|---|---|---|
| [16](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 洗脑师 × 哥布林 | 4 | 自动 | 哥布林应在可选角色中，不能仅按善良角色过滤。只收录合法选项。 |
| [20](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 异端分子 × 寡妇 | 4 | 自动 | 允许同剧本。校验发牌、换角和能力授予时能否共存，避免泄露在场身份。 |
| [39](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 赏金猎人 × 卡扎力 | 4 | 自动 | 以卡扎力分配完成后的角色判断是否仍需选择邪恶镇民，避免先分配再撤销。 |
| [42](https://wiki.bloodontheclocktower.com/Marionette) | 提线木偶 × 巡山人 | 4 | 自动 | 提线木偶以为自己是巡山人时核对落难少女入袋。不得暴露提线木偶真身。 |
| [43](https://wiki.bloodontheclocktower.com/Marionette) | 提线木偶 × 气球驾驶员 | 4 | 自动 | 允许增加一个外来者，不能强制增加。检查说书人准备页和玩家认知隔离。 |
| [45](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 卡扎力 × 提线木偶 | 4 | 自动 | 先定卡扎力，再验证相邻提线木偶及认知角色。发牌前选人和最终身份分开展示。 |
| [46](https://wiki.bloodontheclocktower.com/Marionette) | 小怪宝 × 提线木偶 | 4 | 自动 | 按最终确定的恶魔核对邻座，避免提前暴露提线木偶。另测照看者候选不足。 |
| [47](https://wiki.bloodontheclocktower.com/Marionette) | 召唤师 × 提线木偶 | 4 | 自动 | 召唤恶魔后再确定邻座，检查候选为空、错误座次和延迟通知。 |
| [56](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 科学怪人 × 酒鬼 | 4 | 自动 | 说书人给恶魔选能力时排除酒鬼，服务端同步拒绝非法选择。 |
| [58](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 科学怪人 × 异端分子 | 4 | 自动 | 排除异端分子能力，核对变角或重新授予后是否仍一致。 |
| [59](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 科学怪人 × 食人魔 | 4 | 自动 | 排除食人魔能力，避免进入没有合法结果的结交步骤。 |
| [60](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 科学怪人 × 政客 | 4 | 自动 | 排除政客能力，检查初始化和重新授予均使用同一约束。 |
| [61](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 科学怪人 × 村夫 | 4 | 自动 | 仅有备用村夫标记时可选。核对最后一个标记被占用后的重新验证。 |
| [66](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 提线木偶 | 4 | 自动 | 验证真实提线木偶在场且炼金术士没有该能力，不把配方当作实际授予。 |
| [67](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 主谋 | 4 | 自动 | 验证真实主谋不在场。炼金术士不能错误获得主谋胜负能力。 |
| [68](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 街头风琴手 | 4、5 | 自动 | 同时核对真实街头风琴手在场及双方清醒条件。双醉由同一时点判定，避免来回切换。 |
| [72](https://wiki.bloodontheclocktower.com/Village_Idiot) | 麻脸巫婆 × 村夫 | 4 | 自动 | 根据剩余村夫标记控制候选。检查变角后需否重定醉酒者及其可见范围。 |
| [74](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 异端分子 × 男爵 | 4 | 自动 | 校验实际入场和男爵配比。不能仅用剧本上两角色共存来判错。 |
| [75](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 异端分子 × 教父 | 4 | 自动 | 同时检查教父配比、实际入场与后续换角。不能阻止将两者写入同一剧本。 |
| [76](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 异端分子 × 痢蛭 | 4 | 自动 | 将互斥检查置于宿主选择前，防止先要求选择再报非法配置。 |
| [77](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 异端分子 × 麻脸巫婆 | 4 | 自动 | 覆盖开局互斥、途中创造和能力授予，客户端不要凭秘密身份提前泄露限制。 |
| [78](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 异端分子 × 间谍 | 4 | 自动 | 先验证入场互斥，再处理魔典。检查换角和额外授予路径。 |
| [93](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 工程师 × 军团 | 4 | 自动 | 开局军团在场要告知工程师并禁用能力。中途创造军团时用最终阵营批量变角。 |
| [95](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 帽匠 × 军团 | 4 | 自动 | 已有军团时帽匠没有能力。中途创造军团要按最终阵营转换，核对多人并发选择。 |
| [99](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 利维坦 × 帽匠 | 4 | 自动 | 第五天后限制通过帽匠创造利维坦，测试第五天与第六天边界。 |
| [100](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 利维坦 × 麻脸巫婆 | 4 | 自动 | 第五天后限制麻脸巫婆创造利维坦，核对夜晚日序和服务端二次校验。 |

### 5. 自动结算与胜负 · 29 条

| 编号 | 组合 | 原类 | 目录 | 建议核对 |
|---:|---|---|---|---|
| [5](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 主谋 × 亡骨魔 | 5 | 自动 | 检查亡骨魔死亡后的主谋能力是否继续有效，勿在清理授予时一并移除。 |
| [6](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 麻脸巫婆 × 莽夫 | 5 | 自动 | 区分被创造时已经邪恶的莽夫和其他莽夫。只拦截自身能力带来的转善。 |
| [7](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 红唇女郎 × 方古 | 5 | 自动 | 方古转移与红唇女郎接替只能结算一次。核对死亡顺序和存活人数。 |
| [17](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 食人族 × 公主 | 5 | 自动 | 分别检查提名者、被处决者、是否死于处决。仅拦截对应夜的恶魔击杀。 |
| [18](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 哈迪寂亚 × 公主 | 5 | 自动 | 核对首个白天与提名处决条件，分别处理死亡和复活，不能笼统跳过整次行动。 |
| [24](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 魔术师 × 维齐尔 | 5 | 自动 | 魔术师失能与免受维齐尔影响是两个条件。分别检查互认和立即处决。 |
| [31](https://wiki.bloodontheclocktower.com/Damsel) | 寡妇 × 落难少女 | 5 | 自动 | 验证寡妇离场后仍符合“曾在场”，仅在改变本次落难少女结果时解释中毒。 |
| [33](https://wiki.bloodontheclocktower.com/Lleech) | 痢蛭 × 猎手 | 5 | 自动 | **实测 · 宿主与普通目标对照**　比较宿主与普通目标。猎手有效时，宿主资格若改变命中须私下说明，无需额外成功或失败按钮。 |
| [34](https://wiki.bloodontheclocktower.com/Lleech) | 痢蛭 × 主谋 | 5 | 自动 | 宿主必须因处决死亡。核对痢蛭存活、失能、后续主谋胜负和过期标记清理。 |
| [37](https://wiki.bloodontheclocktower.com/Ogre) | 麻脸巫婆 × 食人魔 | 5 | 自动 | 只限制被麻脸巫婆创造的邪恶食人魔因自己能力转善。其他来源需另判。 |
| [40](https://wiki.bloodontheclocktower.com/Damsel) | 间谍 × 落难少女 | 5 | 自动 | 追踪间谍曾在场的历史，覆盖中途产生的落难少女，避免只看当前存活者。 |
| [55](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 科学怪人 × 异教领袖 | 5 | 自动 | 仅阻止恶魔因借用异教领袖能力转善，其他操作仍按规则处理。 |
| [57](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 科学怪人 × 莽夫 | 5 | 自动 | 只锁定莽夫能力导致的转善。核对其他行动人是否醉酒，避免误取消其他效果。 |
| [84](https://wiki.bloodontheclocktower.com/index.php?title=Yaggababble&oldid=3637) | 驱魔人 × 牙噶巴卜 | 5 | 自动 | 仅阻止当夜杀人，保留说词记录，核对次夜恢复。 |
| [85](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 麻脸巫婆 × 政客 | 遗漏 | 自动 | 遗漏项。麻脸巫婆将邪恶玩家变为政客后，不能因政客自身能力转善。 |
| [88](https://wiki.bloodontheclocktower.com/index.php?title=Vizier&oldid=3618) | 维齐尔 × 小怪宝 | 5 | 自动 | 必须在处决时仍照看小怪宝。区分被处决和实际死亡，核对接替。 |
| [101](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 驱魔人 | 5 | 自动 | 须由利维坦提名并处决驱魔人所选玩家。核对选择有效期和实际提名者。 |
| [102](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 祖母 | 5 | 自动 | 孙子必须死于处决，区分处决免死。核对祖母能力状态及胜负优先级。 |
| [103](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 旅店老板 | 5 | 自动 | 由利维坦提名并处决旅店老板保护对象时核对胜负。其他人提名作对照。 |
| [104](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 镇长 | 5 | 自动 | 第五天、双方存活且无人被处决时判断。核对镇长与利维坦的胜负优先顺序。 |
| [105](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 僧侣 | 5 | 自动 | 利维坦提名并处决僧侣保护对象才改变胜负。检查过期保护和其他提名者。 |
| [108](https://wiki.bloodontheclocktower.com/index.php?title=Leviathan&oldid=3646) | 利维坦 × 士兵 | 5 | 自动 | 由利维坦提名并处决有能力的士兵时判断胜负。不能仅看士兵是否死亡。 |
| [109](https://wiki.bloodontheclocktower.com/index.php?title=Organ_Grinder&oldid=3624) | 街头风琴手 × 管家 | 5 | 自动 | 盲投允许管家先举手，计票时核对主人是否投票。不得提前透露主人的票。 |
| [110](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 麻脸巫婆 × 异教领袖 | 5 | 自动 | 仅限制被创造的邪恶异教领袖因自身能力转善，不能永久锁死其他来源。 |
| [112](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 红唇女郎 × 哈迪寂亚 | 5 | 自动 | 两名恶魔同时存活且其中一名原是红唇女郎时，核对回退身份和通知顺序。 |
| [114](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 军团 × 召唤师 | 5 | 自动 | 召唤军团时核对所有邪恶玩家的批量变角、身份通知和队列清理。 |
| [115](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 小怪宝 × 精神病患者 | 5 | 自动 | 精神病患者照看小怪宝时被处决会死亡。核对正常猜拳分支不再错误介入。 |
| [116](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 小怪宝 × 红唇女郎 | 5 | 自动 | 核对死亡前的存活人数及永久照看资格。接手后不再发普通照看投票。 |
| [121](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 召唤师 × 僵怖 | 5 | 自动 | 已死亡玩家被召成僵怖时记录已死过一次。不能因此给其他玩家额外身份信息。 |

### 6. 暂不支持 · 9 条

| 编号 | 组合 | 原类 | 目录 | 建议核对 |
|---:|---|---|---|---|
| [14](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 暴乱 × 农夫 | — | 待支持 | 等待暴乱接入。 |
| [15](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 暴乱 × 国王 | — | 待支持 | 等待暴乱接入。 |
| [26](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 魔术师 × 幽魂 | — | 待支持 | 等待幽魂接入。 |
| [54](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 瘟疫医生 × 幽魂 | — | 待支持 | 等待幽魂接入。 |
| [64](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 食人族 × 狂热者 | — | 待支持 | 等待狂热者接入。 |
| [71](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 炼金术士 × 幽魂 | — | 待支持 | 等待幽魂接入。 |
| [89](https://wiki.bloodontheclocktower.com/index.php?title=Vizier&oldid=3618) | 维齐尔 × 狂热者 | — | 待支持 | 等待狂热者接入。 |
| [91](https://wiki.bloodontheclocktower.com/index.php?title=Banshee&oldid=3582) | 报丧女妖 × 暴乱 | — | 待支持 | 等待暴乱接入。 |
| [122](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669) | 军团 × 狂热者 | — | 待支持 | 等待狂热者接入。 |
