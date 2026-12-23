# Batch 1A、2D、2A 实施记录

实施工作区：现有 `main` 工作区。未创建分支、未提交，保留其他 chat 的并行改动。

## 角色与规则

- `puzzlemaster` 解谜大师：`onSetup` 在首夜准备时建立来源化醉酒，不占玩家夜醒槽位；死后保留，换角结束。私访 `puzzlemaster` 请求的 `question` 为座位数字；一次猜测的告知与登记共用信息计划，猜错只允许非恶魔信息。纯投影只使用本人的可见收据，模拟使用也会消耗认知中的次数。
- `lleech` 痢蛭：首夜 52，其他夜 178。记录宿主并建立可随来源醉毒暂停的中毒；宿主活着免死，宿主死后联动死亡。醉毒期间宿主死亡，来源恢复时补结算。实现 Slayer 宿主射杀与 Mastermind 额外日；后者撤销宿主中毒并停止痢蛭夜杀，主谋换角后不会卡住游戏。
- `ogre` 食人魔：首夜 296。真实借用也可执行，模拟不能改阵营，醉毒仍执行，不跟随朋友之后的阵营变化。Spy 固定邪恶、Recluse 邪恶登记时通知、Pit-Hag 创造邪恶食人魔不能自行变善良均在相克目录实现。
- `bountyhunter` 赏金猎人：首夜和其他夜均 288，复用 `one-evil-townsfolk`。按实际告知的目标推进链条，错误目标死后同样推进，排除已告知座位；没有未告知的合法邪恶候选时不抛错。Philosopher 获得能力时可由说书人选择一名镇民变邪恶并通知。
- `villageidiot` 村夫：首夜和其他夜均 284，`maxInstances: 3`。多份能力只有一名永久醉酒，其他村夫死亡不解除该醉酒，醉酒承担者换角时解除。Pit-Hag 可在有备用标记时创造额外村夫，并允许重新指定醉酒者。
- `lordoftyphon` 堤丰之首：首夜设置槽位 2、夜杀 174，声明额外一个爪牙、任意外来者数量与邪恶角色连续且恶魔处于内部的座位约束。中途创造不重新约束座位。
- `lycanthrope` 半兽人（计划中的“狼人”）：夜晚 148，准备期选 Faux Paw；外部登记覆盖其阵营为邪恶但不改变真实阵营。只有实际杀死登记善良目标后才阻止当夜恶魔死亡意图，不影响爪牙杀人与下一夜。
- `preacher` 传教士：首夜和其他夜均 46，按本次登记的爪牙类型命中；Spy 登记为镇民时不被传教。使用独立能力禁用层，不通过中毒代替，通知仅发给被选中的爪牙。来源醉毒暂时恢复目标，死亡/换角结束禁用。

官网核对日期：2026-12-08。来源为官方 Wiki 的 `Puzzlemaster`、`Lleech`、`Ogre`、`Bounty_Hunter`、`Village_Idiot`、`Lord_of_Typhon`、`Lycanthrope`、`Preacher` 页面。

与原计划的规则修正：痢蛭现行文字允许首夜选择任意玩家，且死亡条件是宿主处于死亡状态；局中成为痢蛭仍只选活人。食人魔不需要新的 silent 原语，现有 `changeAlignment` 只写真相，私密通知由插件显式调用。解谜大师是外来者，涡流不会强制其信息错误；借用时按能力角色类型判断。半兽人的中文名称采用现有 `CharacterSkills.md` 镜像名称。

## 正式相克导出

- `interactions/lleech/index.ts`：`lleechInteractions`。
- `interactions/ogre/index.ts`：`ogreInteractions`。
- `interactions/bounty-hunter/index.ts`：`bountyHunterInteractions`。
- `interactions/lord-of-typhon/index.ts`：`lordOfTyphonInteractions`。
- `interactions/preacher/index.ts`：`preacherInteractions`。
- `interactions/pit-hag/ogre.ts`：`pitHagOgre`。
- `interactions/pit-hag/village-idiot.ts`：`pitHagVillageIdiot`。

`phase12-a.ts` 和 `phase12-d.ts` 仅为测试兼容薄聚合，不包含规则实现。生产源码从 `@ticktale/content/interaction-rules` 读取正式描述，不依赖 `artifacts/`。

本批新增可执行 ID：`lleech-slayer`、`lleech-mastermind`、`ogre-spy`、`ogre-recluse`、`pit-hag-ogre`、`bounty-hunter-philosopher`、`pit-hag-village-idiot`。Boffin/Ogre、Boffin/Village Idiot 与 Heretic/Lleech 由其他实施者统一整合。Kazali、Summoner、Legion、Vizier 未实现的组合显式标注 `unsupported`。

## 通用底座补充

开局解释器支持 `maxInstances`、`seatTopology: 'evil-contiguous-demon-interior'`、`setup.dynamic(view, choices)`，动态字段限 `extraRoles` 和 `outsiderDelta`。严格校验和配比查询使用同一解释器；随机规划先解析认知选择、数值选项和必带角色，再抽普通名额。增加通用 `setupAllowed` 相克约束，核心不判断具体角色 ID。

独立审查确认并修复虚拟座位 0 的死亡保护日志崩溃：内部保护结算保留虚拟载体，`death.resolved.preventedBy` 与 `bypassedPreventions` 的说书人来源映射为 `seat: null`，绝不在玩家表中插入虚假座位。普通保护、穿透与死亡限制均有真实回归。

## 验证

均使用包内 `node node_modules/vitest/vitest.mjs` 和 `node node_modules/typescript/bin/tsc`，未调用 pnpm。

- 八角色专项：4 文件，38 项通过；新增行为先红后绿，包括借用、模拟、醉毒、死亡与换角。
- 核心开局：`phase2d-setup`、`setup`、`game-setup`、`setup-integration`，88 项通过。
- 虚拟座位归因及死亡管道：`storyteller-death-attribution`、`death-resolver`、`granted-abilities`，26 项通过。
- Room 恶魔开局队列：15 项通过。Typhon 场景调整为合法的额外爪牙与连续座位后，仍验证真实互认/伪装队列顺序。
- `@ticktale/characters` TypeScript 最近一次检查通过。官方 registry 实际构造并返回 117 个角色。

全量 characters 历史运行报告保存在忽略的 `artifacts/phase12-a-full-results.json`，运行时为 1341 通过、46 失败。失败包含旧预览/登记夹具、过时的注册数量与相克支持状态断言，以及其他并行实施正在修复的项目；不能把本报告的专项通过当成全仓库通过。最终全量结果由主实施者重新验证。

前端专用交互仍按用户要求暂缓。本实施范围没有未上报的核心端口缺口；虚拟座位显示与协议消费端由主实施者整合。

## 追加：虚拟说书人选人完整链

新增服务端 `rooms/storyteller-granted-choice.test.ts`：真实 Room Session 为说书人授予 Poisoner，在夜晚开启选人，经 `mapGameSnapshot` 和完整 `snapshotSchema` 校验，再提交目标与确认，验证实际中毒。原先 `decideFor` 的 `actorSeat: 0` 会直接令 `mapDecision` 抛出正整数协议错误；现改为说书人决策省略玩家 actor 元数据，Room 行动账本不把虚拟座位建为玩家行动，mapper 兼容旧的零座位元数据。

该测试同时验证真实玩家表没有 0、说书人不计入 `nightAwakened`、普通玩家与公开旁观者无法看到该决策和 Poisoner 操作卡。此完整链回归通过，服务端 TypeScript 检查通过。
