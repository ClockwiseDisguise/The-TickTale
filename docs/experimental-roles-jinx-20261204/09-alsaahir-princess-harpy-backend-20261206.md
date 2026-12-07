# Alsaahir、公主与鹰身女妖后端实施

日期：2026-12-06。基础提交：`2833cf4`。分支：`codex/alsaahir-princess-harpy-backend`。

## 目标与约束

接入三名 B 组角色的运行时、协议、房间权限、后端信息与日志、服务端 AI、正式相克和版本资料。新增规则仅位于角色插件和相克目录；core、room 只消费结构化通用契约，不导入角色标识、不读角色私有状态、不调用角色身份判断助手。前端操作入口继续暂缓；仅在新增协议类型影响既有日志编译时补最低限度兼容。

沿用现有独立 worktree，不操作原工作区 `codex/action-cards-unification` 的源文件、暂存区、分支和未提交改动。另一 chat 尚未合入的信息裁决接口不作为现成依赖。此阶段不推送或合并主干。

## 已确认的设计

- Alsaahir 使用通用 `teamGuess` 公开声明：`guesses: {target: PlayerRef; team: 'minion'|'demon'}[]`。声明入口允许伪装，结构与每日次数使用插件声明；实际插件通过身份登记判断当前全部爪牙／恶魔，包括死者，失败不提供错误位置，成功提交 `winClaim`。普通邪恶阵营与角色类型分开。
- 公主保存作为该能力实例的首个白天及对应提名／处决事实，不在白天按醉毒筛掉事实；夜间通过通用 `passive.suppressDeath` 判断是否限制带 `demon-ability` 来源的死亡。该限制先于防死仲裁，穿透保护不能绕过能力本身的致死限制。恶魔仍选择、投毒及执行其他能力。
- 鹰身女妖顺序选择两名不同玩家，允许死者；向第一人私密送达通用 `madnessAlignment` 信息。`onMadness` 接收证据后，使用现有 `choosePlayer` 裁决选择零至两名存活目标，数组顺序决定死亡顺序。惩罚是能力致死，不是处决。任务保留至来源下一次行动，不能在黄昏提前清除。
- 正式相克按官网 Djinn 归属登记 `vizier/alsaahir.ts`、`cannibal/princess.ts`、`al-hadikhia/princess.ts`。三个对手尚未实现，保留 `unsupported` 并验证完整组合的开局拒绝；鹰身女妖本轮官网未列独立正式条款。

## 实施计划

> 实施方式：独立角色任务由子代理编写并自测，共享宿主、协议、内容和房间接线由主任务顺序整合；各阶段通过后作规格与质量复核。

- [x] 通用契约与失败回归：在 `core/src/plugin/hooks.ts`、`core/src/journal/index.ts`、`core/src/day/public-claim.ts` 增加类型猜测；在死亡管道及预览共享纯致死限制；补齐契约校验、哲学家借用与酒鬼模拟转发。
- [x] 三个独立插件与专项测试：新增 `characters/src/townsfolk/alsaahir.ts`、`princess.ts`、`minions/harpy.ts` 及同名测试，覆盖正常、醉毒、模拟、借用、死亡／复活和换角边界。
- [x] 协议与宿主集成：通信命令、公开日志 schema、角色类型猜测投影、疯狂信息及现有自由裁决链；`room` 仅按声明提供阶段、次数和公开受理，不增加真实角色条件。
- [x] 服务端 AI：公开猜测选项消费公开候选；鹰身女妖夜选、受影响玩家信息和说书人惩罚选人接通，保留命令重放与审核权限。
- [x] 注册、相克与资料：角色注册数 90 → 93；新增三个正式相克描述及来源；更新策略／行动卡、角色资料、知识与内容版本摘要。
- [x] 全链路回归与独立复核：角色、core、room、protocol、content、LLM、server 测试和类型检查；验证日志隐私、死亡来源、架构扫描及本地文档链接。

### 关键验收用例

```powershell
# 在 packages/characters 目录执行：三角色真实宿主、借用和模拟。
node node_modules/vitest/vitest.mjs run test/alsaahir.test.ts test/princess.test.ts test/harpy.test.ts --reporter=dot
# 在 packages/core 目录执行：与具体角色无关的致死限制和第三方信息隐私。
node node_modules/vitest/vitest.mjs run test/death-restriction.test.ts test/third-party-information.test.ts --reporter=dot
# 在 packages/room 目录执行：审核、伪装、配额、命令重放和类型签名。
node node_modules/vitest/vitest.mjs run test/team-guess.test.ts --reporter=dot
```

验收覆盖完整当前角色类型（含死者）、伪装者同样受理、公主白天醉毒／夜间恢复、穿透致死限制、鹰身女妖零／一／两人有序死亡。测试使用现有生产宿主和确定性决策入口，先观察失败再实现。完整测试入口采用各包 `node node_modules/vitest/vitest.mjs run --reporter=dot`；类型检查采用 `node node_modules/typescript/bin/tsc -p tsconfig.json --pretty false`，网络回归仅使用本机端口和测试模型。

## 实施与验收记录

### 固定规则与资料

来源：[Alsaahir 3588](https://wiki.bloodontheclocktower.com/index.php?title=Alsaahir&oldid=3588)、[Princess 3684](https://wiki.bloodontheclocktower.com/index.php?title=Princess&oldid=3684)、[Harpy 3629](https://wiki.bloodontheclocktower.com/index.php?title=Harpy&oldid=3629)、[Djinn 3669](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669)。角色注册数 **93**，B 组完成 **6／20**，剩余 **14**。相克共 **18 条：6 automatic、2 assisted、10 unsupported**，位于 **12 个归属目录**。

本轮版本：`content-2026-12-06.5`、`roles-2026-12-06.3`、`wiki-2026-12-06.3`、`jinx-2026-12-06.4`。玩家增加完整类型猜测数组任务，协议升级 `player-turn-v6`；网络消息联合增加新判别项，`PROTOCOL_VERSION` 升至 **13**，发布脚本及清单同步。

### 已落实的调用链与语义

公开猜测：`SeatActionCommand／GameActionDto → RoomManager → GameSession 审核、公开配额和重放 → 公共状态目标引用 → DayBus → Alsaahir 插件登记 → winClaim → 公共胜负`。猜测中包含角色类型，不包含具体角色 ID；既有杂耍艺人的具体角色猜测独立保留。身份登记使用通用目的 `teamGuess`；未来双类型角色的登记提供方须优先返回恶魔类型，当前不宣称尚未实现的军团已获支持。

公主：`提名事实 → 带提名者的处决提交 → 插件保存首日事实 → 夜间 lethal intent → suppressDeath → 免死／穿透仲裁 → 普通死亡管道`。限制在实际夜间死亡时判断，并同时进入预览，恶魔的选择、投毒与信息效果继续正常运行。角色死亡／换角、来源醉毒和借用能力的边界由插件与能力实例决定。

疯狂信息：`Harpy 顺序夜选 → 私密 madnessAlignment 回执 → 玩家／说书人投影 → 通用 judgeMadness 证据 → choosePlayer 零至两人有序裁决 → 能力死亡 → 检查点与生死公告`。默认第三方信息不公开来源；本角色显式选择 `{revealSource:true}`，仅收件人与说书人获知来源，不造成收件人的自身能力唤醒记账。

疯狂宿主已补齐直接后果：处决后和黄昏后仍可处理直接能力死亡，通过 `executionAllowed:false` 阻止额外处决；整批死亡结束后执行 `death` 检查点，白天公告、夜间留到黎明。说书人可在辩论期裁决，投票中则经 `RoomManager → GameSession.interruptMadness → GameEngine → 投票中断通道 → judgeMadness` 串行处理。裁决期间暂停投票写入，普通死亡后恢复同一投票；发生处决或终局则取消旧计票，不追加旧提名结论或新待处决项。相同 intentId 重放不重复后果，改变内容则拒绝；已经消费的死人票不会被取消流程返还。

多个疯狂来源沿用现有短路语义：某来源返回立即处决后，本次裁决结束。说书人可用新的 intentId 再裁决剩余来源；此时额外处决被禁止，直接能力后果仍可执行。已用真实生产宿主复现 Mutant 与 Harpy 同目标组合，不会产生第二次处决。本轮不将多个来源改成一次统一合并裁决。

AI 调用链：`公开剧本与座位快照 → planPlayerActions → teamGuess 完整数组任务 → 动态 schema／输出校验 → actionCommand（operationId）→ 现有命令守卫、审核及重放`。机会按当天和公开座位绑定，对所有公开存活玩家一致开放，候选含死者；不按真实角色决定资格，不枚举完整阵容组合。任务允许跳过，恢复失败时默认保留机会，等待辩护时可被抢占；夜选与说书人惩罚使用既有选人协议。

前端没有新增三角色行动入口、选择面板或专用裁决表单；为保持新增后端协议可消费，只补既有日志和声明审核的文本映射，并同步目录数量测试。鹰身女妖惩罚继续使用现有通用说书人选人协议。

### 相克可执行范围

| 规则 | 目录 | 当前行为与解锁条件 |
| --- | --- | --- |
| 维齐尔／Alsaahir | `interactions/vizier/alsaahir.ts` | `unsupported`；等待维齐尔与公开开局公告策略，之后仅在相克插件抑制该公告。 |
| 食人族／公主 | `interactions/cannibal/princess.ts` | `unsupported`；等待食人族能力来源与历史继承，须今天由食人族提名公主，公主被处决且因此死亡。 |
| 哈迪寂亚／公主 | `interactions/al-hadikhia/princess.ts` | `unsupported`；等待哈迪寂亚死亡／复活批次，公主满足条件的当夜无人因此恶魔能力死亡。 |

三条规则均使用官方描述和空 hooks，在统一相克注册表登记，由通用剧本开局检查拒绝完整组合。仅添加未来对手插件不能自动解除拒绝；应实现相克策略并通过跨角色回归后再调整支持级别。鹰身女妖没有本轮需新增的独立官网正式相克，不把普通醉毒、疯狂或死亡交互另造为相克。

### 验证记录

2026-12-06 最终代码状态的完整后端回归如下，合计 **4189 通过、1 跳过**，没有失败：

| 包 | 通过数 | 说明 |
| --- | ---: | --- |
| `characters` | 1214 | 含三角色 100 项专项、真实借用／模拟与相克开局校验。 |
| `core` | 588 | 含致死限制、默认来源隐私、疯狂死亡批次、处决资格及投票取消。 |
| `room` | 412 | 含伪装受理、公开配额、审核／重放、投票单写者与终局。 |
| `protocol` | 177 | 包含新猜测和信息判别项。 |
| `content` | 52 | 注册、策略、行动卡、相克、资料版本与摘要。 |
| `llm` | 665 | 结构化猜测、动态 schema、恢复与提示词摘要。 |
| `server` | 878 | AI 命令到真实房间、HTTP／WS、审核投影及发布包启动。 |
| `persistence` | 203 | 存档与日志兼容；另 1 项 Redis 集成因未配置测试地址跳过。 |

类型检查覆盖工作区全部 **11 个包**并通过。既有前端日志与资料兼容回归 **177 通过**；发布产物配对与远端协议门禁 **2 通过**；`wiki:verify` 和改动 Markdown 的本地链接检查通过。主任务另独立复跑新增 core／room 宿主链 **22 项通过**、角色特判架构扫描 **2 项通过**，这些数量已包含在相应完整回归中，不重复累计。

独立只读复核覆盖三个插件、预览与实际死亡、借用／模拟、统一相克开局门控、AI→命令→审核→重放，以及疯狂→投票中断→公告→胜负。未发现遗留 Critical／Important。复核发现远端 `apply` 仍限定旧 `player-turn-v5`，已修为 v6；跨平台测试实际执行生产内联校验，先复现 v6 被拒绝，再验证 v6 放行且 v5／obsolete 拒绝。当前 Windows 环境没有可用 Bash，未运行完整 `ai-release-remote.test.sh` 事务测试；没有执行部署或其他线上操作。

12 月 6 日验收时，改动保留在隔离分支 `codex/alsaahir-princess-harpy-backend`，当时未提交、推送或合并；原工作区在 `codex/action-cards-unification`，另一 chat 的源文件、暂存区和在途接口未改动。后续按以下主干整合记录执行。

## 2026-12-07 主干整合与提交

用户要求本轮直接提交推送 `main`，后续不再自动创建开发分支。主干基础更新至 `f3406d4d`，包含另一 chat 已提交的信息计划、独立队伍登记、纯死亡预览、行动卡片及声明发布时序。原 `main` 工作区整合开始时干净，先在既有 worktree 以固定开发快照整合、解决交叉修改和验证，再将最终提交快进到 `main`；不重置其他 chat 的源码或提交。验证期间原工作区又出现轮播相关在途修改，本轮不暂存或提交这些文件。

适配保留主干契约：Alsaahir 调用 `registration.identity(player, 'team', 'teamGuess')`，读取所有玩家当前登记类型；公主的纯 `suppressDeath` 由实际死亡和主干 `previewDeath` 共用收集器，预览继续返回 `state／reasons／protected`，不调用普通免死裁决；显式公开来源沿用主干已计算的 `displayRole`，保留认知身份遮蔽。声明继续在私密结算之后公开揭示，`publicClaim` 不恢复旧的公共交付等待；只为 `judgeMadness` 增加死亡公告等待。日志消费者保留主干行动卡片元数据，仅增新消息类型映射。

主干已使用网络协议 13，因此本轮最终 `PROTOCOL_VERSION` 升至 **14**；AI 玩家协议维持 `player-turn-v6`。三角色专项 **100 项**、核心整合专项 **15 项**已通过红绿验证。默认在 `main` 开发和保留并行改动的约定已写入根目录 `AGENTS.md`。

整合复核发现并修复两处主干新入口兼容缺口：公开揭示快照也须将 `teamGuess.target` 转为座位号，私密审核和有／无 view 的揭示投影现共用结构化转换函数；公共揭示对话框补充猜测名单文本。真实会话回归覆盖审核、四种观看者的 `revealing` 快照、无 view 投影、`revealed` 结果与 AI 重放；相关房间测试改用受控时钟推进主干 2250ms 揭示门禁。角色展示描述表补上三名新角色，保留英文名称 Alsaahir 的目录链接断言；这些均为既有消费者的最低限度兼容，不增加前端行动入口或专用选择表单。

主干整合后的全部 11 包类型检查、前端发布构建、资料摘要校验及发布回归 2 项通过。三角色与相克专项 108 项、AI／DTO 专项 27 项、类型猜测房间专项 3 项、公开名单／目录兼容 11 项及注册展示覆盖 2 项通过；这些专项包含原完整回归中的用例，不重复累计。

全量测试未全绿。已在原 `main` 基础 `f3406d4d` 只读复跑失败文件，并按文件路径与完整测试名称对照；角色与房间的同一失败集合完全一致，服务端及前端按相同方式完成最终对照。本轮修复自身引入的兼容问题，保留主干既有的文案、信息计划与声明测试适配欠缺，不修改并行功能来迁就旧断言。

| 范围 | `main` 既有失败数 | 本轮验证边界 |
| --- | ---: | --- |
| `characters` | 24 | 与同一基线逐项对照；三角色和新增相克专项通过。 |
| `room` | 22 | 与同一基线逐项对照；本轮猜测及疯狂宿主链通过。 |
| `server` | 43 | 与同一基线逐项对照；本轮 AI、审核和揭示映射专项通过。 |
| `web` | 164 | 既有界面文案／选择器失败；新角色展示与揭示文本单独验证。 |

其余六个有测试的包完整通过：`core` 595、`content` 52、`llm` 673、`persistence` 203（Redis 1 项跳过）、`accounts` 196、`protocol` 180。以上取代旧基线的“4189 全绿”作为当前主干整合状态；独立只读复核的两项 Important 已修复并复测，不宣称本次提交解决了主干全部既有失败。
