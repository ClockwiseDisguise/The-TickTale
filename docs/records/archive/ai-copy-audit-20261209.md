# AI文案现状与本chat写入范围调查（2026-12-09）

**清理状态：已按用户清单清空79份文案和93个知识建议章节，文件与空章节占位保留。第1–6节为清理前的来源快照，当前结果见第7节。**

调查基线：`3a7b8d66`。依据当前文件、Git逐提交差异、当前段落与历史版本逐项比较，以及本chat的实施和提交记录。调查时尚未清空或改写现有文案。Git作者字段不能区分不同chat，本报告只把本chat已确认的开发提交纳入归属，不把其他历史内容全部算成本chat创作。

## 1. 结论

- 当前仍有本chat写入或改写的**52份角色策略、27份玩家行动文案，共79份非空Markdown**。这些是具体打法、伪装建议、目标优先级等内容。
- 通用玩家提示词中另有**1份新模板、2处既有模板补充**。
- `repository/roles.json` 还保留本chat写入的**93个play/bluff/counter章节，涉及35个角色**；这些不包含在79份卡片计数中。它们属于仓库撰写的建议，并非官网逐字原文。
- 用户在第四阶段明确要求AI具体文案只建空文件后，第四阶段7角色的策略/行动文件均为**0字节，共14份**；本次没有补play/bluff/counter章节。该留空处理没有追溯清理旧阶段文案。
- 第四阶段代码内仍有我写的操作提问、选项标签及默认提示，会被真人和AI共用。它们没有因策略文件为空而消失，详见第5节。

## 2. 79份现存卡片：逐批与逐文件

| 本chat开发批次 | 提交 | 策略文件 | 行动文件 |
| --- | --- | ---: | ---: |
| A组14角色、哥布林/国王/唱诗男孩 | `d72dfc2a` | 17 | 6 |
| Alsaahir/公主/鹰身女妖 | `5820f5cc` | 3 | 2 |
| 寡妇/罂粟种植者/魔术师 | `e0d9538d` | 3 | 1 |
| 阶段1–2的21角色 | `9402b2db` | 21 | 10 |
| 第三阶段8角色 | `42c628b0` | 8 | 8 |

策略包含「本席真牌打法」「常见误判防坑」「假跳冒充此牌」；行动卡包含「硬红线」「目标优先级」「时机与特例」「昼夜联动」。下面的链接可直接检查正文。

| 角色 | 文件ID | 策略正文 | 行动正文 | 写入/改写提交 |
| --- | --- | --- | --- | --- |
| 杂技演员 | `acrobat` | [策略](../../../packages/content/role-strategies/acrobat.md#L1) | [行动](../../../packages/content/role-actions/acrobat.md#L1) | `d72dfc2a` |
| 恐惧之灵 | `fearmonger` | [策略](../../../packages/content/role-strategies/fearmonger.md#L1) | [行动](../../../packages/content/role-actions/fearmonger.md#L1) | `d72dfc2a` |
| 渔夫 | `fisherman` | [策略](../../../packages/content/role-strategies/fisherman.md#L1) | [行动](../../../packages/content/role-actions/fisherman.md#L1) | `d72dfc2a` |
| 哥布林 | `goblin` | [策略](../../../packages/content/role-strategies/goblin.md#L1) | [行动](../../../packages/content/role-actions/goblin.md#L1) | `d72dfc2a` |
| 守夜人 | `nightwatchman` | [策略](../../../packages/content/role-strategies/nightwatchman.md#L1) | [行动](../../../packages/content/role-actions/nightwatchman.md#L1) | `d72dfc2a` |
| 奥赫 | `ojo` | [策略](../../../packages/content/role-strategies/ojo.md#L1) | [行动](../../../packages/content/role-actions/ojo.md#L1) | `d72dfc2a` |
| 唱诗男孩 | `choirboy` | [策略](../../../packages/content/role-strategies/choirboy.md#L1) | — | `d72dfc2a` |
| 农夫 | `farmer` | [策略](../../../packages/content/role-strategies/farmer.md#L1) | — | `d72dfc2a` |
| 将军 | `general` | [策略](../../../packages/content/role-strategies/general.md#L1) | — | `d72dfc2a` |
| 女祭司 | `highpriestess` | [策略](../../../packages/content/role-strategies/highpriestess.md#L1) | — | `d72dfc2a` |
| 国王 | `king` | [策略](../../../packages/content/role-strategies/king.md#L1) | — | `d72dfc2a` |
| 骑士 | `knight` | [策略](../../../packages/content/role-strategies/knight.md#L1) | — | `d72dfc2a` |
| 贵族 | `noble` | [策略](../../../packages/content/role-strategies/noble.md#L1) | — | `d72dfc2a` |
| 修行者 | `shugenja` | [策略](../../../packages/content/role-strategies/shugenja.md#L1) | — | `d72dfc2a` |
| 告密者 | `snitch` | [策略](../../../packages/content/role-strategies/snitch.md#L1) | — | `d72dfc2a` |
| 事务官 | `steward` | [策略](../../../packages/content/role-strategies/steward.md#L1) | — | `d72dfc2a` |
| 限 | `xaan` | [策略](../../../packages/content/role-strategies/xaan.md#L1) | — | `d72dfc2a` |
| 戏法师 | `alsaahir` | [策略](../../../packages/content/role-strategies/alsaahir.md#L1) | [行动](../../../packages/content/role-actions/alsaahir.md#L1) | `5820f5cc` |
| 鹰身女妖 | `harpy` | [策略](../../../packages/content/role-strategies/harpy.md#L1) | [行动](../../../packages/content/role-actions/harpy.md#L1) | `5820f5cc` |
| 公主 | `princess` | [策略](../../../packages/content/role-strategies/princess.md#L1) | — | `5820f5cc` |
| 寡妇 | `widow` | [策略](../../../packages/content/role-strategies/widow.md#L1) | [行动](../../../packages/content/role-actions/widow.md#L1) | `e0d9538d` |
| 魔术师 | `magician` | [策略](../../../packages/content/role-strategies/magician.md#L1) | — | `e0d9538d` |
| 罂粟种植者 | `poppygrower` | [策略](../../../packages/content/role-strategies/poppygrower.md#L1) | — | `e0d9538d` |
| 炼金术士 | `alchemist` | [策略](../../../packages/content/role-strategies/alchemist.md#L1) | [行动](../../../packages/content/role-actions/alchemist.md#L1) | `9402b2db` |
| 落难少女 | `damsel` | [策略](../../../packages/content/role-strategies/damsel.md#L1) | [行动](../../../packages/content/role-actions/damsel.md#L1) | `9402b2db` |
| 巡山人 | `huntsman` | [策略](../../../packages/content/role-strategies/huntsman.md#L1) | [行动](../../../packages/content/role-actions/huntsman.md#L1) | `9402b2db` |
| 痢蛭 | `lleech` | [策略](../../../packages/content/role-strategies/lleech.md#L1) | [行动](../../../packages/content/role-actions/lleech.md#L1) | `9402b2db` |
| 堤丰之首 | `lordoftyphon` | [策略](../../../packages/content/role-strategies/lordoftyphon.md#L1) | [行动](../../../packages/content/role-actions/lordoftyphon.md#L1) | `9402b2db` |
| 半兽人 | `lycanthrope` | [策略](../../../packages/content/role-strategies/lycanthrope.md#L1) | [行动](../../../packages/content/role-actions/lycanthrope.md#L1) | `9402b2db` |
| 食人魔 | `ogre` | [策略](../../../packages/content/role-strategies/ogre.md#L1) | [行动](../../../packages/content/role-actions/ogre.md#L1) | `9402b2db` |
| 传教士 | `preacher` | [策略](../../../packages/content/role-strategies/preacher.md#L1) | [行动](../../../packages/content/role-actions/preacher.md#L1) | `9402b2db` |
| 解谜大师 | `puzzlemaster` | [策略](../../../packages/content/role-strategies/puzzlemaster.md#L1) | [行动](../../../packages/content/role-actions/puzzlemaster.md#L1) | `9402b2db` |
| 村夫 | `villageidiot` | [策略](../../../packages/content/role-strategies/villageidiot.md#L1) | [行动](../../../packages/content/role-actions/villageidiot.md#L1) | `9402b2db` |
| 科学怪人 | `boffin` | [策略](../../../packages/content/role-strategies/boffin.md#L1) | — | `9402b2db` |
| 赏金猎人 | `bountyhunter` | [策略](../../../packages/content/role-strategies/bountyhunter.md#L1) | — | `9402b2db` |
| 食人族 | `cannibal` | [策略](../../../packages/content/role-strategies/cannibal.md#L1) | — | `9402b2db` |
| 异端分子 | `heretic` | [策略](../../../packages/content/role-strategies/heretic.md#L1) | — | `9402b2db` |
| 隐士 | `hermit` | [策略](../../../packages/content/role-strategies/hermit.md#L1) | — | `9402b2db` |
| 提线木偶 | `marionette` | [策略](../../../packages/content/role-strategies/marionette.md#L1) | — | `9402b2db` |
| 灵言师 | `mezepheles` | [策略](../../../packages/content/role-strategies/mezepheles.md#L1) | — | `9402b2db` |
| 小精灵 | `pixie` | [策略](../../../packages/content/role-strategies/pixie.md#L1) | — | `9402b2db` |
| 瘟疫医生 | `plaguedoctor` | [策略](../../../packages/content/role-strategies/plaguedoctor.md#L1) | — | `9402b2db` |
| 政客 | `politician` | [策略](../../../packages/content/role-strategies/politician.md#L1) | — | `9402b2db` |
| 牙噶巴卜 | `yaggababble` | [策略](../../../packages/content/role-strategies/yaggababble.md#L1) | — | `9402b2db` |
| 报丧女妖 | `banshee` | [策略](../../../packages/content/role-strategies/banshee.md#L1) | [行动](../../../packages/content/role-actions/banshee.md#L1) | `42c628b0` |
| 工程师 | `engineer` | [策略](../../../packages/content/role-strategies/engineer.md#L1) | [行动](../../../packages/content/role-actions/engineer.md#L1) | `42c628b0` |
| 魔像 | `golem` | [策略](../../../packages/content/role-strategies/golem.md#L1) | [行动](../../../packages/content/role-actions/golem.md#L1) | `42c628b0` |
| 帽匠 | `hatter` | [策略](../../../packages/content/role-strategies/hatter.md#L1) | [行动](../../../packages/content/role-actions/hatter.md#L1) | `42c628b0` |
| 卡扎力 | `kazali` | [策略](../../../packages/content/role-strategies/kazali.md#L1) | [行动](../../../packages/content/role-actions/kazali.md#L1) | `42c628b0` |
| 利维坦 | `leviathan` | [策略](../../../packages/content/role-strategies/leviathan.md#L1) | [行动](../../../packages/content/role-actions/leviathan.md#L1) | `42c628b0` |
| 街头风琴手 | `organgrinder` | [策略](../../../packages/content/role-strategies/organgrinder.md#L1) | [行动](../../../packages/content/role-actions/organgrinder.md#L1) | `42c628b0` |
| 维齐尔 | `vizier` | [策略](../../../packages/content/role-strategies/vizier.md#L1) | [行动](../../../packages/content/role-actions/vizier.md#L1) | `42c628b0` |

## 3. 通用提示词中本chat写入的正文

| 文件 / 位置 | 本chat实际改动 | 提交 |
| --- | --- | --- |
| [team-guess.md](../../../packages/llm/content/player/action/team-guess.md#L1) | 新增整份Alsaahir公开类型猜测任务说明：何时声明、合法输出、包含死者、阵营/类型区别及不确定性约束。 | `5820f5cc` |
| [common-rules.md](../../../packages/llm/content/player/action/common-rules.md#L7) | 增加recognitionCandidate说明：互认展示是候选，可能混入魔术师，不能按首位或候选类别认定真队友。该文件其他正文不归为本次写入。 | `e0d9538d` |
| [shared/common.md](../../../packages/llm/content/player/shared/common.md#L8) | 增加「互认保留不确定性」一条，说明名单不认证身份与阵营、roleInPlay不暴露来源。该文件其他正文不归为本次写入。 | `e0d9538d` |

上述五批提交没有编写或改写`storyteller-roles/`中的18张导演卡、`personas/`中的7份人设卡；现有其他发言指南、系统提示词、昵称与场景模板不能仅凭同一Git作者名字归属给本chat。

## 4. 知识资料中仍保留的93个建议章节

这些章节通过版本化`knowledge/full`接口按需读取，不等同于每轮都注入的AI角色卡。官网链接是规则出处，不意味着其中的仓库建议是官网原句。比较以整个当前章节与本chat写入时的JSON一致为准；后续提交已覆盖的旧建议不计入当前93项。

| 角色 | 当前仍保留的本chat章节 | 来源提交 | 当前文件位置 |
| --- | --- | --- | --- |
| 杂技演员 | `play` | `d72dfc2a` | [Acrobat](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L899) |
| 公主 | `counter` | `5820f5cc` | [Princess](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1442) |
| 鹰身女妖 | `bluff` | `5820f5cc` | [Harpy](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1506) |
| 寡妇 | `bluff` | `e0d9538d` | [Widow](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1632) |
| 罂粟种植者 | `counter` | `e0d9538d` | [Poppygrower](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1706) |
| 魔术师 | `counter` | `e0d9538d` | [Magician](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1775) |
| 解谜大师 | `play`、`bluff`、`counter` | `9402b2db` | [Puzzlemaster](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1838) |
| 痢蛭 | `play`、`bluff`、`counter` | `9402b2db` | [Lleech](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1866) |
| 食人魔 | `play`、`bluff`、`counter` | `9402b2db` | [Ogre](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1894) |
| 赏金猎人 | `play`、`bluff`、`counter` | `9402b2db` | [Bountyhunter](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1922) |
| 巡山人 | `play`、`bluff`、`counter` | `9402b2db` | [Huntsman](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1950) |
| 落难少女 | `play`、`bluff`、`counter` | `9402b2db` | [Damsel](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L1979) |
| 提线木偶 | `play`、`bluff`、`counter` | `9402b2db` | [Marionette](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2008) |
| 瘟疫医生 | `play`、`bluff`、`counter` | `9402b2db` | [Plaguedoctor](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2037) |
| 科学怪人 | `play`、`bluff`、`counter` | `9402b2db` | [Boffin](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2065) |
| 小精灵 | `play`、`bluff`、`counter` | `9402b2db` | [Pixie](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2093) |
| 隐士 | `play`、`bluff`、`counter` | `9402b2db` | [Hermit](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2122) |
| 半兽人 | `play`、`bluff`、`counter` | `9402b2db` | [Lycanthrope](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2151) |
| 传教士 | `play`、`bluff`、`counter` | `9402b2db` | [Preacher](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2179) |
| 食人族 | `play`、`bluff`、`counter` | `9402b2db` | [Cannibal](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2207) |
| 炼金术士 | `play`、`bluff`、`counter` | `9402b2db` | [Alchemist](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2235) |
| 灵言师 | `play`、`bluff`、`counter` | `9402b2db` | [Mezepheles](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2263) |
| 牙噶巴卜 | `play`、`bluff`、`counter` | `9402b2db` | [Yaggababble](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2291) |
| 村夫 | `play`、`bluff`、`counter` | `9402b2db` | [Villageidiot](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2320) |
| 堤丰之首 | `play`、`bluff`、`counter` | `9402b2db` | [Lordoftyphon](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2348) |
| 异端分子 | `play`、`bluff`、`counter` | `9402b2db` | [Heretic](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2376) |
| 政客 | `play`、`bluff`、`counter` | `9402b2db` | [Politician](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2404) |
| 工程师 | `play`、`bluff`、`counter` | `42c628b0` | [Engineer](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2432) |
| 帽匠 | `play`、`bluff`、`counter` | `42c628b0` | [Hatter](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2456) |
| 卡扎力 | `play`、`bluff`、`counter` | `42c628b0` | [Kazali](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2480) |
| 魔像 | `play`、`bluff`、`counter` | `42c628b0` | [Golem](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2505) |
| 报丧女妖 | `play`、`bluff`、`counter` | `42c628b0` | [Banshee](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2530) |
| 维齐尔 | `play`、`bluff`、`counter` | `42c628b0` | [Vizier](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2555) |
| 街头风琴手 | `play`、`bluff`、`counter` | `42c628b0` | [Organgrinder](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2580) |
| 利维坦 | `play`、`bluff`、`counter` | `42c628b0` | [Leviathan](https://github.com/ClockwiseDisguise/The-TickTale/blob/ab8d4c29e94113f02f8d717fb66581ca64bd71c1/packages/content/repository/roles.json#L2605) |

此前本chat在这五批提交总共写入或改写122个此类章节，现有93个保持写入版本；其余29个已由后续提交改写，不归为当前保留的原文。

## 5. 第四阶段的操作提问与选项文字

策略、行动文件留空，并不意味着运行时传给AI的所有自然语言都是空白。本轮角色实现与主持bridge新增了以下文字；这是操作任务说明，与策略建议分开列明，不能笼统声称本轮没有写任何AI可读文字。

| 文件 | 例子 | 用途 |
| --- | --- | --- |
| [cult-leader.ts](../../../packages/characters/src/townsfolk/cult-leader.ts) | 加入 / 不加入；邀请所有玩家加入邪教 | 群体操作提问与选项 |
| [psychopath.ts](../../../packages/characters/src/minions/psychopath.ts) | 处决对决：同时选择石头、剪刀或布 | 猜拳任务 |
| [boomdandy.ts](../../../packages/characters/src/minions/boomdandy.ts) | 倒数结束时，指向一名存活玩家 | 限时指人任务 |
| [al-hadikhia.ts](../../../packages/characters/src/demons/al-hadikhia.ts) | 选择生或死；选择生 / 选择死 | 串行生死决策 |
| [legion.ts](../../../packages/characters/src/demons/legion.ts) | 说书人可选择一名玩家死亡，或不杀人 | 说书人裁决任务 |
| [lil-monsta.ts](../../../packages/characters/src/demons/lil-monsta.ts) | 你是否愿意照看；共同选择本夜的照看者 | 照看任务 |
| [summoner.ts](../../../packages/characters/src/minions/summoner.ts) | 选择将成为邪恶恶魔的玩家；选择恶魔角色 | 召唤任务 |
| [storyteller-bridge.ts](../../../apps/server/src/application/storyteller/storyteller-bridge.ts) | 选择一位玩家（无prompt时的默认提示） | 主持通用bridge回退文字 |

相克策略内也有对应说书人操作提问；本节是运行时文字的代表性位置，不把它们伪装成空AI策略文件。

## 6. 当前总库存与真正的加载路径

| 目录 | 当前文件总数 | 非空 | 空白 | 归属说明 |
| --- | ---: | ---: | ---: | --- |
| role-strategies | 133（含unknown） | 126 | 7 | 其中52份非空正文来自本chat上述批次。 |
| role-actions | 74 | 67 | 7 | 其中27份非空正文来自本chat上述批次。 |
| storyteller-roles | 18 | 18 | 0 | 上述批次未改写。 |
| personas | 7 | 7 | 0 | 上述批次未改写。 |
| llm/content正文模板 | 24 | 24 | 0 | 不含README与manifest；本chat涉及前述3份模板，2份只是局部补充。 |

服务端 [player-content.ts](../../../apps/server/src/application/ai-player/runtime/player-content.ts#L11) 加载策略、行动、人设和模板；[player/prompts.ts](../../../packages/llm/src/player/prompts.ts#L80) 在发言任务中放入本牌和伪装策略，在相应非发言任务中放入角色行动卡（见同文件123–139行）。因此79份正文会参与AI决策，不只是资料展示。

第四阶段七个ID：`cultleader`、`psychopath`、`boomdandy`、`alhadikhia`、`legion`、`lilmonsta`、`summoner`。已逐文件检查两个目录下共14份均为0字节；manifest的pendingAiCopy和加载器允许该明确状态，不补默认策略。

## 7. 按用户授权清理的实际结果

- 清单内52份策略、27份行动文件全部保留，正文清为0字节；第四阶段原有14份空文件不变，合计93份空文件。
- 35个角色的93个指定知识建议章节保留为`[]`；规则、能力描述、来源修订和其他章节逐项保留，派生章节摘要同步刷新。
- 清理前后核对455个非目标文件的SHA-256完全一致，涵盖其他角色文案、导演卡、人设、通用提示模板与角色代码操作提示；167个非目标知识章节也与清理前一致。
- `pendingAiCopy`共59个角色；策略133份中74份非空/59份待写，行动74份中40份非空/34份待写。被动角色不为满足白名单而新增行动文件，缺文件和非白名单空文案仍拒绝。
- 内容版本为`content-2026-12-09.2`，知识版本为`wiki-2026-12-09.2`；未修改角色目录版本与相克规则。清理范围机器清单为ai-copy-cleanup-scope.json（历史路径 `packages/content/test/fixtures/ai-copy-cleanup-scope.json`）。
- 按用户要求，不将本次AI文案约定写入AGENTS.md；必要操作提示和其他chat的文案保留，不自动生成替代策略。

### 加载与验证补充

真实AI加载验证发现上轮小怪宝引擎ID与资源ID的拼写差异。通过公开目录的通用`publicRoleAssetId`在服务端加载边界转换资源键，卡片送回模型前映射为真实引擎ID；主持导演卡加载同样转换。不修改角色行为、卡片文件名或已有操作提示，也没有给core/room添加角色特判。

- 新回归先红后绿，覆盖被动角色只有空策略、79份零字节文件、93个空知识槽及部分保留的其他chat建议。
- content全量收集76项：73项通过、1项Windows符号链接环境跳过、2项旧文件I/O夹具触发默认5秒超时；仅这两项以15秒验收时限复跑通过，产品超时未改。
- content与server类型检查通过；授权Wiki清单核验通过，72份原文与702个原文章节未变。
- 玩家与说书人真实加载回归23项通过，验证本牌/伪装/行动卡以空字符串进入模型，必要task提示保留；内容检查CLI正常加载132个角色。
