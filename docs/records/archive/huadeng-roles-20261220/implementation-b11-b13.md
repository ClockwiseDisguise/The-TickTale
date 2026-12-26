# 华灯两季 B11–B13 开发与验证记录

[现行相克契约](../../../reference/rules/interactions.md) · [角色规范](../../../guides/development/character-development.md) · [相克索引](interactions.md) · [前五批](implementation-b01-b05.md) · [第六至十批](implementation-b06-b10.md)

2026-12-21，后三批新增 **9 名角色和 48 对相克**。两季共 47 名角色，75 对相克已接入 74 对。[J17 戏子与无神论者](interactions.md#j17)需要无神论者和“处决说书人”这一独立胜因。当前未注册这对相克，也不会按某一方普通获胜推断该胜因。

沿用[第一季](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/huadeng-roles-20261220/season-1.md)和[第二季](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/huadeng-roles-20261220/season-2.md)各角色页固定版本、[相克规则 6584](https://clocktower-wiki.gstonegames.com/index.php?title=相克规则&oldid=6584)与[夜序 6544](https://clocktower-wiki.gstonegames.com/index.php?title=夜晚行动顺序一览&oldid=6544)。戏子和禁卫军采用第一季原版。全项目现有 [182 名角色](../../../../packages/content/knowledge/roles-index.json)及 [196 对相克](../../../../packages/content/interaction-rules/official.json)。资料、百科及角色目录使用 `2026-12-21.2`，相克使用 `jinx-2026-12-21.3`。

## B11

| 角色 | 处理规则和验证范围 |
| --- | --- |
| [熊孩子](../../../../packages/characters/src/townsfolk/xionghaizi.ts) | 每晚按剧本选镇民。到下个黄昏前，按实际角色约束其能力产生的信息。未在场的角色后来入场也受影响。身份通知、他人送来的消息和单纯借用该能力的哲学家不受影响。 |
| [酿酒师](../../../../packages/characters/src/minions/niangjiushi.ts) | 按角色保存最后一次合法指定，跨夜等候实际收信。以收信时的能力状态为准。多名村夫只消耗一次。接收者醉毒或涡流在场时仍可得到合法指定值。守夜人选别人时不消费。 |
| [悟道者](../../../../packages/characters/src/townsfolk/wudaozhe.ts) | 使用未在场的外来者作认知身份，排除酒鬼与疯子。邪恶玩家选择或影响时先转化，再结算原行动。夜间等原行动结束，白天等到入夜，只告知最终身份。验证了同一次行动再次换角、开局和中途产生的诺-达鲺邻毒。 |

**3 对相克**　J27 允许已有村夫时再转村夫，仍受三枚上限和一人醉酒约束。J28 沿用数学家的实际告知与参考信息对照。J37 同时限制科学怪人的候选和授能接口。见 [B11 用例](../../../../packages/characters/test/huadeng-b11.test.ts)和[哲学家两夜借能对照](../../../../packages/characters/test/snv-philosopher-interactions.test.ts)。

**信息边界**　酿酒师可指定是非、数字、阵营、方向、座位、角色及部分组合，如筑梦师的善恶角色、两名玩家和一个角色。候选由服务端按题型生成，送达前再与本次合法格式匹配。博学者陈述、渔夫建议、郎中词语等复杂文本尚无酿酒师编辑入口，未列入[题型表](../../../../packages/characters/src/minions/niangjiushi.ts)的选择不生成替换。没有穷举所有被动影响、嵌套授能及极小剧本中无合法转化候选的场景。

**两项约束冲突**　[酿酒师 6282](https://clocktower-wiki.gstonegames.com/index.php?title=酿酒师&oldid=6282)明确了与涡流的顺序，未明确与[熊孩子 5250](https://clocktower-wiki.gstonegames.com/index.php?title=熊孩子&oldid=5250)的先后。当前只组合可同时满足两项要求的结果。指定值只能为真时，这次不采用指定值，客观信息计划向主持标出冲突。主观题无法排除与真值重合时也保留错误信息约束。此处为产品暂定口径。

## B12

| 角色 | 处理规则和验证范围 |
| --- | --- |
| [狸猫](../../../../packages/characters/src/townsfolk/limao.ts) | 当晚按角色类型认定太子及致死能力。先处理守鸦人等原角色死亡反应，再交换角色，死亡玩家保持死亡。J20–22 保留教授用量、抑制报丧女妖、让科学怪人只替换恶魔的授能。J47、J51 复用暴乱与利维坦的独立不重复选择，选中太子时直接交换。 |
| [孟婆](../../../../packages/characters/src/minions/mengpo.ts) | 孟婆可放弃。选人和被选者的私下答题分开，孟婆看不到答案。永久失能随玩家跨换角保留。选择死亡时先过防死，真实致死才保留到黄昏，孟婆死亡或离场会提前结束。J38 罂粟种植者直接获知被选并死亡。J39 红唇女郎满足接任条件时先交换，再令原恶魔玩家死亡。 |
| [姑获鸟](../../../../packages/characters/src/demons/guhuoniao.ts) | 爪牙因处决死亡后由主持决定是否秘密授予。成功一次后用尽，角色保持姑获鸟，额外行动不展示爪牙名。另获的能力有独立次数与夜序。 |

**16 对相克**　姑获鸟占 9 对。J67 驱魔只压制恶魔夜杀。J68 保留主谋的延迟判胜，J69 对立双子只知道姑获鸟在场。J70、J72、J73 禁授哥布林、提线木偶和维齐尔。J71 获得精神病患者能力仍会被处决致死。J74 召来姑获鸟后，主持为召唤师另选未在场爪牙，极小剧本没有候选时不换角。J75 改为亡魂自行保留能力。见 [B12 用例](../../../../packages/characters/test/huadeng-b12.test.ts)、[处决与判胜用例](../../../../packages/characters/test/huadeng-b13.test.ts)及[秘密授予的房间流程](../../../../apps/server/test/ai-player/huadeng.test.ts)。

## B13

| 角色 | 处理规则和验证范围 |
| --- | --- |
| [禁卫军](../../../../packages/room/src/immediate-madness.ts) | 主持根据当前公开发言裁定立即处决或放过。真人可代录亲耳听见的内容。白天占用当天处决名额。夜间在当前行动结束后插入，只披露这次处决结果，保留其他夜死到黎明，次日可正常投票。|
| [梼杌](../../../../packages/characters/src/demons/taowu.ts) | 本人和假扮梼杌的疯子都不获取恶魔互认和伪装。临死由主持从存活、有能力的爪牙中指定一人失能。排除醉毒、已失能、次数用尽和三名相克爪牙。 |
| [戏子](../../../../packages/characters/src/townsfolk/xizi.ts) | 发牌前替换善良座位，局中获得角色或能力时批量转化，私下互认。禁止邪恶玩家或旅行者获得、多人时单独换出或戏子转邪。多名戏子及死者只反转一次，保留原始胜因。 |

**29 对相克**

- 梼杌 10 对。J54–56 排除红唇女郎、镜像双子、主谋。J57 街头风琴手仍有能力时公开播报无人被处决，主持保留真实记录。J58 剥夺提线木偶能力后仅通知梼杌。J59–61 由帽匠、麻脸巫婆或工程师改角时杀死被夺去能力的爪牙。J62–63 舞蛇人和理发师交换时沿用原失能。
- 戏子 19 对。J01–08、J44 同场互斥。J09、J16 只限制开局，沿用堤丰之首的初始身份通知与卡扎力的预设置顺序。J10–15 由剧本在列触发，覆盖暴乱、军团、利维坦、普卡、僵怖和牙噶巴卜。J18–19 按哥布林、恐惧之灵直接产生的胜因豁免。
- 相关验证见 [B13 角色与胜因](../../../../packages/characters/test/huadeng-b13.test.ts)、[即时裁定的房间用例](../../../../packages/room/test/jinweijun.test.ts)、[禁卫军界面](../../../../apps/web/test/game/jinweijun.test.tsx)和[私下请求入口](../../../../apps/web/test/game/day-ability-cards-ui.test.tsx)。

**时点与主持范围**　禁卫军原文未指定秒数，本项目取 30 秒，排队时间计入。改口、放过、过期、换阶段或能力失效均不再追罚。线下发言及改口由真人主持核实。AI 只预筛当前公开中文发言，隐晦措辞可能漏筛，命中后仍要独立裁定。[戏子相克](../../../../packages/characters/src/ability/xizi-request.ts)白天可私下提交，夜间在固定节点密选并结算，不打断进行中的任务。相同恶魔有多人时需全员同意，僵怖直接真死。任务本身不表明戏子在场。

## 资料、前端与 AI

- 两季 25 人和 22 人按同一目录加载。核对了仓库中的 47 张[图标](../../../../public/char-avatar/)，每人一份 240 × 240 透明 WebP。百科可搜中文名和英文别名，剧本编辑器检索 `dragon_li` 后保存引擎 ID `limao`。《十三行》仍缺司民，杂技演员沿用本地分类，未新增内置剧本。
- [玩家房间测试](../../../../apps/server/test/ai-player/huadeng.test.ts)覆盖选择未入场角色、两端私密任务、处决后秘密授能、夜间驱魔、戏子在列和在场的不同终局。[主持测试](../../../../apps/server/test/storyteller/huadeng.test.ts)逐个读取 47 份规则。[禁卫军模型测试](../../../../packages/llm/test/jinweijun.test.ts)检查正常与纠错提示中的证据范围。
- 按[角色规范](../../../guides/development/character-development.md)分开记录技术接入和文案。本批新增 9 份空策略、6 份空行动文件。两季累计 47 份策略、27 份行动正文为空，导演卡未新增。使用本地房间、脚本答案和模拟模型，未调用真实模型，未做多人多浏览器整局。
- 三批角色专测合计 45 项。联跑华灯、数学家、哲学家、提线木偶等回归。房间 AI 与主持 14 项、网页信息提示及回看等 220 项通过。另验禁卫军跨包流程、图鉴和剧本工坊、内容清单、百科、AI 资料及相关包类型。按共用机制验证相克，未对每一对单独跑完整房间。
