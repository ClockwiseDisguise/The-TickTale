# 第四阶段后端实施与验收记录（2026-12-09）

本轮按[七角色方案](06-phase4-roles-plan.md)和[实施计划](10-phase4-implementation-plan.md)落地七角色、通用群体选择及特殊恶魔形态。前端专用操作控件继续暂缓；协议及既有日志渲染仅做必要兼容。没有自行提交或推送，保留其他 chat 的改动。

## 1. 角色范围与实际行为

| 角色 / 插件 ID | 已实现后端行为 | 内部夜序（首夜 / 其他夜） |
| --- | --- | --- |
| 异教领袖 Cult Leader / `cultleader` | 按两侧存活邻座登记阵营变阵营，混合邻座交说书人裁定；只在变化时唤醒并告知。任何玩家均可公开发起加入仪式，每天一次，死者参与不扣亡者票；有效异教领袖且全部登记善良玩家加入时，由其当时阵营获胜。 | 360 / 360 |
| 精神病患者 Psychopath / `psychopath` | 每天提名开始前公开选人击杀，醉毒使用也消耗当日机会；处决成立后与提名者封存猜拳，只有落败才进入死亡管道；平局、获胜不死，仍算当日已处决；自提名由主持 0 号对决。 | 无 |
| 炸弹人 Boomdandy / `boomdandy` | 冻结处决成立时的有效状态，死亡或防死后的处决均可触发一次；说书人保留一名恶魔与其余存活者，按普通死亡管道缩至通常三人，多恶魔局也不会保留全部恶魔；保护可能使人数超过三人。全体玩家倒数指人，截止前可改指，唯一最多者死亡，平票无人死亡。 | 无 |
| 哈迪寂亚 Al-Hadikhia / `alhadikhia` | 选择零人或恰好三人；按选择顺序逐名公告、私密决定生死并立即结算，然后才揭示下一人。最终实际全部存活才逐名杀死三人。每次生死变更后通过统一胜负检查收敛，终局后不再揭示、复活或继续下刀。 | 无 / 165 |
| 军团 Legion / `legion` | 严格多数军团开局，余下为善良角色；可登记为恶魔或爪牙；没有登记善良赞成票的提名作废；多份能力每夜只共享一次说书人夜杀。魔术师分组使用同一互认插件链。 | 4 / 171 |
| 小怪宝 Lil' Monsta / `lil-monsta` | 不占玩家角色，使用无来源绑定的主持 0 号实际能力与独立恶魔代币；所有爪牙（含死者）协商照看，私密结果不进公开日志，分歧交说书人；照看者保留原角色、能力与阵营。说书人可选夜杀，因果座位为照看者。 | 3 / 照看 3、夜杀 173 |
| 召唤师 Summoner / `summoner` | 无恶魔开局，以镇民替换恶魔名额；首夜三份善良伪装；第三夜选择玩家与恶魔角色，实际换角后同夜排入新恶魔行动。未成功造魔的死亡、失能及相克接管均由插件裁决。 | 8 / 15 |

官网固定修订：[Cult Leader 3575](https://wiki.bloodontheclocktower.com/index.php?title=Cult_Leader&oldid=3575)、[Psychopath 3622](https://wiki.bloodontheclocktower.com/index.php?title=Psychopath&oldid=3622)、[Boomdandy 3634](https://wiki.bloodontheclocktower.com/index.php?title=Boomdandy&oldid=3634)、[Al-Hadikhia 3652](https://wiki.bloodontheclocktower.com/index.php?title=Al-Hadikhia&oldid=3652)、[Legion 3648](https://wiki.bloodontheclocktower.com/index.php?title=Legion&oldid=3648)、[Lil' Monsta 3704](https://wiki.bloodontheclocktower.com/index.php?title=Lil%27_Monsta&oldid=3704)、[Summoner 3482](https://wiki.bloodontheclocktower.com/index.php?title=Summoner&oldid=3482)。相克交叉核对 [Djinn 3669](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669)。

## 2. 与原方案的规则差异

- 异教领袖成功时可使善良或邪恶获胜，不能写死善良；每日一次与死者无票参与独立于普通投票。
- 哈迪寂亚是零人或三人，不接受一至两人；选择生的死者可以复活，选择死但受保护者仍算存活。最终死亡也按顺序检查终局，避免两人存活时继续杀死恶魔，或恶魔已全灭后复活另一恶魔。
- 炸弹人的官网操作是主持从 10 倒数至 1，并未固定等于十秒。当前后端默认 `timeoutMs: 10000`，主持可暂停、延长和冻结；指人截止前允许修改。
- 小怪宝包含死亡爪牙参与；罂粟种植者组合不是单纯关闭共享草稿，而是逐名私问，直到有人接受照看。魔术师存活时改由说书人指定爪牙。
- 召唤出的恶魔当夜行动；炼金术士版本不发伪装、不选玩家，造魔前死亡邪恶获胜。炼金术士要在准备阶段明确预选这种会改变配比的能力，不能正常有恶魔开局后随机取得无恶魔开局承诺。

## 3. 通用接口与完整调用链

### 群体选择

角色 `ctx.collectChoices` → core `action/group-choice.ts` → 标准 `DecisionGateway` → room `game-session` / `room-manager` → protocol `decision.group`、`decision.options`、`game.groupChoices` → server 授权投影和 AI 行动提交。

- 支持并行/串行、封存/公开、组内草稿共享、统一期限和截止前修改；选项使用稳定 ID，选人使用座位数字，弃答为 `undefined`。
- 不读写普通提名、待处决或亡者票。串行只开当前参与者的点，不提前计算或投影后续对象。
- 并行封存结果全员落定后才逐席写入私密日志；主持作为对手时，在主持提交前遮住对方结果。日志不附真实角色、能力来源或隐藏参与者。
- 小怪宝普通协商使用封存结果与组内共享草稿；不能把“同组公开”误写为面向所有玩家的公开日志。
- 房间拥有计时器，core 不使用实时时钟。`groupChoiceClock` 绕过等待中的引擎队列，负责暂停、延长与冻结；当前会话内重连沿用同一截止时点。
- AI 复用现有合法候选、答案解析和 `decision.answer`；主持 0 号复用自动说书人 bridge。未新增角色专属 AI 判断分支。

### 处决与公开仪式

`DayDeclarationDefinition.perform` 在公开声明真实提交后执行，因此真实异教领袖和伪装发起者走同一公开仪式。能力实际资格、次数、失能和胜负仍由插件处理。

处决路径为 `executionCommitted` → `onBeforeExecutionDeath` → 普通死亡管道或防死结果 → `execution`。拦截死亡不会取消已成立的处决；投递重试保存防死决定，避免重复猜拳。精神病患者照看小怪宝时主动遵守处决死亡例外。

`ctx.checkWin()` 是插件在连续效果之间请求的通用检查端口，复用主循环胜负裁决、公开生死补齐、封卷和网关关闭。模拟能力不能终结对局；夜间调度检测终局后停止后续行动。引擎不识别哈迪寂亚名称、状态键或公告文字。

### 特殊恶魔与换角

- `setup.noStartingDemon`、`setup.virtual`、`setup.deferDemonNeighbor` 和 `majority-self` 均由插件声明。只有完整实际配比唯一匹配时才启用虚拟开局，不因剧本列出小怪宝而自动启用。
- `ctx.demons()` 统一实际恶魔与 `demonHolderSeat`；`ctx.demonHolder()` 读取代币。登记计划与纯候选查询也接入该事实，军团的 `registrationTeams` 同时用于候选合法性和调查员等实际信息消费者。
- Boffin、主谋、工程师、帽匠、理发师、国王、疯子等实际恶魔查询接到统一端口，照看者不会因仍是镇民或爪牙而从调用链消失。恶魔夜杀使用现有 `sourceSeat` 归因，贤者等死因信息可识别照看者。
- 虚拟插件通过纯规划 `planRoleMutation(source, mutation, before)` 提供替代实际角色与成功提交后的回调。core 在旧能力清理前重写并校验整批终态，失败不清旧能力、不授予虚拟能力、不移动代币。帽匠选择小怪宝时按正式相克另选爪牙。
- 非帽匠中途创造小怪宝：保留目标实际角色、能力次数与持续效果，仅创建虚拟能力并转移代币。这是官网未明确列举该转换细节时的本项目裁定，不能当作新增正式相克；工程师/帽匠把代币恶魔改为普通恶魔时，成功后移除虚拟能力并清代币。
- 炼金术士可选准备项 `ability` 在配比校验前透传所选能力的无恶魔声明；普通能力仍保留原现场选择方式。`winConditionWhileInactive` 仅开放插件终局约束，不让封能恢复夜行、登记或其他钩子。
- 延迟提线木偶在恶魔确定后经角色插件分配，保留该座位**实际已经收到**的认知身份；只读 `knownIdentityFor` 不回退到真实角色，避免酒鬼等隐藏身份泄漏。

## 4. 全部相关相克

七角色官网列表去重共 **34 组**，本轮 **33 组 automatic，1 组 unsupported**。仍沿用现有单一注册表与角色 owner 文件夹，不新增第二套映射表。

| owner / 策略位置（相对 `packages/characters/src/interactions/`） | 规则 ID / 已落地行为 |
| --- | --- |
| `boffin/rules.ts`、`pit-hag/cult-leader.ts` | `boffin-cult-leader`、`pit-hag-cult-leader`：对应来源不能使异教领袖自行转善。 |
| `plague-doctor/grant-policy.ts` | `plague-doctor-boomdandy`：改为玩家实际变成炸弹人。 |
| `al-hadikhia/`、`scarlet-woman/al-hadikhia.ts` | `al-hadikhia-princess` 复用公主标准死亡抑制，覆盖两轮死亡；`al-hadikhia-mastermind` 单独三名善良生死裁决；`scarlet-woman-al-hadikhia` 在原恶魔复活产生双恶魔时还原红唇角色。 |
| `magician/legion.ts`、`engineer/`、`hatter/` | `magician-legion` 私密互认分组；`engineer-legion`、`hatter-legion` 初始封能及中途全邪恶批量变军团。 |
| `politician/`、`preacher/`、`legion/` | `politician-legion` 可登记邪恶；`preacher-legion`、`legion-minstrel` 保留军团能力并可告知相应玩家；`legion-summoner` 批量转角。 |
| `hatter/`、`lil-monsta/`、`vizier/` | `hatter-lil-monsta` 额外选爪牙；`lil-monsta-magician` 说书人指定；`lil-monsta-poppy-grower` 串行接手；`lil-monsta-marionette` 延迟邻座分配；`vizier-lil-monsta`、`lil-monsta-psychopath` 处决死亡；`lil-monsta-scarlet-woman` 五活人接管后永久照看。 |
| `alchemist/`、`engineer/`、`preacher/`、`summoner/` | `alchemist-summoner`、`engineer-summoner`、`preacher-summoner`、`summoner-courtier`：准备配比、特殊选择/终局、暂时或独立说书人接管及恢复清理。 |
| `hatter/`、`kazali/`、`summoner/` | `hatter-summoner`、`kazali-summoner`、`summoner-pit-hag`：创造第二名存活恶魔的当夜死亡任意；`summoner-pukka` 第二夜可提前；`summoner-zombuul` 死者转僵怖已消耗首次假死。 |
| `lord-of-typhon/`、`summoner/` | `lord-of-typhon-summoner` 邻座爪牙布局；`summoner-clockmaker` 向钟表匠登记恶魔；`summoner-marionette` 延迟入场；`summoner-poppy-grower` 只选恶魔角色不选玩家。 |
| `legion/zealot.ts` | `legion-zealot`：狂热者未实现，继续 unsupported 并拒绝相关完整组合开局。 |

全局相克台账 **122 组：110 automatic / 3 assisted / 9 unsupported**。`automatic` 表示由既有说书人决策端口和插件管线自动接线，保留规则本身需要的说书人裁决。

## 5. 资料与 AI 文件边界

注册角色数 **132**。七角色概要/规则资料通过版本化知识接口提供，固定上述官方修订；本轮没有编写 AI 策略、行动示例或 play/bluff/counter 文案。

按用户明确要求，`packages/content/role-strategies/` 与 `role-actions/` 下七角色各建一个 **0 字节**文件，共 **14 个空文件**；manifest 使用七项 `pendingAiCopy` 显式白名单。加载返回空字符串，不偷偷回退 unknown 文案；旧角色空白、缺失文件、非法 ID、重复条目等仍拒绝，未放宽全局非空校验。

版本：`2026-12-09.1`。content digest `aee052078da80d821704dc49f37522158eb0e0b3bb832455a98f04a14b0f1d3a`；knowledge digest `44d327843879b156059807576fc07b339a7ae04a77f794d6b7645f0a018c80f5`；相克 digest `59e94ead23a3d0598ac4004df4933c60e0f172a3b81a19f4d34d15545cd18df5`。

## 6. 验证与已知限制

最终集中验证结果在本节收录，不将上一阶段的既有失败声称为本轮修复。定向测试覆盖群体封存、主持盲选、串行公告、倒数修改/冻结、角色失能、真正处决与死亡、虚拟换角事务、特殊配比、代币、同夜新行动、相克与合法候选。

| 验证范围 | 实际结果 |
| --- | --- |
| core 全量 | 76 文件、745 测通过；最终互认计划调整后，`system-recognition` 与 `game-engine` 20 测再通过。 |
| characters 集中定向 | `phase4-choices-roles` 18、`phase4-prepared-alchemist` 3、`phase4c-special-forms` 43、`marionette-deferred` 8、`phase3c-roles` 37、角色契约 10、文档镜像 10，共 129 测通过。另国王 21、疯子/Ojo 1 测通过。 |
| room 定向 | 特殊准备、设置选择、恶魔设置队列、会话、投票规则、说书人追踪、架构边界 7 文件共 51 测通过。队列专项改用军团真实多数配比、小怪宝真实虚拟配比；发现并修复了声明关闭伪装后计划仍残留空伪装行动卡的问题。 |
| server 与 AI 实际链路 | 群体选择 5、说书人 bridge 3、AI 行动 20、决策 mapper 10，共 38 测通过。 |
| content | 第四阶段资料、相克台账、空文案白名单 3 文件、11 测通过；14 文件实际大小均为 0 字节。 |
| 既有日志兼容 | Web 日志渲染 169 测通过；未新增专用角色操作控件。 |
| 类型检查 | core、characters、room、protocol、llm、content、server、web 八包通过；收尾修改涉及的包再次检查。 |
| 解耦与审查 | 扩展 AST 架构检测至七角色，检查 core、room、communication、协议和服务端投影；通过。集中审查发现的私密照看泄露、多恶魔爆炸、罂粟正式 ID、连续效果终局、串行整组冻结五项均修复并有回归；`git diff --check` 通过。 |

验证使用各包本地 `node node_modules/vitest/vitest.mjs run …` 与 `node node_modules/typescript/bin/tsc -p tsconfig.json --pretty false`，未安装依赖。按本次减少重复步骤的要求，没有重新跑 characters、room、LLM 的全部既有套件；[第三阶段既有失败记录](08-phase3-known-failures.md)未在本轮宣称修复。

- 前端二选一/猜拳/协商意向、倒数与主持计时控件没有开发，当前可经协议、后端宿主或 AI 链使用。
- 断线恢复覆盖当前房间会话；本轮未增加进程重启后的组计时持久化。草稿持久化保留标准 `onUpdated` 接口。
- 炼金术士无恶魔能力预选已经有后端校验入口，Web 准备面板暂缓。
- 其他 chat 的并行改动保留；未自动新建分支、提交或推送。
