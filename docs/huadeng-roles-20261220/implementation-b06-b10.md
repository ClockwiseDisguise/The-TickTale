# 华灯两季 B06–B10 开发与验证记录

[分批计划](README.md) · [角色规范](../guides/development/character-development.md) · [相克索引](interactions.md) · [前五批记录](implementation-b01-b05.md)

2026-12-21，本阶段接入 **19 名角色、14 对相克**。两季累计 38 / 47 人、26 / 75 对。全项目 [173 名角色](../../packages/characters/src/registry.ts)和 [148 对相克](../../packages/content/interaction-rules/official.json)。内容与百科使用 `2026-12-21.1`，相克版本为 `jinx-2026-12-21.2`。

## 每批已验证的行为

| 批次 | 关键路径与保护条件 | 验证入口 |
| --- | --- | --- |
| B06 | 混沌能越过外来者找到最近镇民，真死后才施毒，阵营变化更新范围。蛊雕可反向一次，跳过魔术师，换角不提前解毒。和尚按半仙改选后的座位拦截，首击被拦后同夜下次行动正常。刺客穿透，已生效的诺-达鲺毒不追溯，新毒可延至黎明。 | [10 项](../../packages/characters/test/huadeng-b06.test.ts)，含小恶魔接任、莽夫、侍女和引路人 |
| B07 | 钦天监计入死者座次，相邻邪恶与涡流不会双重反转。阴阳师按当时登记逐步缩小候选，允许两善或两恶同时在场。逆臣只在处决致死后转邪。驿使按声明时角色与当夜实收答案分别记账。 | [5 项](../../packages/characters/test/huadeng-b07.test.ts)，另含下方共用声明场景 |
| B08 | 赶尸人首死前先结算弄臣等保护。公开死讯时可模拟守鸦人收信，复活后不会再次隐藏。奸佞按爪牙死亡时身份排队，追加攻击不受士兵免疫。歌伶先收全场报名，再由发起人筛选并公开名单。宠妃由主持决定是否破例，私告本人。 | [12 项](../../packages/characters/test/huadeng-b08.test.ts)和[驿使、歌伶共用 4 项](../../packages/characters/test/huadeng-declarations.test.ts) |
| B09 | 提刑官按首次提名时身份发信，恶魔只登记为善良角色。养蛊人死后仍追到生前提名者。煞星可不杀，或选择当前最近活邻座。狐媚娘解毒后补告，处决死亡的当晚转化目标。 | [6 项](../../packages/characters/test/huadeng-b09.test.ts) |
| B10 | 巡察两角均活才锁座，换角保留，连续两夜不能重选。锦衣卫能挡白天处决及方古跳转。打更人支持零距离、首击落空、穿透和夜末裁决。穷奇区分普通击杀、活尸、驱魔与首击保护。活尸再受击只揭晓，不触发新替死或转化。 | [16 项](../../packages/characters/test/huadeng-b10.test.ts)，含六条提名相克的正反例 |

这 53 项使用引擎的真实上下文、决策校验和死亡结算，其中部分由测试直接调用角色钩子。完整房间覆盖见下表。夜序沿用[本地行动值](../reference/rules/CharacterSkills.md)。

## 相克与剧本

- J40–43 的蛊雕配方、绕过魔术师、食人魔转邪私告和瘟疫医生转授分别走已有的额度、移动、登记和授能。J33–35 共用转授逻辑，实际接收能力的爪牙收到私信。J36 沿用异端分子的开局、换角与授能互斥。
- J45、J46、J48、J49、J50、J52 共用[提名胜因](../../packages/characters/src/interactions/huadeng-later.ts)。暴乱或利维坦本人提名且完成处决才判定。和尚取处决前存活邻座，打更人取上夜猜测覆盖的座位，巡察取上夜真正保护的座位。
- [移花接木](https://clocktower-wiki.gstonegames.com/index.php?title=移花接木&oldid=3989) 25 名角色按镇民、外来者、爪牙、恶魔为 13／4／4／4。[寄梦他乡](https://clocktower-wiki.gstonegames.com/index.php?title=寄梦他乡&oldid=4133) 25 人均可选，本地杂技演员为镇民，配比 14／3／4／4。保留现有角色版本，未发布内置剧本。《十三行》仍缺司民，未代换角色。

## 房间、客户端与 AI

| 对象 | 实际验证 |
| --- | --- |
| AI 玩家 | [华灯实房](../../apps/server/test/ai-player/huadeng.test.ts)覆盖蛊雕密选及重连、打更人距离、巡察从剧本选角、死亡爪牙受奸佞授权、赶尸人首死隐藏与再次命中后到黎明才公告。[日间任务](../../apps/server/test/ai-player/room-ai-actions.test.ts)覆盖驿使、真假歌伶、死者报名、重连和炼金术士的蛊雕配方猜测。 |
| AI 主持 | [规则加载与适配](../../apps/server/test/storyteller/huadeng.test.ts)验证前十批 38 人均可读取能力。方向与是非使用有限答案，阴阳师分步选角，宠妃和打更人走是非裁定。使用离线测试和脚本回答，未调用真实模型。 |
| Web | [公开声明](../../apps/web/test/game/huadeng-public-claims.test.tsx)、[夜间选择](../../apps/web/test/game/night-role-choices.test.tsx)、[回执及日志](../../apps/web/test/game/journal-rendering.test.tsx)等 7 个相关文件共 244 项通过。另验百科与剧本检索。测试使用 jsdom，含代录入口和歌伶报名、选择、公告、回看流程。未做现场电子魔典整局或多人多浏览器通关。 |
| 资料与回归 | 百科校验、AI 内容检查、相克支持表通过。验证了身份登记、提名、状态、夜序、死亡、处决及 B05 和画皮相关回归。另有既存的理发师放弃换角用例超时，旧用例未回答后续主持确认，详见[前五批记录](implementation-b01-b05.md)。 |

## 规则口径与尚未覆盖的情况

- [穷奇](https://clocktower-wiki.gstonegames.com/index.php?title=穷奇&oldid=5970)按运作方式将普通额外死亡系于首次实际杀死目标。普通保护挡下首击时不追加，驱魔人压制唤醒时仍由主持选一人。和赶尸人重叠时归穷奇。来源失效会改变能力查询到的生死，公开状态保持到再次受击。
- [宠妃](https://clocktower-wiki.gstonegames.com/index.php?title=宠妃&oldid=6292)支持一次阻止死亡、醉酒或中毒，含暂停的效果恢复生效。已醉毒不能主动破例。自由改信息、身份、阵营或胜负不在自动裁决范围内，未提供自由文本改局。
- 和尚验证了选人、直接致死、蛊雕、恶魔接任及诺-达鲺等路径。没有穷举全部被动能力、嵌套授能和多次换角。阴阳师需要在剧本里能组成符合约束的四个角色。极小自建剧本没有合法组合时会记录无有效结果。
- 按[文案分工](../guides/development/character-development.md)，19 份角色策略和 11 份玩家行动卡已登记，正文待补。沿用现有 41 份导演卡。角色使用已加载规则、通用决策题与合法候选。
