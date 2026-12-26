# 华灯两季相克索引

[现行相克契约](../../../reference/rules/interactions.md) · [第一季](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/huadeng-roles-20261220/season-1.md) · [第二季](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/huadeng-roles-20261220/season-2.md) · [官网相克规则 6584](https://clocktower-wiki.gstonegames.com/index.php?title=相克规则&oldid=6584)

**已接入 74 / 75 对。** [前五批](implementation-b01-b05.md)接入 12 对，[第六至十批](implementation-b06-b10.md)新增 14 对，[第十一至十三批](implementation-b11-b13.md)新增 48 对，其中 B11、B12、B13 分别接入 3、16、29 对。[J17](#j17) 等待无神论者。参见[公开台账](../../../../packages/content/interaction-rules/official.json)与[相克注册入口](../../../../packages/characters/src/interactions/index.ts)。

本页按官网“与华灯初上系列角色相关的相克规则”一节的顺序给角色对编号，按实施批次归组。J01–J75 仅用于文档定位。72 对连接基线角色，J26、J44 两对发生在本次名单内，J17 依赖未接入角色。**每对只在两端具备条件的批次处理一次**。这 75 对不含角色页另列的普通互动。各批按共用机制验证，逐例边界见分批记录。官网[亡魂](https://clocktower-wiki.gstonegames.com/index.php?title=亡魂&oldid=6346)对应仓库幽魂（`wraith`），引用现有 ID。

**来源与执行**　角色名旁的数字链接到分季分析采用的角色页修订。相克本身统一取自相克规则 6584，表内同时列出公开台账 ID。同组可以共享策略或验收场景。登记时每对保留独立的公开条款、角色 ID 和支持状态。房间内按剧本展示相克，触发时再查条款要求的实际在场、能力与历史。不能从提示是否出现泄露发牌结果。AI 玩家只读公开条款和本人获准任务，主持看到触发依据。

## 目标更换的共用判定

[更换选择目标 5509](https://clocktower-wiki.gstonegames.com/index.php?title=更换选择目标&oldid=5509) 同时影响半仙、掮客和使节。B05 用一组对照，B06 和 B11 复用结论。

- 先验证玩家原选，保留原选回执、再次选择限制和管家的主观投票依据。说书人指定、镇长转移实际伤害不属于玩家改选。
- 一次多选逐项处理。同一项有多个转移来源时主持择一，已改过的项不再改。不得撞上另一个目标。没有合法替代时保留原选。
- 用最终选择触发莽夫等反应，重算效果条件，不重跑玩家最初的候选限制。成功改变一个玩家的多个目标，数学家按这一名玩家计一次。
- 对照侍女双选、魔鬼代言人次夜禁选、转向莽夫与镇长替死。最后一例不能触发莽夫。刺客及 J26、J64–66 另按具体例外处理。

## B02

[B02 验证记录](implementation-b01-b05.md) · 3 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j23"></a>J23 [引路人 6339](https://clocktower-wiki.gstonegames.com/index.php?title=引路人&oldid=6339) × 侍女<br>`yinluren-chambermaid` | 侍女先醒也要纳入引路人当夜是否会醒。 | 安排一次正常醒、一次失去能力不醒，对比侍女数字，不能因尚未执行就一律记零。 |
| <a id="j24"></a>J24 [引路人 6339](https://clocktower-wiki.gstonegames.com/index.php?title=引路人&oldid=6339) × 数学家<br>`yinluren-mathematician` | 引路人先醒也能判断数学家当晚是否受影响。 | 给数学家安排确定会发生的干扰，提前判定且不重复执行其行动。 |
| <a id="j25"></a>J25 [鸩 6540](https://clocktower-wiki.gstonegames.com/index.php?title=鸩&oldid=6540) × 罂粟种植者<br>`zhen-poppygrower` | 罂粟种植者免除鸩施加的毒，死亡另外处理。 | 不挂毒，正常触发死亡后的互认条件。 |

## B03

[B03 验证记录](implementation-b01-b05.md) · 4 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j29"></a>J29 [入殓师 6271](https://clocktower-wiki.gstonegames.com/index.php?title=入殓师&oldid=6271) × 红唇女郎<br>`rulianshi-scarlet-woman` | 若接替会造成两个存活恶魔，阻止红唇女郎转变。 | 同时符合时只入殓师接替，未满足入殓师时保留原逻辑。 |
| <a id="j30"></a>J30 [入殓师 6271](https://clocktower-wiki.gstonegames.com/index.php?title=入殓师&oldid=6271) × 哈迪寂亚<br>`rulianshi-alhadikhia` | 两名哈迪寂亚同时存活时，由入殓师变成的那位退回入殓师，仍邪恶。 | 原恶魔复活后只余一个哈迪寂亚，另一个收到角色变化。 |
| <a id="j31"></a>J31 [入殓师 6271](https://clocktower-wiki.gstonegames.com/index.php?title=入殓师&oldid=6271) × 小怪宝<br>`rulianshi-lil-monsta` | 五人以上含五人时，入殓师提名并处决照看者，成为邪恶的对应角色并持续照看小怪宝。 | 沿用处决前人数，后续不再自由移交照看权。 |
| <a id="j32"></a>J32 [入殓师 6271](https://clocktower-wiki.gstonegames.com/index.php?title=入殓师&oldid=6271) × 痢蛭<br>`rulianshi-lleech` | 同等人数下，宿主因入殓师的提名死于处决，当晚原痢蛭死亡、入殓师成为邪恶痢蛭且不能攻击。 | 核对续局、夜间交接与新恶魔首次攻击时点，避免普通宿主死亡逻辑提前终局。 |

## B04

[B04 验证记录](implementation-b01-b05.md) · 1 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j53"></a>J53 [典狱长 6330](https://clocktower-wiki.gstonegames.com/index.php?title=典狱长&oldid=6330) × 召唤师<br>`dianyuzhang-summoner` | 允许召唤师把召唤典狱长提前至第二夜。 | 提前完成后第三夜不再次召唤，普通召唤仍在原时点。 |

## B05

[B05 验证记录](implementation-b01-b05.md) · 4 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j26"></a>J26 [鸩 6540](https://clocktower-wiki.gstonegames.com/index.php?title=鸩&oldid=6540) × [半仙 6217](https://clocktower-wiki.gstonegames.com/index.php?title=半仙&oldid=6217)<br>`zhen-banxian` | 鸩指名半仙时直接施毒并走死亡流程。 | 主持不出现半仙的替代目标裁决。 |
| <a id="j64"></a>J64 痢蛭 × [半仙 6217](https://clocktower-wiki.gstonegames.com/index.php?title=半仙&oldid=6217)<br>`lleech-banxian`<br><a id="j65"></a>J65 痢蛭 × [使节 5656](https://clocktower-wiki.gstonegames.com/index.php?title=使节&oldid=5656)<br>`lleech-shijie`<br><a id="j66"></a>J66 痢蛭 × [掮客 6000](https://clocktower-wiki.gstonegames.com/index.php?title=掮客&oldid=6000)<br>`lleech-qianke` | 痢蛭选宿主及对应毒均不允许更换。 | 三种来源共用一个例外，另测痢蛭普通夜间攻击仍走一般判断。 |

## B06

[B06 验证记录](implementation-b06-b10.md) · 6 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j40"></a>J40 [蛊雕 6578](https://clocktower-wiki.gstonegames.com/index.php?title=蛊雕&oldid=6578) × 炼金术士<br>`alchemist-gudiao` | 炼金术士本应获得蛊雕能力时，改为确保蛊雕在场。每次处决后，存活炼金术士可公开猜一名活人，命中则当晚恶魔必须选蛊雕。 | 覆盖开局、可放弃的公开猜测与夜间选人约束。错误猜测不限制，也不向公众宣布判定。 |
| <a id="j41"></a>J41 [蛊雕 6578](https://clocktower-wiki.gstonegames.com/index.php?title=蛊雕&oldid=6578) × 魔术师<br>`gudiao-magician` | 蛊雕移动时绕过魔术师。 | 两个方向分别遇到魔术师，均继续寻找。 |
| <a id="j42"></a>J42 [蛊雕 6578](https://clocktower-wiki.gstonegames.com/index.php?title=蛊雕&oldid=6578) × 食人魔<br>`gudiao-ogre` | 食人魔把受蛊毒者当作邪恶蛊雕时，食人魔获知转邪。 | 按该次登记核对私信，不能从后台真实阵营替代判断。 |
| <a id="j43"></a>J43 [蛊雕 6578](https://clocktower-wiki.gstonegames.com/index.php?title=蛊雕&oldid=6578) × 瘟疫医生<br>`plague-doctor-gudiao` | 瘟疫医生本会使主持取得蛊雕能力时，交给一名爪牙，私告获得者。 | 主持没有新实例。与 J33–35 复用同一路径，转向额度属于受授实例。 |
| <a id="j46"></a>J46 暴乱 × [和尚 6457](https://clocktower-wiki.gstonegames.com/index.php?title=和尚&oldid=6457)<br>`riot-heshang`<br><a id="j49"></a>J49 利维坦 × [和尚 6457](https://clocktower-wiki.gstonegames.com/index.php?title=和尚&oldid=6457)<br>`leviathan-heshang` | 对应恶魔亲自提名并处决和尚邻近的一名存活玩家时善良胜。 | 在处决前取活邻座，换其他提名者则不能据此获胜。 |

## B08

[B08 验证记录](implementation-b06-b10.md) · 1 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j33"></a>J33 瘟疫医生 × [赶尸人 6153](https://clocktower-wiki.gstonegames.com/index.php?title=赶尸人&oldid=6153)<br>`plague-doctor-ganshiren` | 瘟疫医生改授一名爪牙赶尸人能力并通知本人。 | 复用 J43，按受授者的位置找邻近镇民，无主持持有的副本。 |

## B09

[B09 验证记录](implementation-b06-b10.md) · 3 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j34"></a>J34 瘟疫医生 × [狐媚娘 6154](https://clocktower-wiki.gstonegames.com/index.php?title=狐媚娘&oldid=6154)<br>`plague-doctor-humeiniang`<br><a id="j35"></a>J35 瘟疫医生 × [养蛊人 6155](https://clocktower-wiki.gstonegames.com/index.php?title=养蛊人&oldid=6155)<br>`plague-doctor-yangguren` | 瘟疫医生改授一名爪牙对应能力并通知本人。 | 复用 J43，检查狐媚娘的首次选人和养蛊人的后续提名监听。 |
| <a id="j36"></a>J36 异端分子 × [狐媚娘 6154](https://clocktower-wiki.gstonegames.com/index.php?title=狐媚娘&oldid=6154)<br>`heretic-humeiniang` | 异端分子与狐媚娘不能同时在场。 | 手动、随机开局或局中创造均不能让二者并存。 |

## B10

[B10 验证记录](implementation-b06-b10.md) · 4 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j45"></a>J45 暴乱 × [打更人 6495](https://clocktower-wiki.gstonegames.com/index.php?title=打更人&oldid=6495)<br>`riot-dagengren`<br><a id="j50"></a>J50 利维坦 × [打更人 6495](https://clocktower-wiki.gstonegames.com/index.php?title=打更人&oldid=6495)<br>`leviathan-dagengren` | 对应恶魔提名并处决打更人上夜猜测距离对应的任一玩家时善良胜。 | 留存当夜对应座位，即使未成功拦死也核对。猜中另一距离不触发。 |
| <a id="j48"></a>J48 暴乱 × [巡察 6390](https://clocktower-wiki.gstonegames.com/index.php?title=巡察&oldid=6390)<br>`riot-xuncha`<br><a id="j52"></a>J52 利维坦 × [巡察 6390](https://clocktower-wiki.gstonegames.com/index.php?title=巡察&oldid=6390)<br>`leviathan-xuncha` | 对应恶魔提名并处决巡察上夜实际保护的人时善良胜。 | 两角中只有一名存活，保护未成立则不胜。保护已经到期不抹除前夜事实。 |

## B11

[B11 验证记录](implementation-b11-b13.md) · 3 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j27"></a>J27 [悟道者 6443](https://clocktower-wiki.gstonegames.com/index.php?title=悟道者&oldid=6443) × 村夫<br>`wudaozhe-villageidiot` | 已有村夫少于三人时仍可变成村夫。结果超过一人时其中一人醉酒。 | 用零、二、三名在场分别验证普通可选、成组醉酒和拒绝。 |
| <a id="j28"></a>J28 [悟道者 6443](https://clocktower-wiki.gstonegames.com/index.php?title=悟道者&oldid=6443) × 数学家<br>`wudaozhe-mathematician` | 数学家应计入悟道者得到错误信息或能力失常的情况。 | 同一玩家同一统计周期只计一次，不能因是认知角色就跳过。 |
| <a id="j37"></a>J37 科学怪人 × [悟道者 6443](https://clocktower-wiki.gstonegames.com/index.php?title=悟道者&oldid=6443)<br>`boffin-wudaozhe` | 科学怪人不能让恶魔拥有悟道者能力。 | 生成可授能力时排除，绕过候选的提交也应拒绝。 |

## B12

[B12 验证记录](implementation-b11-b13.md) · 16 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j20"></a>J20 [狸猫 6322](https://clocktower-wiki.gstonegames.com/index.php?title=狸猫&oldid=6322) × 教授<br>`limao-professor` | 换得已使用能力的教授仍不能再用。 | 检查新教授的能力次数、待办和 AI 任务都没有重置。 |
| <a id="j21"></a>J21 [狸猫 6322](https://clocktower-wiki.gstonegames.com/index.php?title=狸猫&oldid=6322) × 报丧女妖<br>`limao-banshee` | 狸猫与报丧女妖交换时不发动报丧女妖。 | 在通用死亡反应之前识别例外，检查发言与投票权限。 |
| <a id="j22"></a>J22 [狸猫 6322](https://clocktower-wiki.gstonegames.com/index.php?title=狸猫&oldid=6322) × 科学怪人<br>`limao-boffin` | 恶魔通过科学怪人取得狸猫能力后若满足交换，太子变狸猫，恶魔只获得原太子的能力。 | 保留恶魔身份和正常终局判断，检查附加能力归属。 |
| <a id="j38"></a>J38 [孟婆 6418](https://clocktower-wiki.gstonegames.com/index.php?title=孟婆&oldid=6418) × 罂粟种植者<br>`mengpo-poppygrower` | 孟婆选到罂粟种植者时，告知被选并令其死亡。 | 被选者不出现一般二选一，后续互认按实际死亡处理。 |
| <a id="j39"></a>J39 [孟婆 6418](https://clocktower-wiki.gstonegames.com/index.php?title=孟婆&oldid=6418) × 红唇女郎<br>`mengpo-scarlet-woman` | 恶魔选择死亡且红唇女郎即将接替时，先交换角色，再令原恶魔玩家死亡。 | 核对生死与角色分别归到哪名玩家，避免双重接替。 |
| <a id="j47"></a>J47 暴乱 × [狸猫 6322](https://clocktower-wiki.gstonegames.com/index.php?title=狸猫&oldid=6322)<br>`riot-limao`<br><a id="j51"></a>J51 利维坦 × [狸猫 6322](https://clocktower-wiki.gstonegames.com/index.php?title=狸猫&oldid=6322)<br>`leviathan-limao` | 对应恶魔每个非首夜另选一名存活善良玩家，历夜不得重复。命中太子触发交换且不致死。 | 复用同一选人记录和交换路径，检查第二次禁选与无死亡公告。 |
| <a id="j67"></a>J67 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 驱魔人<br>`guhuoniao-exorcist` | 驱魔人阻断恶魔行动后，另获的爪牙能力仍能唤醒姑获鸟。 | 两个行动位分开判断，不能同时关闭。 |
| <a id="j68"></a>J68 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 主谋<br>`guhuoniao-mastermind` | 获得主谋能力的姑获鸟死后仍持有该能力。 | 处决恶魔后核对主谋延长游戏的条件，避免提前清理。 |
| <a id="j69"></a>J69 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 镜像双子<br>`guhuoniao-eviltwin` | 授予镜像双子时，新的对立双子仅知道姑获鸟在场。 | 通知、AI 上下文和局内回看均不得透露姑获鸟座位。 |
| <a id="j70"></a>J70 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 哥布林<br>`guhuoniao-goblin`<br><a id="j72"></a>J72 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 提线木偶<br>`guhuoniao-marionette`<br><a id="j73"></a>J73 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 维齐尔<br>`guhuoniao-vizier` | 哥布林、提线木偶和维齐尔能力均不可授予。 | 同一排除表覆盖三项，不能消耗正常可授的机会。 |
| <a id="j71"></a>J71 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 精神病患者<br>`guhuoniao-psychopath` | 姑获鸟获得精神病患者能力后，被处决时仍会死亡。 | 检查没有走猜拳免死流程。 |
| <a id="j74"></a>J74 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 召唤师<br>`guhuoniao-summoner` | 召唤师成功召来姑获鸟后，自己变为一个未在场爪牙。 | 只在成功后转变，给本人发身份通知，清掉原召唤任务。 |
| <a id="j75"></a>J75 [姑获鸟 6345](https://clocktower-wiki.gstonegames.com/index.php?title=姑获鸟&oldid=6345) × 亡魂<br>`guhuoniao-wraith` | 本会转授亡魂时改为亡魂自己保有能力。 | 检查只保留原实例，不给姑获鸟追加对应任务。 |

## B13

[B13 验证记录](implementation-b11-b13.md) · 29 对

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j54"></a>J54 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 红唇女郎<br>`taowu-scarlet-woman`<br><a id="j55"></a>J55 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 镜像双子<br>`taowu-eviltwin`<br><a id="j56"></a>J56 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 主谋<br>`taowu-mastermind` | 仅对梼杌的替死资格判断，把这三名爪牙视为没有能力。 | 从候选排除，不能据此全局禁用原有能力。 |
| <a id="j57"></a>J57 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 街头风琴手<br>`taowu-organgrinder` | 梼杌被处决且街头风琴手仍有能力时，主持对外宣布无人被处决。 | 分别检查真实处决、公开播报、投影和回看。 |
| <a id="j58"></a>J58 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 提线木偶<br>`taowu-marionette` | 梼杌起初不知道提线木偶，令其失能后才得知其位置，提线木偶仍相信自己是善良角色。 | 梼杌一侧补信，另一侧不改认知。 |
| <a id="j59"></a>J59 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 帽匠<br>`taowu-hatter`<br><a id="j60"></a>J60 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 麻脸巫婆<br>`taowu-pithag`<br><a id="j61"></a>J61 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 工程师<br>`taowu-engineer` | 帽匠、麻脸巫婆使梼杌变成其他角色，或工程师令其变成其他恶魔时，由梼杌失能的爪牙立刻死亡。 | 按来源取出受影响者，连锁死亡与终局各结算一次。 |
| <a id="j62"></a>J62 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 舞蛇人<br>`taowu-snakecharmer`<br><a id="j63"></a>J63 [梼杌 5872](https://clocktower-wiki.gstonegames.com/index.php?title=梼杌&oldid=5872) × 理发师<br>`taowu-barber` | 舞蛇人或理发师造成梼杌角色交换时，原失能爪牙继续失能。 | 和上一组对照。交换后不恢复，也不追加死亡。 |
| <a id="j01"></a>J01 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 间谍<br>`xizi-spy`<br><a id="j02"></a>J02 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 教父<br>`xizi-godfather`<br><a id="j03"></a>J03 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 镜像双子<br>`xizi-eviltwin`<br><a id="j04"></a>J04 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 麻脸巫婆<br>`xizi-pithag`<br><a id="j05"></a>J05 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 寡妇<br>`xizi-widow`<br><a id="j06"></a>J06 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 提线木偶<br>`xizi-marionette`<br><a id="j07"></a>J07 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 亡魂<br>`xizi-wraith`<br><a id="j08"></a>J08 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 召唤师<br>`xizi-summoner`<br><a id="j44"></a>J44 [蛊雕 6578](https://clocktower-wiki.gstonegames.com/index.php?title=蛊雕&oldid=6578) × [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435)<br>`gudiao-xizi` | 戏子与每个对应角色不能同时在场。 | 共用一张互斥表，覆盖开局和局中变化。仅同列在剧本上可以展示条款。 |
| <a id="j09"></a>J09 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 堤丰之首<br>`xizi-lordoftyphon` | 堤丰之首与戏子起始互斥。首夜善良玩家将转戏子时，先通知堤丰之首两侧玩家其邪恶爪牙身份。 | 保留转变前的座次和通知先后，不套用永久互斥。 |
| <a id="j16"></a>J16 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 卡扎力<br>`xizi-kazali` | 卡扎力与戏子起始互斥。首夜善良玩家将转戏子时先完成卡扎力选爪牙。 | 先定爪牙集合再处理戏子转化，不能误将新爪牙转成戏子。 |
| <a id="j10"></a>J10 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 暴乱<br>`xizi-riot`<br><a id="j12"></a>J12 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 利维坦<br>`xizi-leviathan`<br><a id="j13"></a>J13 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 普卡<br>`xizi-pukka`<br><a id="j15"></a>J15 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 牙噶巴卜<br>`xizi-yaggababble` | 剧本有戏子时，对应恶魔随时可私下请求死亡，当晚由主持处理。牙噶巴卜无需说出短语。 | 戏子未实际入场也开放，事件不泄露给其他玩家。去掉剧本上的戏子再做反例。 |
| <a id="j11"></a>J11 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 军团<br>`xizi-legion` | 同一剧本前提下，一名军团提出请求后，当晚共同唤醒全部军团，询问是否集体死亡。 | 请求不能等同全员同意，未决时不直接杀死任何一人。 |
| <a id="j14"></a>J14 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 僵怖<br>`xizi-zombuul` | 同一剧本前提下，僵怖请求死亡后当晚真死。 | 分别覆盖已假死和未假死，不再用掉一次假死抵消。 |
| <a id="j18"></a>J18 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 哥布林<br>`xizi-goblin`<br><a id="j19"></a>J19 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 恐惧之灵<br>`xizi-fearmonger` | 哥布林或恐惧之灵能力直接产生的胜负不受戏子反转。 | 按真实胜因分支，不能仅凭该角色在场就禁止反转。 |

## 未注册的来源条款

| 编号、角色页修订与规则 ID | 处理 | 重点验收 |
| --- | --- | --- |
| <a id="j17"></a>J17 [戏子 6435](https://clocktower-wiki.gstonegames.com/index.php?title=戏子&oldid=6435) × 无神论者<br>未注册 | 处决说书人产生的胜负不受戏子反转。 | 无神论者尚未注册，也缺少“处决说书人”的独立胜因。普通结局不能代替该分支。 |
