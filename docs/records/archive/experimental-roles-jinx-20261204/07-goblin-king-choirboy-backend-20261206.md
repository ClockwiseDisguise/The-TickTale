# 哥布林、国王与唱诗男孩后端实施

> 记录中的版本、支持状态和验证范围均以当时为准。当前处理方式见[现行相克契约](../../../reference/rules/interactions.md)。

日期：2026-12-06。承接 B 组评估；本轮实现 `goblin`、`king`、`choirboy`，未验前端操作。

> 提交复验更新（2026-12-06）：本次提交已在独立 worktree 完成后端全量回归及八包类型检查，详见[分步提交及验证记录](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/experimental-roles-jinx-20261204/08-backend-staged-submission-20261206.md)。文末保留的并行接口过渡期失败属于原共享工作区的历史检查。

## 目标与约束

角色行为位于各自插件，相克位于官网归属目录。core 和 room 只消费通用声明与接口，不导入角色标识，不读取角色私有状态，不调用返回某个角色身份判断的上游助手。

哥布林允许任意玩家在自己被提名且尚未投票的窗口公开宣称；只有实际能力实例决定是否因当天处决获胜。国王向恶魔私密说明自己的身份，在死亡人数达到门槛时提供存活角色信息。唱诗男孩在恶魔能力实际杀死国王时获得对应恶魔玩家信息。醉毒、涡流、借用、模拟、死亡、复活和换角需有明确行为。

## 当时的接口与范围

信息标签为 `kingRole`（仅角色）、`kingKnown`（仅玩家）、`choirboyDemon`（仅玩家）；声明约束为 `nomination: 'nominee'`，相克候选查询为 `characterCandidates({ purpose, candidates })`。

本轮不建设通用附加能力授予、利维坦或暴乱运行时，夜间魔典改造未纳入本次验证。不能通过仅修改支持状态伪装这些依赖已经完成。

## 三角色交付

正式角色注册数由 87 增至 **90**。国王和唱诗男孩加入酒鬼模拟池；角色导出、资料、3 张策略卡和 1 张哥布林主动卡已经接通。角色资料版本为 `roles-2026-12-06.2`，知识校验版本为 `wiki-2026-12-06.2`，内容版本为 `content-2026-12-06.4`。原始授权 Wiki 镜像仍覆盖基础 72 角色，新增角色使用仓库摘要与官方固定修订。

| 角色 | 实际行为与边界 | 代码 |
| --- | --- | --- |
| 哥布林 | 自己被提名后、投票前可公开宣称；当天被处决即按自身真实阵营提出胜利声明，不要求死亡。人人均可伪装，死亡玩家也可作同样公开宣称，以兼容死后保留能力。每次重新被提名须重新宣称。处决时醉毒不触发，处决后才施加的醉毒不撤销已成立结果 | [插件](../../../../packages/characters/src/minions/goblin.ts)、[专项测试](../../../../packages/characters/test/goblin.test.ts) |
| 国王 | 每夜死亡人数不少于存活人数时得知一个存活角色，不附带玩家座位；人数采用角色登记后的表面生死，角色候选经过身份登记。32 时段向恶魔私密说明谁是国王，286 时段提供普通信息；局中创建、复活及新恶魔实例有通知去重，模拟国王不会通知真实恶魔 | [插件](../../../../packages/characters/src/townsfolk/king.ts)、[专项测试](../../../../packages/characters/test/king.test.ts) |
| 唱诗男孩 | 设置要求国王在场；恶魔能力实际杀死国王才记录杀人恶魔座位，普通处决、爪牙击杀、防死不触发；238 时段送达信息，白天恶魔击杀保留到下一夜。死亡身份先使用事件快照，其他玩家允许通过角色登记被识别为国王 | [插件](../../../../packages/characters/src/townsfolk/choirboy.ts)、[专项测试](../../../../packages/characters/test/choirboy.test.ts) |

国王与唱诗男孩的信息按候选集合处理醉毒和涡流：错误信息不只排除一个参考答案，而是排除整组真实候选。哲学家借用国王能力仍须向恶魔说明这一能力，但哲学家角色本身不会因此变成国王，死亡也不会仅凭借用了国王就触发唱诗男孩。

官方固定依据：[Goblin 3631](https://wiki.bloodontheclocktower.com/index.php?title=Goblin&oldid=3631)、[King 3562](https://wiki.bloodontheclocktower.com/index.php?title=King&oldid=3562)、[Choirboy 3577](https://wiki.bloodontheclocktower.com/index.php?title=Choirboy&oldid=3577)。

## 四条正式相克

| 规则与目录（相对于 characters/src/interactions） | 支持状态 | 实施内容 |
| --- | --- | --- |
| `cerenovus-goblin`，`cerenovus/goblin.ts` | automatic | 洗脑师提交普通镇民／外来者候选到 `characterCandidates`；相克按绑定能力扩展哥布林候选，分发器只保留剧本内角色并去重。借用洗脑师同样消费该接口 |
| `plague-doctor-goblin`，`plague-doctor/goblin.ts` | unsupported | 登记“说书人本应获得哥布林能力时改为爪牙获得且知情”；等待瘟疫医生与独立能力授予 |
| `leviathan-king`，`leviathan/king.ts` | unsupported | 登记利维坦在场时国王只需至少一名死者的门槛；等待利维坦运行时及门槛策略 |
| `riot-king`，`riot/king.ts` | unsupported | 登记暴乱在场时国王只需至少一名死者的门槛；等待暴乱运行时及门槛策略 |

来源：[Djinn 固定修订 3669](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669)。唱诗男孩本次没有独立正式相克条款，不另造规则。

规则集为 `jinx-2026-12-06.3`，共 **15 条：6 automatic、2 assisted、7 unsupported**，分属 10 个角色目录。空 `hooks` 的待支持条款仍由统一机制拒绝相关完整剧本开局，已经通过局部测试插件模拟“未来对手已注册”来验证，不能因对手插件出现就悄然放行。

## 宿主通用接口与完整调用链

### 宣称窗口

`通信／协议 custom 声明 → RoomManager → GameSession → assertCommand → validatePublicClaim → 插件声明策略 → DayBus → 实际角色插件`。哥布林使用 `{type:'custom',tag:'goblin'}`，沿用 envelope `intentId` 与房间审核、重放机制。

`DayDeclarationDefinition.nomination: 'nominee'` 只要求当前公开提名的被提名者；`stages` 与 `interrupts` 仍由插件声明。核心在投票打开前写入通用 `votingStarted` 标记，不能在票尚未结算时继续借用宣称窗口。投票打开失败恢复原窗口，正常完成关闭窗口。所有玩家采用同一受理规则，不检查实际哥布林身份、醉毒或保留来源。

DayBus 对有保留链接的死者继续交付公开事实，即使来源暂时醉毒；插件用 `ability.active` 判断实际效果。计票修改仍要求有效保留能力。这样不会遗漏“暂时失效时听到宣称、恢复后被处决”的合法事实，也不需要读取哥布林私有状态来补记。

另增通用 `onExecutionCommitted`，在死亡防护和死亡反应之前交付已提交的处决事实，不额外发布一次公开处决。哥布林与恐惧之灵在此记录当时的资格及胜方，后置 `onExecution` 不重新用事后醉毒覆盖已经成立的结果；哲学家与酒鬼转发此钩子。哥布林仍要求白天，白天宣称后在夜间被疯狂处决不会触发。该阶段解决吟游诗人后置施醉影响三角色同时胜利的问题，角色名称仍只出现在插件层。

### 死亡、信息与隐私

`恶魔攻击 → 通用死亡管道 → deceasedIdentity 快照 → onOtherDeath → 唱诗男孩待发信息 → 正常夜间时段 → 信息决策 → information.received → 房间按观察者投影 → protocol／服务端 AI`。

`DeathEvent.deceasedIdentity` 在死者自己的回调之前冻结角色及可用的团队信息。死者回调内换角不会把“死于国王身份”改成新身份，也不会把非国王在死亡后变成国王误认成国王被杀。字段不承担角色识别，唱诗男孩自己的插件解释其语义。

`kingRole` 只含角色 ID，`kingKnown` 和 `choirboyDemon` 只含必要的玩家引用。国王通知不计入接收恶魔或国王因自身能力醒来的统计。真实房间测试从每个席位、说书人和观众的 `journalPage` 读取，检查信息在审批前、238 时段后及黎明后的隔离。

唱诗男孩的待发信息在 238 时段统一处理，避免恶魔同次行动或连锁死亡随后杀死唱诗男孩却仍向其发信；当前已接入相关死亡来源均在此前。未来增加晚于该时段的恶魔致死来源时，必须同步设计夜间补排／收尾交付，不能直接沿用后清空待发信息的流程。

### AI 适配

服务端 AI 仅用公开的辩论阶段和当前提名，为被提名者提供可跳过的哥布林宣称选项；任意认知角色和死者均可假称。选项绑定日、提名者、被提名者，通过已有 `optionCommands` 生成命令；没有给引擎或房间提供任何“是否哥布林”的助手。投票后、其他被提名者、忙碌与审核等待窗口都不提供该选项。真实房间绑定测试覆盖审核与 `operationId` 重放。

## 同时胜利与既有角色衔接

独立复核发现，恐惧之灵实际提名并处决已宣称的哥布林时，两项能力同时给出相反胜方；原来按座位逐个覆盖判词会改变结果。现新增通用 `hooks.winClaim`：先收集独立的角色能力胜利声明，同层相反声明按善良优先聚合，角色能力声明优先于基础条件；再交给 `hooks.winCondition` 处理限制、变换或延后。理由使用稳定顺序，不让座位决定胜方。

哥布林、恐惧之灵、圣徒、呆瓜、涡流和镇长迁移独立声明；镜像双子、主谋分开声明与约束，哲学家转发两个钩子。`WinCheckEvent.abilityClaim` 告知延后机制当前已有独立能力胜利，避免主谋把其他能力已成立的胜利误当作普通恶魔死亡延期；镜像双子的存活双子限制仍在约束阶段处理。审计记录 `abilityKey: 'winClaim'`，没有增加角色名称分支或伪造“哥布林／恐惧之灵相克”。

同时胜利通则出处：[主规则书，第 18 页镜像](https://villacuervos.es/static/files/BOTC_Main_Rulebook_-_V1.pdf#page=18)。测试覆盖交换哥布林与恐惧之灵座位、镜像双子配对且处决死亡／处决未死，以及加入吟游诗人的三方组合；后置施醉不撤销处决时已成立的胜利，处决前中毒仍正常使能力失效。

## 验证

新增架构检查扫描 core、room 全部生产源码及通信、协议、服务端映射：排除数据标签与类型声明后，不允许三名新角色的标识、角色识别助手或角色实现导入。白天既有架构检查也继续运行。

| 检查 | 本轮结果 |
| --- | --- |
| core 全量 | 53 个文件、570 项通过，含处决提交前后顺序与仅一次公开处决记录 |
| characters 稳定阶段全量 | 77 个文件、1,105 项通过；后续夜间处决反例另行先红后绿 |
| 三角色及相克最终专项 | 8 个文件、85 项通过，包含夜间处决、三方胜负、借用模拟、消息 schema 与公开语义 |
| room 最终全量 | 35 个文件、403 项通过，包含新增隐私与架构检查 |
| protocol 全量 | 14 个文件、175 项通过 |
| content 全量 | 8 个文件、47 项通过、1 项既有跳过 |
| LLM 全量 | 20 个文件、650 项通过，发生于并行接口改动之前 |
| server 全量 | 56 个文件、845 项通过；最后通用处决阶段变更后另复验 AI、映射和发布相关路径 |
| server 最终定向复验 | 4 个文件、55 项中 53 项通过、2 项 Artist 私访相关失败；哥布林 AI 文件 28 项、快照映射和发布文件均通过，Artist 失败发生于并行信息裁决接口改造期间 |
| 发布脚本 | `node --test scripts/ai-release.test.mjs`，1 项通过 |
| 架构、资料与文档 | 本轮角色标识／导入检查、相克版本与摘要、163 个本地链接及 `git diff --check` 通过 |

并行迭代期间引入 `identityMayRegister`、主观信息／渔夫裁决表单及新日志事件；最终 characters 全量因此在 General、High Priestess、Fisherman 的 7 项出现过渡期失败（75 文件通过、2 文件失败；1,100 项通过、7 项失败）。本轮三角色及相克专项另行定向复验，未将这次整体运行标记为全绿。

类型检查方面，本轮核心和角色接口阶段的 core、characters 已通过；收尾顺序检查 content、protocol、communication、room 通过，LLM 被并行接口的缺失实现及新增分支阻塞。server 最终单独检查也因新 `information.rulingRecorded` 日志渲染、`SubjectiveInformationForm`／`FishermanForm` 的 LLM 分支尚未接齐而失败。因此当前不能声称最终八包整体类型检查全部通过。

各包使用已安装入口 `node node_modules/vitest/vitest.mjs run --reporter=dot`，本机为控制资源增加 `--maxWorkers=2 --minWorkers=1`；server 使用 `--fileParallelism=false`，HTTP／WebSocket 用例仅申请本机测试端口权限。类型检查为 `node node_modules/typescript/bin/tsc -p tsconfig.json --pretty false`。未进行前端开发、构建或部署。
