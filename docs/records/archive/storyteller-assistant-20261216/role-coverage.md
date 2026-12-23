# 线下说书 · 全角色接入检查

2026-12-16，基于 `c5669a14`。[首版讨论稿](live-storytelling.md)采用方案 A。本页记录实现前的阻力和建议，未把现有模拟对局的测试算作线下模式验收。

**结论**　保留一张当前行动卡。最先验证说书人能否在同一屏替正确的座位作答，以及投票走到中途能否处理插入的事件。全表 132 个角色中，直接使用群体选择的有 5 个，其中 4 个存在并行分支。普通提名投票走独立流程。

## 先打通的三个环节

### 1. 谁操作、谁作答、谁收信

[模拟服务](../../../../apps/server/src/application/simulator/single-player.ts)已有虚拟座位，支持按席位发命令、读快照。玩家可以全程不用登录。当前[模式定义](../../../../packages/protocol/src/rest/single-player.ts)只有手动演练和 AI 说书。要让线下局与演练各自保留进度，应先把两者的会话分开。

[房间层](../../../../packages/room/src/game-session.ts)会校验答题归属。手动推进模式没有普通夜间超时代选，群体选择也限制本席作答。仅关闭逐项确认无法完成代录。

- 建议固定说书人视角。在该模式的服务端按当前决策找到作答席位，沿用该席原有校验。结束后返回说书人视图。重试按原决策识别，不能把旧答案交给下一人。正式多人房权限保持原样。
- **理发师**死亡，可由恶魔选择交换者。**帽匠**死亡，多人逐个选择，最后一起换角。**小怪宝**在特定变角中还会让原座位选择新爪牙身份。三处使用 `chooseFor`，都不能按行动卡标题猜作答人。
- **炼金术士**获得允许重选的能力时，玩家选择仍要经过说书人审核。保留退回重选，避免把审核当成机械确认。**酒鬼、疯子、提线木偶**按认知身份呈现玩家信息，说书人仍见真相。
- 卡片按同一次发动归组，每个步骤分别绑定决策和作答者。换角、复活、目标触发后重新读取待办。选中莽夫后先等引擎处理醉酒，再显示可告知结果。

### 2. 怎样一次记多人

[群体选择](../../../../packages/core/src/action/group-choice.ts)已经支持并行和顺序收集。并行答案到齐后才发布结果，但[现有提交接口](../../../../packages/protocol/src/rest/single-player.ts)仍按单个操作者发请求。若要一键提交，建议先核对参与名单、全部答案和当前组，再按原决策提交。中断后只补未受理项，全部处理完才离开这张卡。

| 场景 | 线下操作建议 | 必须保留的条件 |
| --- | --- | --- |
| 异教领袖 | 选择记录同意者或拒绝者，点人数较少的一方，显示双方人数，再一次提交 | 按引擎给出的完整名单录入，包含死者。区分未答和明确拒绝，不能默认全员加入。保留每席答案，假声明也可能走完整仪式 |
| 炸弹人 | 现场倒数结束后让大家保持指向。点幸存者，圈选指向他的座位，移到另一人时自动去重 | 引擎当前有 10 秒截止时间，手动推进仍会冻结群体。现场倒数与录入分开，保留未指认和平票，死者也可指认，目标限存活玩家 |
| 精神病患者 | 双方现场同时出拳后，同卡录两人的手势 | 自提名等情形对手是说书人，内部用 0 表示。不能当作缺席过滤。先完成现场出拳，避免屏幕提前揭示另一方的答案 |
| 小怪宝 | 普通情形可一键记录全体同意某人，也可逐席点不同提议 | 分歧交由引擎继续询问。罂粟种植者相关分支逐人私询，有人接手即停。魔术师相关分支可以直接由说书人指定 |
| 哈迪寂亚 | 同组只激活当前应询问的人，已答者留在回看中 | 普通夜间逐人处理生死，中途判胜即停。不能以提前填完三人的方式代替实际结算 |

**首版建议不增加按总数结算的接口。** 炸弹人当前只用数量决定结果，但已有群体决策和日志按席记录。按目标圈选既能少点，也不必用总数虚构个人指向。若现场只掌握总数，需另定记录口径。

### 3. 普通投票要保留投票过程

[举手与推进](../../../../packages/room/src/game-session.ts)和[计票结算](../../../../packages/core/src/day/voting.ts)分开。建议圆桌点人记举手，普通轮一键完成余下计票。保留按座推进的途径。发生声明或疯狂裁决时停在当前座，处理完按引擎返回的状态继续或结束。

| 如果只保留最后票数 | 会丢失的事实 |
| --- | --- |
| 管家、食人族获得管家能力 | 公开投票时主人首次有效举手后可解锁，放下手也曾经举过。只看最后的举手名单仍可能算错 |
| 报丧女妖、普通死者 | 触发后的报丧女妖可投 0、1、2 票，普通死者还要记录是否使用死亡票 |
| 军团、维齐尔、卖花女孩 | 是否有善良玩家投票、投后立即处决机会、恶魔是否投票。维齐尔判断还要用原始投票记录 |
| 街头风琴手 | 说书人记录票型与对外展示必须分开，盲投时不能直接展示说书人的计票页 |
| 猎手、落难少女、疯狂裁决 | 计票可被打断。已经封定的票不能因恢复或重试而再次计入 |

**已复现的现有问题**　[模拟器用例](../../../../apps/server/test/simulator/single-player.test.ts#L304)中五席计票完毕，首次响应仍为投票中、无待办、无处决候选。紧接着再读，已回到提名阶段，候选为 2 号。票数没有丢失。[等待结算的判断](../../../../apps/server/src/application/simulator/single-player.ts#L157)在手动模式下只要投票对象还在就提前返回。后续应只在仍有座位待计票时停下，同时保留待裁决时立即返回的行为。

## 同样影响现场主持的环节

| 环节 | 阻力与建议 |
| --- | --- |
| 按实体牌排座 | 酒鬼、提线木偶等需要区分看到的牌和真实身份。村夫可重复，堤丰之首有位置要求，卡扎力在分配前不能强求已有常规爪牙数，小怪宝没有普通起始恶魔座。开局沿用配比及位置校验，指出具体冲突座位 |
| 不在夜序上的操作 | 白天保留「点座位发起」入口。能处理公开声明、私访、短语和疯狂。假声明按声明者和时机校验，不按真实角色把入口隐藏。保留月之子未公开选择时的黄昏代选，以及炼金术士处决后、入夜前的特定窗口 |
| 口头触发 | 灵言师要记说话人，牙噶巴卜目前支持手动指定死亡，也有启用计次后限制剩余额度的分支。不要因为引入一个默认零计数而意外改变规则 |
| 私密展示 | [魔典访问](../../../../packages/room/src/grimoire-access.ts)分准备、授权查看和结束。间谍、寡妇可能看到受限或经编辑的魔典，也可能不能看。仅用获准的玩家内容展示，先遮屏再交设备，归还后结束查看。双子和互认分别按收件人展示 |
| 暂停与恢复 | [现有模拟服务](../../../../apps/server/src/application/simulator/single-player.ts)在进程内保存会话。页面重连和服务重启是不同场景。首版先验刷新能回到当前决策，无需重发。完全断网和重启后的恢复能力另议 |
| 特殊结算 | 僵怖有公开生死和实际生死之分。镇长替死还可能遇到保护。主谋、异端分子、政客等会影响最终结论。界面只展示已经公开的死讯或引擎最终裁定。不要依据圆桌存活人数自行结束 |

## 132 个角色核对表

每人按最应优先检查的一项归类，点击角色名可打开实现。同一人可能涉及多条流程，例如小怪宝兼有并行、顺序询问、转交选择和开局配置。此表只用于排查接入阻力，不作为线下实测评级。

| 优先核对内容 | 数量 | 角色 | 检查重点 |
| --- | ---: | --- | --- |
| 同时收集答案 | 4 | [异教领袖](../../../../packages/characters/src/townsfolk/cult-leader.ts)、[精神病患者](../../../../packages/characters/src/minions/psychopath.ts)、[炸弹人](../../../../packages/characters/src/minions/boomdandy.ts)、[小怪宝](../../../../packages/characters/src/demons/lil-monsta.ts) | 逐席保存，整组提交。小怪宝还要兼容私下逐人询问。 |
| 逐人、逐刀结算 | 3 | [哈迪寂亚](../../../../packages/characters/src/demons/al-hadikhia.ts)、[沙巴洛斯](../../../../packages/characters/src/demons/shabaloth.ts)、[珀](../../../../packages/characters/src/demons/po.ts) | 上一项结算后再读下一项，不能一次预填全部结果。 |
| 转交选择或分配角色 | 5 | [帽匠](../../../../packages/characters/src/outsiders/hatter.ts)、[理发师](../../../../packages/characters/src/outsiders/barber.ts)、[卡扎力](../../../../packages/characters/src/demons/kazali.ts)、[工程师](../../../../packages/characters/src/townsfolk/engineer.ts)、[召唤师](../../../../packages/characters/src/minions/summoner.ts) | 保留每次实际作答者、候选范围和是否允许保留原角色。 |
| 举手、判票与投后操作 | 6 | [管家](../../../../packages/characters/src/outsiders/butler.ts)、[报丧女妖](../../../../packages/characters/src/townsfolk/banshee.ts)、[街头风琴手](../../../../packages/characters/src/minions/organ-grinder.ts)、[军团](../../../../packages/characters/src/demons/legion.ts)、[维齐尔](../../../../packages/characters/src/minions/vizier.ts)、[卖花女孩](../../../../packages/characters/src/townsfolk/flower-girl.ts) | 保留每席票数、死亡票、首次举手和秘密计票权限。 |
| 提名、处决与声明时机 | 10 | [魔像](../../../../packages/characters/src/outsiders/golem.ts)、[公主](../../../../packages/characters/src/townsfolk/princess.ts)、[哥布林](../../../../packages/characters/src/minions/goblin.ts)、[恐惧之灵](../../../../packages/characters/src/minions/fearmonger.ts)、[城镇公告员](../../../../packages/characters/src/townsfolk/town-crier.ts)、[女巫](../../../../packages/characters/src/minions/witch.ts)、[贞洁者](../../../../packages/characters/src/townsfolk/virgin.ts)、[圣徒](../../../../packages/characters/src/outsiders/saint.ts)、[魔鬼代言人](../../../../packages/characters/src/minions/devils-advocate.ts)、[吟游诗人](../../../../packages/characters/src/townsfolk/minstrel.ts) | 先结算触发，再决定能否投票或继续提名。 |
| 主动声明与死后选择 | 7 | [落难少女](../../../../packages/characters/src/outsiders/damsel.ts)、[戏法师](../../../../packages/characters/src/townsfolk/alsaahir.ts)、[杂耍艺人](../../../../packages/characters/src/townsfolk/juggler.ts)、[呆瓜](../../../../packages/characters/src/outsiders/klutz.ts)、[造谣者](../../../../packages/characters/src/townsfolk/gossip.ts)、[猎手](../../../../packages/characters/src/townsfolk/slayer.ts)、[月之子](../../../../packages/characters/src/outsiders/moonchild.ts) | 从现场发言者进入，保留声明内容、目标、时间和可用次数。 |
| 口头事件与疯狂裁决 | 6 | [灵言师](../../../../packages/characters/src/minions/mezepheles.ts)、[牙噶巴卜](../../../../packages/characters/src/demons/yaggababble.ts)、[小精灵](../../../../packages/characters/src/townsfolk/pixie.ts)、[鹰身女妖](../../../../packages/characters/src/minions/harpy.ts)、[畸形秀演员](../../../../packages/characters/src/outsiders/mutant.ts)、[洗脑师](../../../../packages/characters/src/minions/cerenovus.ts) | 提供随时可用的说书人记录入口，区分公开和私下。 |
| 白天私访 | 4 | [解谜大师](../../../../packages/characters/src/outsiders/puzzlemaster.ts)、[渔夫](../../../../packages/characters/src/townsfolk/fisherman.ts)、[博学者](../../../../packages/characters/src/townsfolk/savant.ts)、[艺术家](../../../../packages/characters/src/townsfolk/artist.ts) | 本人问题、说书人答案和私密展示连在一起。 |
| 能力来源或认知身份变化 | 9 | [提线木偶](../../../../packages/characters/src/minions/marionette.ts)、[瘟疫医生](../../../../packages/characters/src/outsiders/plague-doctor.ts)、[科学怪人](../../../../packages/characters/src/minions/boffin.ts)、[隐士](../../../../packages/characters/src/outsiders/hermit.ts)、[食人族](../../../../packages/characters/src/townsfolk/cannibal.ts)、[炼金术士](../../../../packages/characters/src/townsfolk/alchemist.ts)、[哲学家](../../../../packages/characters/src/townsfolk/philosopher.ts)、[酒鬼](../../../../packages/characters/src/outsiders/drunk.ts)、[疯子](../../../../packages/characters/src/outsiders/lunatic.ts) | 真实角色、当前能力、作答者、获知内容分开，重新读取实际待办。 |
| 查看魔典及分发秘密信息 | 9 | [间谍](../../../../packages/characters/src/minions/spy.ts)、[寡妇](../../../../packages/characters/src/minions/widow.ts)、[邪恶双子](../../../../packages/characters/src/minions/evil-twin.ts)、[告密者](../../../../packages/characters/src/outsiders/snitch.ts)、[罂粟种植者](../../../../packages/characters/src/townsfolk/poppy-grower.ts)、[魔术师](../../../../packages/characters/src/townsfolk/magician.ts)、[国王](../../../../packages/characters/src/townsfolk/king.ts)、[守夜人](../../../../packages/characters/src/townsfolk/nightwatchman.ts)、[驱魔人](../../../../packages/characters/src/townsfolk/exorcist.ts) | 依照当时授权分人展示，允许中止、延后、补发。 |
| 选中触发、登记与信息裁量 | 10 | [莽夫](../../../../packages/characters/src/outsiders/goon.ts)、[陌客](../../../../packages/characters/src/outsiders/recluse.ts)、[占卜师](../../../../packages/characters/src/townsfolk/fortune-teller.ts)、[侍女](../../../../packages/characters/src/townsfolk/chambermaid.ts)、[女裁缝](../../../../packages/characters/src/townsfolk/seamstress.ts)、[筑梦师](../../../../packages/characters/src/townsfolk/dreamer.ts)、[数学家](../../../../packages/characters/src/townsfolk/mathematician.ts)、[将军](../../../../packages/characters/src/townsfolk/general.ts)、[女祭司](../../../../packages/characters/src/townsfolk/high-priestess.ts)、[涡流](../../../../packages/characters/src/demons/vortox.ts) | 先接受选择再取合法结果，真值、状态与实际告知分开。 |
| 开局配置与排座 | 7 | [赏金猎人](../../../../packages/characters/src/townsfolk/bounty-hunter.ts)、[村夫](../../../../packages/characters/src/townsfolk/village-idiot.ts)、[堤丰之首](../../../../packages/characters/src/demons/lord-of-typhon.ts)、[限](../../../../packages/characters/src/minions/xaan.ts)、[男爵](../../../../packages/characters/src/minions/baron.ts)、[巡山人](../../../../packages/characters/src/townsfolk/huntsman.ts)、[气球驾驶员](../../../../packages/characters/src/townsfolk/balloonist.ts) | 以剧本校验为准，区分实体抽牌与真实身份、配比和位置限制。 |
| 身份变化及接任 | 7 | [食人魔](../../../../packages/characters/src/outsiders/ogre.ts)、[农夫](../../../../packages/characters/src/townsfolk/farmer.ts)、[舞蛇人](../../../../packages/characters/src/townsfolk/snake-charmer.ts)、[麻脸巫婆](../../../../packages/characters/src/minions/pit-hag.ts)、[方古](../../../../packages/characters/src/demons/fang-gu.ts)、[红唇女郎](../../../../packages/characters/src/minions/scarlet-woman.ts)、[小恶魔](../../../../packages/characters/src/demons/imp.ts) | 更新后续夜序，按实际收件人告知，旧待办不得继续提交。 |
| 死亡、复活或延迟触发 | 15 | [痢蛭](../../../../packages/characters/src/demons/lleech.ts)、[唱诗男孩](../../../../packages/characters/src/townsfolk/choirboy.ts)、[杂技演员](../../../../packages/characters/src/townsfolk/acrobat.ts)、[贤者](../../../../packages/characters/src/townsfolk/sage.ts)、[心上人](../../../../packages/characters/src/outsiders/sweetheart.ts)、[亡骨魔](../../../../packages/characters/src/demons/vigormortis.ts)、[教授](../../../../packages/characters/src/townsfolk/professor.ts)、[祖母](../../../../packages/characters/src/townsfolk/grandmother.ts)、[送葬者](../../../../packages/characters/src/townsfolk/undertaker.ts)、[守鸦人](../../../../packages/characters/src/townsfolk/ravenkeeper.ts)、[镇长](../../../../packages/characters/src/townsfolk/mayor.ts)、[修补匠](../../../../packages/characters/src/outsiders/tinker.ts)、[教父](../../../../packages/characters/src/minions/godfather.ts)、[普卡](../../../../packages/characters/src/demons/pukka.ts)、[僵怖](../../../../packages/characters/src/demons/zombuul.ts) | 保留来源和结算顺序，区分真实生死与已公开生死。 |
| 胜负与阶段变化 | 4 | [利维坦](../../../../packages/characters/src/demons/leviathan.ts)、[异端分子](../../../../packages/characters/src/outsiders/heretic.ts)、[政客](../../../../packages/characters/src/outsiders/politician.ts)、[主谋](../../../../packages/characters/src/minions/mastermind.ts) | 走完附加日、阵营调整及胜负检查，按最终结果推进。 |
| 一般信息与首知 | 11 | [贵族](../../../../packages/characters/src/townsfolk/noble.ts)、[事务官](../../../../packages/characters/src/townsfolk/steward.ts)、[骑士](../../../../packages/characters/src/townsfolk/knight.ts)、[修行者](../../../../packages/characters/src/townsfolk/shugenja.ts)、[洗衣妇](../../../../packages/characters/src/townsfolk/washerwoman.ts)、[图书管理员](../../../../packages/characters/src/townsfolk/librarian.ts)、[调查员](../../../../packages/characters/src/townsfolk/investigator.ts)、[厨师](../../../../packages/characters/src/townsfolk/chef.ts)、[钟表匠](../../../../packages/characters/src/townsfolk/clockmaker.ts)、[共情者](../../../../packages/characters/src/townsfolk/empath.ts)、[神谕者](../../../../packages/characters/src/townsfolk/oracle.ts) | 复用现有信息候选与收信内容，逐个核对收件人。 |
| 常规选人、效果与保护 | 15 | [半兽人](../../../../packages/characters/src/townsfolk/lycanthrope.ts)、[传教士](../../../../packages/characters/src/townsfolk/preacher.ts)、[奥赫](../../../../packages/characters/src/demons/ojo.ts)、[诺·达鲺](../../../../packages/characters/src/demons/no-dashii.ts)、[水手](../../../../packages/characters/src/townsfolk/sailor.ts)、[旅店老板](../../../../packages/characters/src/townsfolk/innkeeper.ts)、[侍臣](../../../../packages/characters/src/townsfolk/courtier.ts)、[赌徒](../../../../packages/characters/src/townsfolk/gambler.ts)、[和平主义者](../../../../packages/characters/src/townsfolk/pacifist.ts)、[弄臣](../../../../packages/characters/src/townsfolk/fool.ts)、[僧侣](../../../../packages/characters/src/townsfolk/monk.ts)、[士兵](../../../../packages/characters/src/townsfolk/soldier.ts)、[茶艺师](../../../../packages/characters/src/townsfolk/tea-lady.ts)、[刺客](../../../../packages/characters/src/minions/assassin.ts)、[投毒者](../../../../packages/characters/src/minions/poisoner.ts) | 复用当前行动和被动结算，遇到实际裁量再停。 |

## 建议先验证的短场景

1. **普通代录与连锁**　投毒者一次提交后继续。占卜师选择莽夫，提交前改选无效果，提交后先处理选中触发，再给出合法答案。刷新不重复触发。
2. **不同人作答**　理发师死亡，由恶魔选两人。两名玩家各自看到自己的身份，界面始终停在说书人的同一组行动里。
3. **多人同时**　异教领袖录一名拒绝者，复盘可还原全部参与席位。炸弹人倒数后再录入，验证未指认、并列最多和唯一最多。
4. **投票中断**　主人举手后放下，管家举手，猎手声明插入，处理后核对已计座位和最后一票。另用报丧女妖检验双票。
5. **隐私和收尾**　醉毒魔典、无法查看魔典、双子分别展示。哈迪寂亚中途判胜后不再出现下一名作答者。

## 证据范围

- 从[注册表](../../../../packages/characters/src/registry.ts)逐一核对 67 镇民、22 外来者、25 爪牙、18 恶魔。与[前轮角色表](../role-interaction-audit-20261215/roles.md)去重比对 132/132，名称按前轮显示名。另查共享能力、相克规则、群体决策、投票、魔典及模拟服务。未穷举角色组合。
- 运行现有 12 个测试文件。角色层 41/41，房间层 81/81，服务端 15/16，合计 **137/138**。唯一失败见上文最后一票。仅在测试进程中临时加上“计票指针尚未走完”的判断，原服务端三文件 16/16 通过。未修改业务代码和测试文件。
- 这是接入前的代码检查和现有行为验证。线下模式尚未实现，未做线下浏览器验收。
