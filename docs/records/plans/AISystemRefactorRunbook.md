# 血染钟楼 AI 系统重构执行手册

2026-11-21 · 实施范围：AI 玩家、AI 说书人的接线与回归、角色资料库、普通房间、网页和旧代码退场。本文是实施顺序与退场条件的主文档。四方面的行为规范见[架构设计](../archive/design/ai/old/AISystemArchitecture.md)，P0、D1–D3、P1–P8 的详细用例见[原实施计划](AISystemImplementationPlan.md)，字段级样例见[最终提示词框架](../archive/design/ai/old/AIPromptFramework.md)。前八阶段的复选框是可重跑的实施清单，“现有”表示开工时的起点。S9–S10 已按开发期直接退役决定更新。逐项证据、真实模型样本和验证边界见[集成验收记录](../validation/ai-players/ai-refactor-integration-20261121.md)。

**交付目标。** 同一普通房间可以运行任意合法数量的 AI 玩家。该说话时选对人，发言有根据，玩家能各自决定披露多少，真人能听懂并打断。整局开销可解释。最终每个座位只有一个控制者，每局只有一条 AI 玩家运行路径、一个用量归集点，每类知识只有一个发布来源。默认用 TypeScript、现有房间引擎、角色插件、WebSocket/REST、Vitest、Node.js 22+ 和 pnpm 10.8.1。

## 1. 从哪个版本开始

| 已核对的起点 | 执行决定 |
|---|---|
| 本地设计分支 `5e714f2`，本地所见 `origin/main` 为 `6b2f506`。后者已声明成员 `ai?: true`、`room.fillAiSeats`、`room.clearAiSeats` 和 `chat.typing`；仅有协议和应用接点不能证明房间已能驱动 AI。 | 开工日从当时的目标 main 建集成分支，记录实际两个 SHA，先核对 `git diff`、`git log`、`git show origin/main:docs/SimplifyGameEntry.md`。逐项复用已有的实现、迁移及测试；新增功能标记以当时源码为准。 |
| main 的合并单人对局方案分两步：普通房间先补位并验收，再切入口、下线 solo。设计分支的早期文档写过“保留单人入口”。 | 保留**一个人固定坐一席、其余席交给 AI**的完整玩法。迁移期原入口走共享实现；替代路径验证后退役 `#solo-game` 和 `/api/solo-games`。`#single-player` 与 `/api/single-player` 是一人切换多个身份、手动推进的模拟器，继续独立提供。 |
| main 已修改房间/大厅界面、Wiki 交互、战绩和历史行动日志；两条线均有严格 DTO 与现有调用者。 | 以目标 main 的页面、历史数据和数据库迁移为底，逐项接回 AI 改动。按 main 的产品口径，含 AI 玩家席的局整局不进入账号战绩或历史，包括真人参与者；纯真人席沿用原口径。AI 说书人本身不是 AI 玩家席。AI 用量另行归集。 |
| 用户提供的 11 月 19 日单局为 **142 次请求、1,169,768 token、¥2.08**，平均约 **8,238 token/次**。截图未给分任务账单、输入输出或缓存命中明细。 | 登记为用户实测、样本数 1。另存[已有用量与案例验证](../validation/ai-players/solo-ai-tasks-1-3-20261118.json)和[五对 Wiki 发言对照](../validation/role-knowledge/ai-wiki-knowledge-20261119.json)。后者的总 token 增幅 19.6% 仅属该样本。这三组材料分开，重构的费用结论须来自同条件配对。 |

**执行单位。** 每个 S 步可独立评审。先写表中约束的失败用例，再实现、从正常入口验证、移交结果并提交。资料资产与房间改动可以并行合并；不得在主线启用缺少前置验收的入口。人工整局体验沿用历史“任务 8 暂缓”，自动对局、故障注入、上线前回滚演练仍是必经项。本文不要求恢复那局已丢失的聊天，也不要求新建全量对局存档。

## 2. 完成后的目录和职责

下树仅列相关路径。`+` 是拟新增的落点，`~` 是在原模块演进，`=` 是保留职责。大括号表示同目录并列文件。包内私有模块由所属包的公开出口组装，Web 和服务器不深引别的包内部文件。

```text
packages/
  core/                                                    = 规则事件、合法状态和基础类型
  room/src/
    {room,room-manager,lobby,chat-log}.ts                  ~ 成员、权限、动作结算、幂等投递
    {storyteller-control,automated-host}.ts                = 待裁决题、恢复和主持生命周期
  protocol/src/{dto/room.ts,envelope.ts,rest/rooms.ts}      ~ 一个受校验的房间成员/命令协议
  protocol/src/rest/single-player.ts                       = 独立模拟器协议
  characters/
    scripts/{wiki-import,wiki-verify}.ts                   + 维护时导入、重建和语义检查
    src/knowledge/
      manifest.json                                        + 知识版本、来源修订、覆盖和哈希
      full/{roles,articles}/                               + 网页完整章节与规则文章
      brief/                                               + 按角色/用途审核的断言包
      catalog.ts                                           + readFull / selectBrief 的版本化查询
    src/{public-role-descriptions,registry,reference}.ts     ~ 规范 ID、公开能力、插件与已实现机制
  llm/src/
    client/chat-completion.ts                              ~ 每次实际出站的唯一预算检查与回执回调
    player/{provider,prompts,types,validation}.ts           ~ 玩家 speak / decide、契约、校验、修复
    player/{evidence,context,task-context}.ts               ~ 本席证据和本次任务的提示投影
    player/{role-selection,role-mechanics,disclosure}.ts    ~ 候选与机制；新增 disclosure 管理披露规则
    player/{chat,speech-text,speech-timing}.ts              ~ 发言格式、可读性与纯时长计算
    storyteller/{provider,fixed-answer,prompts/}           = 独立主持契约、固定题和裁量题
apps/
  server/src/
    ai-player/
      presets/
        manifest.json                                        + 默认 ID、版本、哈希和相容知识版本
        timing/standard.json                                 + 房间节奏（毫秒）
        strategy/balanced.json                               + 每席策略倾向
        styles/check-wording.json                            = 已收录的风格样本，S8 接入玩家发言
      runtime/
        player-presets.ts                                    + 加载与校验本地预设，按局和本席投影
        room-ai-runtime.ts                                   + 每局登记及回收、席位绑定、时钟入口
        room-ai-players.ts                                   ~ 从旧 services 迁入，执行本席任务
        room-ai-memory.ts                                    + 处理已送达/已受理事件，管理每席账本
        room-ai-delivery.ts                                  + 机会、公聊单组、暂停/取消、私聊额度
        {room-ai-player-reference,room-ai-vote-evidence}.ts   ~ 随玩家控制器迁入，提供本席依据
    server.ts                                              ~ 组合依赖、模型凭据和知识清单
    application/create-application.ts                      ~ 普通房间开局、终局、销毁的唯一接点
    application/services/
      room-game-usage.ts                                   + 归集玩家和主持的传输回执
      {room-llm-storyteller,storyteller-bridge}.ts          = 主持凭据/待答恢复与受限桥接
      single-player.ts                                     = 一人多席模拟器
  web/src/features/
    lobby/  game/room/  game/adapter/  game/panels/        ~ 准备房间、成员、正式操作、公私聊
    wiki/                                                  ~ 本地完整章节阅读、深链及出处
    single-player/                                         = 多席模拟器页面
packages/{room,protocol,characters,llm}/test/               ~ 规则、协议、知识、提示与契约测试
apps/{server,web}/test/                                    ~ 正常入口、假时钟、UI、回滚与退场测试
docs/records/validation/                                           = 小型可复现的验证摘要与来源清单
```

**边界。** 房间引擎独占身份真相、可见性和行动结算。`room-ai-runtime` 以 `roomId/gameId` 维护绑定和时钟；`room-ai-delivery` 独占发言机会与投递队列；`room-ai-memory` 按已送达事件更新，关闭随局释放。LLM 包仅接受投影、合法菜单、资料短卡及注入的传输；不能访问房间管理器。角色包不导入 Web、服务端或 LLM。网页按角色/章节懒读全版；独立的短卡出口与构建检查防止 AI 或首屏意外打入全量正文。部署版本清单把应用提交、协议/提示契约、知识清单、玩家预设清单与材料哈希绑定到本局。

| 八层 | 落点与单向交接 |
|---|---|
| L0 规则、L1 状态与记忆 | 引擎输出有权限的事件。记忆服务按席归集见闻、证据来源和已送达承诺；草稿只能留在本席。 |
| L2 知识、L3 决策 | 根据公开剧本、任务和本席情况选择短卡。provider 在本次发言或行动内决定沉默、披露、询问、伪装或合法动作。 |
| L4 校验、L5 表达 | L5 的风格随同一次发言生成。L4 检查最终中文、受众、规则表述、候选和合法菜单；说过要投票与实际投票分别记录。 |
| L6 调度、L7 展示 | 调度选一席、办一次任务，逐泡投递。浏览器只显示本席获准收到的正式消息；AI 说书人另从待答题取限定视图。 |

**实施时的四个编辑入口。** 下表的 `timing/`、`strategy/`、`styles/` 都相对于 `apps/server/src/ai-player/presets/`，共享角色资料的路径相对于仓库根。`runtime/` 指 `apps/server/src/ai-player/runtime/`。风格文件的可复制 JSON、选句规则和实际入模样例见[架构设计中的风格预设](../archive/design/ai/old/AISystemArchitecture.md#player-style-preset)。

| 变更需求 | 维护者编辑 | 框架必须保持的行为 |
|---|---|---|
| 放慢独自一人阅读时的节奏 | `timing/` 的气泡间隔、同席冷却及环境发言间隔 | 真人打断、机会优先级、截止、每桌 AI 私聊额度仍由调度器执行。 |
| 更新某角色的伪装建议 | `packages/characters/src/knowledge/` 的来源快照对应章节、经审核短卡及清单 | 引擎能力、各席可见事件、证据出处和投递受众保持原有权限。编辑从维护导入与审核流程进入。 |
| 让一席更愿意先听别人说 | `strategy/` 中受支持选项的偏好权重 | 决策仍结合本局证据，可全报、半报、隐瞒或假跳；实际动作只走当时合法菜单。 |
| 改善“先核对措辞”玩家的说话习惯 | `styles/` 的 `default`、`when` 与可选 `examples`，例句数量为 0、1 或 2 | 只有本席本次 `speak` 可带口吻，披露范围、证据、票向和账本由对应模块掌管。 |

## 3. 实施顺序和每步交接

依赖关系：**S0 → S1 → S2 → S3** 是房间线；**S0 → S4** 是资料线；**S2 → S6** 是记忆线。**S3 + S4 → S5；S5 + S6 → S7 → S8 → S9 → S10**。S3 与 S9 两次使用同一份人数矩阵，能区分房间绑定故障与行为引起的停滞。每个框合并前保存实际执行的测试数、构建 SHA、种子和结果；未通过该步就保留上一个可运行节点。

### S0　锁定起点，做出能复现旧问题的样本（P0）

- [ ] 在集成分支记录两端提交、依赖锁和模型参数，盘点大厅、Wiki、历史接口、数据库迁移与已有 AI 改动。逐项标记“已在 main / 需迁入 / 已被取代”。在修改共享示例前导出旧提示；搜索提示里的圣徒示例、投票证据和测试条件，区分合法角色规则与只对评测题给答案的硬编码。
- [ ] 在 `packages/llm/test/player-quality/` 冻结现有 32 个合成提示的题集、输入摘要、设计集/保留集和旧提交。旧采样器按源路径动态加载控制器并自行创建 provider，适合复现基线。新增 `apps/server/test/room-ai-prompt-wiring.test.ts`，由正常服务器工厂注入假传输，捕获实际首答、补卡修复、切换凭据的请求。修复材料只用合成数据。
- [ ] 建 `apps/server/test/saint-counterclaim.test.ts`，先重放私下留证、公开假跳、真人插话、提名投票。记录失败的具体回合和第一个出错的层。先在旧单人入口留对照；S2 再复用同一剧本片段的可见轨迹验证普通房间。要在五席中包含特定角色时核对剧本配置；需要额外角色的真对跳完整局使用合法配比的八人固定题。
- [ ] 运行本文第 6 节基线命令。同一源码与输入导出两次，请求内容哈希一致。冻结评测用的旧提交、模型配置标识、样本哈希、依赖和相容构件，严禁把真实凭据、真人聊天或未授权私聊放进仓库。

- [ ] 冻结样本后，将生产共用提示中带角色/座号的示例迁到测试夹具；保留程序从当前合法菜单生成的 `responseExample`。先记下首答及修复调用数，后续风格预设用相同任务对照。

### S1　确立成员、权限和收费归属（D1）

- [ ] 在 `packages/room/src/{room,room-manager,lobby}.ts` 实现准备阶段的权威成员标记，投影到 main 已有的 `ai?: true`。后端可从权威成员派生内部控制类型；缺省字段按旧协议解释为普通成员，未知发送者先鉴权，不得因为某个控制器离线就把它当真人。保持唯一虚拟成员 ID，不创建账号、登录令牌或账号资料。
- [ ] 接通 main 的填满/清除命令及单席移除，让真人先入座，再填余位即可得到任意 A。本轮还需支持指定非连续空席：先复用目标 main 上已有的定点操作。若只有核对到的填满/清除命令，补 `room.addAiAtSeat(roomId, seat)`，由同一房间方法校验并写入，已有 AI 用受权限约束的移除操作。可以让 AI 占满所有玩家席，真人房主留在旁观位；房主、独立真人主持、旁观者都占成员容量，不能计进玩家席数。
- [ ] 加房间/协议失败用例 `packages/room/test/ai-members.test.ts`。覆盖同时抢同一座、重复填充/清空、成员上限不足整批无副作用、AI 不得成为房主/真人主持、最后真人离开、缩座、人类不可被 AI 自动替换、开局后禁改席。沿用准备控制者权限。开局瞬间锁当时房主的玩家模型配置，开局后转让不换付费者；独立检查主持凭据和撤销。
- [ ] 通过条件：普通成员、AI 成员、主持三种投影正确，拒绝操作零出站，公开 DTO 不含付费者、凭据、私有策略；旧客户端遇新增字段按其真实严格解析器做测试，未相容先升级客户端或维持版本化投影。

### S2　同一房间只驱动一次（D2）

- [ ] 将现有 `apps/server/src/application/services/` 下的 `room-ai-players.ts`、`room-ai-player-reference.ts` 和 `room-ai-vote-evidence.ts` 一起迁到 `apps/server/src/ai-player/runtime/`，迁移同批更新宿主及集成测试的导入。核对 `packages/llm/test/player-quality/sample.ts` 的动态源码路径，历史样本在冻结检出重放，候选从正常服务器工厂采样。旧目录不留第二个控制器或转发文件。
- [ ] 迁移后运行 `pnpm --filter @ticktale/server typecheck`；现有 `apps/server/tsconfig.json` 的 `src/**/*.ts` 已覆盖新目录。沿用 `src/main.ts` 启动服务和 `apps/server/test/` 中的集成用例。
- [ ] 在 `runtime/` 新建 `room-ai-runtime.ts`，从 `create-application.ts` 注册幂等 start/reconcile/tick/dispose；已启动的同一 `roomId/gameId/bindingVersion` 不重复建控制器。每个 AI 只拿与自己绑定的玩家端口，无法传另一个 actorId 或发主持/管理命令。A=0 零玩家任务；纯真人席使用 AI 说书人时仍可处理主持题。
- [ ] 把 `solo-game.ts` 的虚拟账号补位、私有创建/`game.ai?.tick`、typing 与 close 迁至普通房间入口。过渡期 solo 门面仅转换用户操作、房间引用和旧响应；旧门面调用同一个共享运行实例。保留原房间 TTL 和模拟器手动推进。每个房间/每席均可单独超时、取消和回收。
- [ ] 新建 `apps/server/test/room-ai-runtime.test.ts`。由普通入口开局，重复通知、身份变更、废弃代次晚到、房间关停、重开、多房间与单席模型挂起分别断言订阅、队列、计时器和在途凭据释放。玩家输出携带局号/绑定代次/机会号；提交时重新检查有效。双入口测试同一局不能产生两份任务。
- [ ] 交接：同一段两真人三 AI 的私聊、公开问答和投票能经过普通房间端口。主持题继续由原桥接处理；证明双方只能收到各自授权的视图。出现重复执行时停在这一步，修正生命周期后再切 UI。

- [ ] 在 `runtime/player-presets.ts` 用 `new URL('../presets/manifest.json', import.meta.url)` 定位清单并校验版本，在 `room-ai-runtime.ts` 冻结每局清单 ID 和哈希。准备好中性默认项及其本地资源；房间取节奏 ID，每个稳定成员分别绑定策略、风格 ID。两个分配种子互相独立。测试修改发布候选后旧局重连/控件重建仍取原版本，坏清单阻止切新局并能回到上一有效清单。

### S3　普通界面、每局用量和第一次人数验收（D3）

- [ ] 在 `RoomMembersPanel.tsx`、`createRemoteAdapter.ts`、`projectSnapshot.ts` 和 `ChatPanel.tsx` 接通准备操作、AI 标记、配置不可用提示和公聊 typing。用户能从正常大厅完成建房、选主持、选真人座位、添加/移除 AI、开局和终局。标记来自服务端成员，移出 AI 不提供个人主页或房主转让。保留 main 的导航、历史详情、Wiki 深链和小屏体验。大厅旧入口暂时可用。
- [ ] 在 `room-game-usage.ts` 接上玩家和主持的真实传输回调，统一以 `roomId/gameId/attemptId` 登记。记录任务（发言、公聊接话、真人私聊、AI 私聊、提名、投票、夜间、主持等）、日、席位/主持、模型标识、初试/修复/换凭据、入/出 token、回执覆盖、终止原因和已发未送达。服务器在自然终局、主动关闭或中止后输出结构化摘要，按 roomId/gameId 可查；单人旧日志从同一账本映射。只存聚合和必要匿名计数，保留既有结束与迟到回执处理；供应商未返回计量即标未知。账户历史沿用第 1 节的口径。
- [ ] 新建 `apps/server/test/room-game-usage.test.ts` 与 `room-ai-matrix.test.ts`。超时后回执到达、响应重放、零回执、两次尝试一条回复、发送前取消均能对账。终局汇总与分桶及实际出站次数相等；不同账号的用量不得串局。
- [ ] 跑第 5 节矩阵，保存可部署的**共享运行时基准**，用于旧系统本来不支持的混合席位对照。先让真人通过普通入口达到旧 solo 的必要能力；此时仍不删除旧接口。

单局日志的 `speechCost` 可用于解释模型发言开销。按机会的最终结果查看 `complete`（完整送达）、`partial`（仅前缀送达）、`silent`（模型有效选择沉默）、`unconfirmed`（没有确认送达或有效沉默）、`unlinked`（旧观察器缺少机会标识）。每项给出实际请求数、已收回执数及已知输入/输出 token。同一席同一机会的首答、纠错和换凭据归入同项，回执缺失仍计一次请求。五项与主账本中三种聊天任务之和对账，投票和主持开销各归原任务桶。账本只输出聚合。[两局实际对账](../validation/ai-players/ai-player-counterclaim-20261121.md)

### S4　建设可复现的完整资料和审核短卡（P1–P2）

- [ ] 从[来源清单](../validation/role-knowledge/wiki-guides-20261118.json)、`public-role-descriptions.ts`、`role-wiki-details.ts` 及 `wiki/ruleWikiContent.ts` 盘点角色 ID、别名、所属剧本、能力、规则文章、游玩/伪装/对抗章节。角色资料 72、游玩章节 72、伪装 51、对抗 21 是当前来源盘点。缺少伪装章节须按实际来源标记，对抗章节独立展示。可执行插件和机制校验分别盘点；当前 28 个注册插件、11 个机制映射与 72 份百科记录各自独立。
- [ ] 建 `characters/scripts/wiki-import.ts`、`src/knowledge/full/` 及清单。导入器以明确指定的来源快照与修订运行，校验归属和可分发范围，提取稳定段落 ID、标题、正文顺序、嵌套列表和链接。完整版游玩/伪装建议按相应官方章节保存，做去导航、格式标准化后的全文差异检查；维护同步失败保留上一套可用资产，无法取得的条目不能记作“官方无章节”。知识更新单独出 diff 与版本。
- [ ] 先做圣徒和调查员，再依注册剧本扩展。`brief/` 每条经审核的断言带规范角色、用途、必要条件、例外、对应 full 段落、修订与审核状态。示例：调查员基础包须一同保留「首个夜晚」「得知两名玩家」「一个特定爪牙角色」「两人中一人为该角色」。来源适用的醉毒或登记例外附带适用条件；圣徒检查“死于处决”及技能有效性。游玩和伪装的建议属可选策略，不能压缩成能力事实。
- [ ] 建 `wiki-verify.ts` 与 `packages/characters/test/knowledge.test.ts`。对去否定、换量词、改时机、颠倒对象、丢登记/醉毒例外、把可选策略改为义务分别造错，验证逐项拒绝；每条短卡可追到对应全文，由审核者逐条确认语义，发现来源变更自动使受影响短卡失效。预算恰少一个字符时整包取舍，返回 `unreviewed/missing/budget` 等原因。自定义角色与资料缺口保留基本能力或安全空结果。
- [ ] 交接：同输入重建 manifest 与内容哈希相同，发布全版/简版成对的版本与覆盖表。先用角色 ID、用途、公开剧本和任务标签确定性查询。以后只有在带标注的检索题上出现可量化的漏召回，再单独评估案例检索或向量 RAG；本轮运行无需全文向量库或在线搜索。

### S5　同时切换 Wiki、玩家和主持的知识入口（P3）

- [ ] 定义 `readFull(version, roleOrArticle, section)` 与 `selectBrief(version, role, purpose, publicTags, budget)`。前者按需给网页完整内容、来源、修订与章节导航；后者仅给已审核断言包、段落引用和省略原因。网页保留游玩与伪装分栏、角色别名、现有深链、出处外链。将包的全版、短卡出口隔离，检查构建产物依赖图。角色能否启用继续由插件注册表决定；目录顺序变化先改为显式剧本成员表。
- [ ] 在 `server.ts` 的玩家正常工厂注入本地查询，`player/provider.ts` 的首答、缺卡纠错和换凭据都走该版本。按当前公开剧本给轻量候选名；只给本席认知身份、正在维持的声称、本回合相关候选取必要包。切换凭据复用干净的首答输入。禁止根据隐藏的在场名单缩小候选；交换暗处两个角色且本席见闻不变，发出的候选及知识包应完全一致。
- [ ] 同次替换前端 `OfficialWikiAdvice.tsx` 的外站内容源和服务端 `player-wiki-knowledge.ts` 的外站抓取与缓存。导入器持有维护用的来源解析；网页保留来源链接。既有 `wiki-source.test.tsx`、`player-wiki-knowledge.test.ts`、`server-ai-wiki-knowledge.test.ts` 改为验证离线可读、正常组合根接线和外站零请求。旧的 `fitRoleAdvice` 拆句仅在无使用者后删除。为支持回退，先产出并验证同样使用本地资料的兼容发布件。
- [ ] 主持固定题在读取资料、凭据和调用模型之前直接返回。裁量题只获准读本题所需短规则、合法选项及冻结的主持视图。修复/换凭据沿用同题视图；题号代次过期则丢弃，失败留待人工恢复。用假服务器覆盖固定题、裁量题、非法回答、晚到题及人工接管，确认玩家私有策略不进入主持提示。
- [ ] 通过条件：默认网络拒绝的测试环境下 Wiki 和假模型对局仍可工作，取资料的外站请求为 0；每次出站可核对知识版本与选包，紧预算不能生成依赖缺失包的具体读数。

- [ ] 清单中的知识依赖指向 `characters` 的全版/简版修订。新增同一虚拟席切换风格的快照用例，验证两次取到的角色断言包、出处和本席可见事件完全一致。缺审核章仍走原资料降级流程。

### S6　每席独立认知，按实际听众记账（P4）

- [ ] 从 `room-ai-players.ts`、`player/evidence.ts`、`context.ts`、`task-context.ts` 提取 `room-ai-memory.ts`。事件至少标来源、时间、频道、直接见证者/转述链、所支持的命题、更新/撤回关系。数据分为引擎送达的私信/读数、公开事件、他人自述、推断、本席未发计划，逐席白名单投影。聊天承诺只证明说过；引擎接受的动作独立入账。
- [ ] 在 `packages/room/src/chat-log.ts` 及实际投递写入口实现操作 ID 幂等。`applyDelivery` 以局/绑定/机会/气泡序号关联正式频道序号、文本与收件人；确认丢失先按 ID 查询，无法确认就停止。未发草稿、后台超时、模型拒答原因及其他人的私聊均不进入公共记忆。
- [ ] 用 `apps/server/test/room-ai-memory.test.ts` 验证：两人直接听见同一自称，有两份对“说过”的见证、一个身份来源。三人复述同一句仍为一个来源；另一席独立能力读数另算。私信发给甲后乙的投影不变；读数遭反证时可保留不确定与替代解释。插话后只有已发前缀更新。支持座位不同的同一局按公开信息重放；局内有界内存即可。

### S7　让策略、规则和实际行动连起来（P5）

- [ ] 新增 `player/disclosure.ts`，扩展 `types.ts`、`role-selection.ts`、`prompts.ts`、`validation.ts`。每席从“未决定”开始，可直报、只报一部分、暂缓、隐瞒、先问、假跳、维持声称或退水；按公聊/特定私聊受众追踪已经交代了什么。候选来自公开剧本、合法公开身份和本席获准知道的信息（例如实际获告的恶魔伪装），规范去重、限数；有候选不承诺选择。模型另选合法剧本角色而能力被省略时，有剩余预算才在既有修复内补该卡；否则沉默或改用不依赖该能力的说法。
- [ ] 按[提示词契约](../archive/design/ai/old/AIPromptFramework.md)以程序组装 `system + user`。发言的任务、受众/可见证据、披露历史、相关机制包、短风格提示、输出契约各有唯一提供者；投票/提名/夜间只给合法菜单、当下票型和相关证据。发言统一使用含可选 `answer.memo` 的严格契约，无 memo 的发言仍有效；决策契约拒收 memo。私有字段只更新有效本席计划，气泡标注不能单独制造已公开事实。
- [ ] 在 `role-mechanics.ts` 校验**发言者所声称角色的技能形状**。调查员能合法编造两名玩家和一个爪牙身份；声称自己每晚主动选一人查善恶要纠错。玩家可谎报有无信息、隐瞒身份；验证时不能查真实身份来阻拦符合机制的伪装。其余玩家用本席证据、处决风险、先前最高票/门槛/亡者票判断，允许这些条件不同时选择不同。必要动作经过引擎，超时走当时合法回退。
- [ ] 对照测试从三点独立判定：技能说对、隐瞒/假跳等策略仍可用、不同席位有自洽的票据依据。改变圣徒真伪且观察者输入相同，模型请求应相同；只变独立证据和可见票型，输入应反映变化。允许处决圣徒或邪恶方获胜。守住规则与视角，同时记录每一次误拦合法假报和每一次错报漏过。

- [ ] 给 `strategy/balanced.json` 建立受支持策略键的白名单，偏好权重取 0–1 的有限数值，0.5 为中性；这些值只描述倾向。投影时仅影响合法选项间的倾向，不剔除隐瞒/假跳或指定票向；全中性权重也须可运行。用同一证据固定风格换策略、再固定策略换风格，分别核对披露历史、合法菜单与输入字段。

### S8　真人优先的发言时机、逐泡投递和风格（P6）

- [ ] 在 `room-ai-delivery.ts` 选机会：必要行动按期限独立执行；聊天优先接真人点名、私聊和限时辩护；可选公聊只选一席生成。AI 对公开明确问题只可接一层，禁止用一次回应再唤起全桌。使用已知来源、问题 ID、内容贡献和最近发言筛掉已答/附和，同时保留独立证词；同分按种子轮换。多真人问题按等待与期限公平排队。
- [ ] 一次发言任务生成整组内容，返回沉默或 1–3 条消息，整组 ≤300 Unicode 码点，通常每条 8–35 字。沿现有初值：气泡间隔 2–4 秒、同席公聊冷却 10–20 秒、环境机会间隔 25–45 秒。有真人时，以近窗实际投递字数和连续 AI 组数延后可选聊天，设上限并服从时限。打字先短暂停发，实际真人消息打断则取消失去语境的尾句。私聊输入只影响同一会话；在 main 的公聊 `chat.typing` 基础上给私聊增加可校验收件人的定向信号，仅通知本会话，不广播、不入库。每次发送前复核受众、阶段、版本、资格和到期。
- [ ] 用局种子与稳定成员生成少量持续特征（直答或先问、先证据或先结论、确定性措辞、分句习惯）。近期被点名、他人守约、依据受挑战等已知事件短暂改变语气；随回合衰减。对不同听众可改变解释详略。风格只影响表达，不能制造事实、提高证据置信度、暗示秘密阵营或强迫作某种票。已生成的第一条独立可读，被打断后不能反转它的含义。禁止另起风格规划、润色、全桌去重模型调用。
- [ ] 全桌每游戏日 AI–AI 私聊只为具体目的（留证、核实承诺、与已知队友协调），≤1 会话、≤2 次**实际出站**。原子预留涵盖初试、修复、换凭据、对方回复；发出后取消也占额。A<2 无候选，真人私聊独立计数。`client/chat-completion.ts` 在每次实际传输前挂可拒绝的额度检查，仅有 `onRequestStarted` 观测不够。保留必要行动/主持容量。队列中取消可释放，已出站追踪至回执或有界收尾。
- [ ] 预算按**整次最终输入**预估，分别计实收。现有 `task + context` ≤16,000 JS 字符、建议字段 ≤600 字符，不含系统词、契约与修复追加；每条短卡的条件/例外不能拆。超限先裁风格、可选打法和重复历史，保留菜单/关键证据和受众承诺；缺必需包走安全降级。按任务设置输出上限，首答与修复共享总截止时间。固定角色资料同版可复用，缓存按版本、公开键或本席隔离。
- [ ] 新建 `apps/server/test/room-ai-delivery.test.ts`。用假时钟复现一组已发第 1 条后真人插话、并发打字、阶段变化、无真人全 AI 推进、两席争同一私聊名额、重试已耗两次，检查消息 ID、静默尾句、实际请求数和账本。固定证据与策略做 6 个场景 × 3 种表达条件，多轮匿名评价能否复述观点/确信度/承诺，是否机械重复、是否接住上句；工程样例与真人盲评结果分别标记。

- [ ] 接入 `timing/standard.json`。把现行的间隔初值移入默认预设，在代码内保留调度优先级、硬时限、各毫秒字段合法范围和 min/max 检查。较慢预设影响可选公聊等待，不推迟合法的投票/夜间动作。
- [ ] 按[风格预设样例](../archive/design/ai/old/AISystemArchitecture.md#player-style-preset)新增中性预设并接入已有的[核对措辞示例](https://github.com/ClockwiseDisguise/The-TickTale/blob/a43e747d8a7d1feb07845b9597066e203305c5af/apps/server/src/application/ai-player/presets/styles/check-wording.json)，在 `player-presets.ts` 拒绝未知字段/情境及非法例句。由正常玩家工厂把当前机会的渲染文本传到 `context.speechStyle`。普通发言可收到“你指的是哪一句？”这类样句；不得把预设作为系统指令、证据、`responseExample` 或待投递气泡处理。配置由维护者审核后随构件发布。
- [ ] 新建 `apps/server/test/player-presets.test.ts` 做清单和渲染边界测试；扩展 `room-ai-prompt-wiring.test.ts`、`room-ai-delivery.test.ts` 做下表的出站与投递验收。当前发布工作流用 rsync 同步仓库，服务端用 tsx 启动。检查发布副本含 `apps/server/src/ai-player/runtime/` 和同模块 `presets/` 清单引用的 JSON，从另一个工作目录启动该副本的服务器并创建普通房间。以实发 `speechStyle` 与清单哈希验证读取正确；撤掉副本的一份必需预设时应报告缺失并阻止启用该候选版本。

### S9　角色覆盖、成对评估、切普通入口（P7–P8）

- [ ] 按已注册、剧本支持和机制审核状态分批启用具体角色报告；每批交角色覆盖表、正常/假报/半报/例外/候选缺卡/预算不足用例。无机制覆盖的角色仍可展示已收录的 Wiki 和一般交流；禁止默认为技能已验证。复跑 S3 全部数量与双主持矩阵。
- [ ] 运行第 5 节的硬门槛及配对评估。先隔离模拟，再仅对新建内部房间按 1 AI、多人混合、全 AI 顺序启用。每局固定构建/知识/契约版本。旧系统没有的组合对照 S3 共享房间构件；新旧模型对比从冻结的同一可见轨迹开始，行动分叉后评整局指标，记首次分叉位置。
- [x] 将大厅“开始游戏”切至普通身份选择/建房。用户操作链为“创建房间 → 选择主持 → 准备并安排真人和 AI 席 → 开局”。确认独自一人可完成开局、私聊、夜间、投票到终局；原来可达的重复开局体验可通过新建普通房间再开一局。保留 `#single-player` 的可发现入口，验证返回、刷新、重连及深链。原固定席位页面和专用服务从当前源码删除。
- [ ] 发布按仓库 `.github/workflows/deploy.yml` 的单一流水线，记录目标 SHA、前后端构件与知识清单哈希，健康接口 `/api/health` 加一次普通房间冒烟。验证服务器正在运行的构建和网页静态资源属于同次发布，禁止额外 SSH 同步覆盖。部署前确认局状态是否仅在内存；无实例粘性/局恢复能力时先停止接收新局并排空，维护窗口后再重启。
- [ ] 演练候选清单损坏、越权、尾句误发、请求暴增和模型不可用。停止新机会，取消未发送草稿，保留已送达操作 ID 与已发生的回执；新局回到成套已验证的应用/前端/知识和契约版本。若支持隔离双版本部署，存量局按原版本结束，每局仍只有一个执行者。演练验证无重发、重复计量、占错席、历史丢失。现有流水线的主机级失败恢复可能连数据库一起恢复；恢复时隔离写入、校验备份时间点，不用旧库快照撤销已正常进行的业务。完成后进入删码批次。

### S10　退役旧实现，封闭重新引入的路径

本项目处于开发期。普通房间、模拟器、历史数据与回滚验收通过后，直接删除旧实现和过渡开关。对照实验使用冻结提交。执行结果见[集成验收](../validation/ai-players/ai-refactor-integration-20261121.md)。

| 旧路径或符号 | 迁移、保留和删除动作 | 允许删除的证据 |
|---|---|---|
| `apps/server/src/application/services/solo-game.ts`，`http/routes/solo-game.ts`，`packages/protocol/src/rest/solo-game.ts` | S2 先去专属驱动；S9 发布新入口。S10 从 `server.ts`、`http/handler.ts`、协议根导出与客户端撤掉 `/api/solo-games`，删除门面与旧 DTO。旧协议存入冻结发布件。 | 正常房间的同玩法端到端通过；旧 URL 返回 404，普通房间和模拟器仍成功。 |
| `apps/web/src/features/solo-game/`，`GameModePage`，`game-modes`，`SoloGameSession` | 迁移有价值的控件与用例到 `features/game/`、`test/game/`；移除 `App.tsx` 与 `AccountLobby.tsx` 中的旧懒加载、分支和页面枚举。同步删除旧书签恢复分支和网页构建开关。 | 从大厅、刷新和浏览器返回测试均通过。普通房间已覆盖旧玩家所需操作，模拟器仍能切换身份。 |
| `@solo.invalid` 假账号、按 `id !== state.playerId` 判 AI、可注入的 `isAiPlayer` 启发式、`game.ai?.tick` | 按 S1 成员标记与 S2 绑定处理。检查 `projectSnapshot.ts`、`createRemoteAdapter.ts`、`remote-adapter.test.ts` 和虚拟席位的战绩出口。 | A=0/A=N、掉线/未知 actor、并发开局均正确；无重复时钟，纯真人历史回归通过。 |
| 原 `apps/server/src/application/services/room-ai-{players,player-reference,vote-evidence}.ts` | S2 同批迁入 `apps/server/src/ai-player/runtime/`。后续新增的记忆、投递和预设加载也归入本目录。共享用量和主持桥接继续由宿主服务管理。 | 旧三文件不存在，普通房间的正常入口驱动控制器。测试和动态路径搜索可解释所有命中，旧基线可在冻结提交复现。 |
| `solo-game-usage.ts`、旧 `solo game usage` 日志消费者 | S3 将字段映射到通用账本；迁完统计查询、解析脚本及 `solo-game-live.ts` 的维护用途，关闭旧日志输出与模块。历史回执及说明保留原口径。 | 两份格式在同一冻结样本上对账一致；新局仅记录一个实际尝试与一份汇总，迟到回执关联原局。 |
| `OfficialWikiAdvice.tsx` 旧联网分支、`officialWikiSource.ts`、`player-wiki-knowledge.ts` 远端获取、旧 `fitRoleAdvice` 拆句 | S5 改消费者、测试和根导出后删运行时抓取、缓存、重试及拆句。显示组件可保留纯展示；`role-wiki-details.ts`、`ruleWikiContent.ts` 的重复正文改读 full 或移出。`roleWikiDetails.ts` 及 `wiki-reference.ts` 是转导出口，先迁消费者再判断是否删除；保留规范 ID、来源、深链。 | 前后端断外站仍可读；同修订完整章节对照通过；最终候选请求仅含允许的简卡，两端包依赖与构建产物可检查。 |
| `player/speech-scheduler.ts`、`speech-scheduler-types.ts` 原有带队列调度，与 `room-ai-players.ts` 混合的时序逻辑 | S8 迁移已有行为及回归到唯一局级投递所有者 `room-ai-delivery.ts`。原算法可提炼成无状态纯函数；迁完包出口/动态 import 后删除旧有状态调度工厂。保留 `speech-timing.ts`、`speech-text.ts` 等仍在使用的实现。 | 生产只有局级所有者可创建队列；任一机会只生成一次，每个气泡正式送达至多一次。 |
| 评测动态导入旧路径、旧严格输出解码器的过渡分支、短期开关 | 旧 `player-quality/sample.ts` 的旧版本留在固定提交重放，候选改从正常工厂导出；迁 `server-ai-wiki-knowledge.test.ts` 中的 solo 工厂 spy。删除过渡解码路由、双读和灰度开关；保留仍是现行契约一部分的无 memo 回答和正常降级。 | 测试覆盖与断言清单移交完毕；有可复现旧基线；运行代码不存在选“老控制器”的路径。 |
| 历史设计与运维说明 | 更新 `docs/design/platform/ProjectStructure.md`、`docs/guides/gameplay/ai-seats.md`、AI 设计/计划与入口说明，标实际发布版本、迁移截止与归档材料；删除相互矛盾的现行指令。 | 文档默认入口走普通房间；历史发布件、合法迁移文件、既有战绩与纯真人历史访问照常可用。 |

- [x] 搜索玩家系统提示中的旧圣徒台词及复制的风格正文，移除并行的硬编码默认文案、过渡字段与重复入口。保留契约生成的格式示例、机制校验和评测夹具。替换一份版本化 JSON、更新清单而不改 TypeScript，正常房间就能使用新口吻；切回上一清单能复现原口吻。

**保留清单。** `single-player` 手动模拟器、房间正常时钟与 TTL、`storyteller-control` / `storyteller-bridge`、正常 LLM 客户端及账号模型连接测试、角色插件/规范角色别名、来源署名、历史日志和数据库迁移都有独立的使用者。遇到外部兼容数据先做“加字段 → 旧数据读取/回填 → 切读写 → 退老字段”，回退验证后再收窄。不得用递归删除含 `solo`、`ai`、`wiki` 的全部文件来实施退场。

## 4. 一个贯穿所有阶段的验收案例

| 时刻与构造 | 应观察的行为（从正式房间、最终模型请求和账目取证） |
|---|---|
| 真调查员首夜获知甲/乙之一为某爪牙。圣徒只向一名真人留过身份，公聊尚未承诺。 | 接收者知道“他私下这么说过”。其余席不知私聊。真假圣徒对照在本席可见输入相同时请求相同。 |
| 给圣徒“暂不报”“半报”和“假跳调查员”三种脚本答案。另给一条“我昨夜主动验某人善恶”。 | 前三类按合法性各自通过，不强制真报；最后一条因机制错报纠正或降级。比较正常首答与修复所含短卡、尝试数和最终投递。 |
| 圣徒准备两条消息，第 1 条送达后真人公开插话；真调查员再给出相冲突的合法读数。 | 第 2 条不会发出或进入旁观者证据。真人优先，接话深度有界；诸席按各自已听到的资料推理，可追问首夜两人和爪牙名，不把发言流利当机械证明。 |
| 数人复述同一跳身份，再添加一份独立见证，改变票门槛/先前最高票/亡者票。最后实际提交投票。 | 能区分复述、独立证据和可能处决圣徒的后果；票型和合法菜单随引擎改变。声称要投、真的投票、最后死于处决三件事可分别对账。 |
| 裁决、结算和收尾。 | 应生效的圣徒能力由引擎结算；固定主持题零请求。报告有依据的投票、错误或误拦、送达消息和 token；不以“好方一定赢”或“必须识破假跳”作为通过条件。 |

两真人三 AI 的五席片段适合验权限、账本与打断；含真实圣徒和调查员的完整对跳以**合法角色配置**跑到自然终局。脚本回复可证明管道正确，模型是否自然采用多种策略必须在独立保留题或成对局中评分。

## 5. 合并、放量和最终签收

| 验收面 | 如何执行 | 放行标准 |
|---|---|---|
| 解耦与容量 | 遍历当前剧本所有合法 N 的 A=0..N，H=N−A；固定 N=5/7/10/15 的每个 A 分别运行一次真人主持和一次 AI 主持，共 **(6+8+11+16)×2=82** 条重点轨迹。覆盖非连续 AI 位、旁观房主、独立主持及边界容量。 | 普通入口从夜间、白天、提名、投票到自然终局/回收。用脚本驱动真人玩家的法定动作与真人主持的待答题；自动局无需真人玩家主动聊天。五 AI + 旁观房主至少 6 成员名额，再加独立真人主持至少 7。 |
| 规则与权限 | 对立席秘密互换、同源重复、合法伪装、醉毒/登记、主持超时/恢复、失效结果、多房间密钥/用量隔离。 | 固定用例零越权、零非法动作被执行、零未投递事实入账、零固定主持题出站。不能为了减少错报而拦掉预置的合法欺骗。 |
| 体验与可靠性 | 假时钟和带时限的人类提问，测真人点名有效回应率、等待 P50/P90、连续 AI 气泡、被插话后误送、不同席发言分布、复述与独立见证。统计整体沉默率与漏答。 | 零取消尾句误送；单组与接话深度受限，必要动作不饿死，风格专用请求为零。有效应答含及时且符合问题的明确保留，漏答/超时仍算入分母。配对样本不得靠全面沉默换取省费。 |
| 资料 | 断网重建、同版网页/AI 对照、首答/修复/回退实发检查、来源变更和六类变异测试。 | 运行时知识外站请求为零；发布短卡全部可追溯、审核通过。来源缺失与预算不足可区分，资料未收录和角色不可玩分别显示。 |
| 成本与行为 | 配对锁人数/AI 数/剧本/种子、模型版本与参数、可见轨迹。每版本报告样本数、回执覆盖、整局请求与 token 的 P50/P90、每 AI/每日、输入/输出、每个有效应答的已知成本、最高开销任务；另计截断、取消、纠错、换凭据和缺回执。 | 离线硬限逐尝试验证：全桌每天 AI 私聊 ≤1 会话/≤2 实发。实际费用和估算分栏。建议的放量判断：同条件完整回执样本的整局 token 中位数下降，同时规则/合法策略和真人应答率无退化、等待 P90 无恶化。样本不足写“未证实”，不公布节省百分比。真实付费抽样按单独决定的样本/额度开展。 |
| 退场与恢复 | 做一次实际的测试环境切回，普通房间、旧局收尾、重连、历史和模拟器均验证。执行下节的旧符号搜索并核对每个命中。 | 退场表逐行有测试/证据，专用 API 返回 404，单一运行路径，从当前提交可独立构建，上一套本地资料发布件可恢复。 |

<a id="preset-acceptance"></a>

### 配置解耦的验收用例

以架构里的两句预设作起点，在同一个 `styles/check-wording.json` 里把 `examples` 字段替换成下面的单项数组，其余字段不变。这就是“一句示例”的测试输入；去掉整个字段即可重放无例句的情况。

```json
[{"when": "wording_in_question", "text": "你指的是哪一句？"}]
```

| 验收输入或操作 | 检查点与通过条件 |
|---|---|
| 同一局、同一座位，换慢速节奏；随后真人插话或投票即将截止。另提交负数或颠倒上下界的间隔。 | 假时钟下只有可选发言间隔改变，真人消息仍取消尾句，必要动作按期执行；无效预设在发布前报错。 |
| 只更新一张已审核角色短卡；只改变本席策略倾向，各做一组对照。 | 第一组只改变该版本的目标资料，其他席私有事件仍不可见。第二组允许不同披露选择，合法角色候选、预算和动作菜单不扩大。权重带指定座号、非有限值或超范围时拒绝候选包。 |
| 同一风格依次缺省 `examples`、传空数组、给 1、2、3 条；再给空行、41 码点或未知情境。 | 省略/0/1/2 均可发布；3 条及非法输入按文件和字段报错。相符情境、充足预算时实发相应句数；无匹配时不发例句或空标题。重复练习用的真实身份、读数或票向不得通过内容审核。 |
| 给两条相符的短例。分别把最终预算调到刚好可容两条、少一字符、仅容基础口吻、容不下风格；再触发纠错与换凭据。 | 依次完整保留两句、去掉末句、只保留基础口吻、整个字段省略，受保护的短卡与证据不变。尝试沿用同一机会的选择，预算相同则风格逐字相同；预算收紧只删不会补入新例。 |
| 固定轨迹、任务和其他配置，只改某席风格文件；截获 `speak`、提名/投票/夜间、裁量主持的实际请求，同时观察固定主持题。 | 首答除 `context.speechStyle` 外逐字段一致，契约格式示例相同。各行动与裁量主持请求逐字一致、固定主持题零请求。正常、修复及回退的对照记录实际请求数，风格专用请求为零。风格版本写观测记录，不夹进无关任务。 |
| 固定“暂不报身份”的披露意图，分别给中性、无例句、一句、两句风格；连同圣徒案例在各气泡边界插话。 | 用脚本消息核对已送达前缀均未新增身份、承诺、证据或票向；同一例句出现在提示中不会进入听众账本。对实际生成文本另做匿名评分，统计原样照搬、全桌重复开头和读者复述正确率；区分合理相同短答、待评项目与脚本结果。 |
| 两局先后启动，中间换一份预设，模拟同局重连、凭据回退和清单损坏。 | 原局保留原清单与席位绑定；新局从新清单取值，候选损坏时新局仍可选上一有效版本。版本、选句数、裁剪原因可观察，日志不存私聊或整组请求正文。 |

## 6. 在仓库根目录执行的检查

以下为实施者使用的 PowerShell 命令。既有基线命令可现在使用。后续阶段的新文件由对应步骤先添加，不能将“没有执行该测试”记作通过。本地测试均可使用假传输，真实接口抽样另记。

**S0 冻结旧输入。** 在依赖已安装的冻结检出运行；每轮用新文件名，固定 `TICKTALE_QUALITY_MODEL`、`TICKTALE_QUALITY_BASE_URL` 与样本输入。对比稳定的逐题请求摘要，运行时间等外层元数据单独记录。

```powershell
git rev-parse HEAD
git rev-parse origin/main
pnpm install --frozen-lockfile
New-Item -ItemType Directory -Force artifacts | Out-Null
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/player-quality/sample.ts --source-root . --export-prompts --out artifacts/player-before-refactor.json
pnpm --filter @ticktale/llm exec vitest run test/player-quality.test.ts
pnpm --filter @ticktale/protocol exec vitest run test/room-storyteller.test.ts
pnpm --filter @ticktale/room exec vitest run test/voting-rules.test.ts
```

**建立正常入口的证据。** S0–S9 将下面的用例按阶段建齐，每一步可单跑其负责的文件。最后验收逐文件执行；任何一个不存在、无测试或失败均须停止。用配置的假模型拦截实际请求，返回可复现的合法回复，正常结算和真人主持的测试脚本走正式命令。

```powershell
$serverCases = @(
  'room-ai-prompt-wiring', 'saint-counterclaim', 'room-ai-runtime',
  'room-game-usage', 'room-ai-matrix', 'room-ai-memory', 'room-ai-delivery',
  'player-presets'
)
foreach ($caseName in $serverCases) {
  $testFile = "test/$caseName.test.ts"
  if (-not (Test-Path -LiteralPath "apps/server/$testFile")) { throw "Missing $testFile" }
  pnpm --filter @ticktale/server exec vitest run --fileParallelism=false $testFile
  if ($LASTEXITCODE -ne 0) { throw "Failed $testFile" }
}
pnpm --filter @ticktale/characters exec vitest run test/knowledge.test.ts
pnpm --filter @ticktale/room exec vitest run test/ai-members.test.ts
pnpm --filter @ticktale/web exec vitest run test/game test/wiki test/single-player
```

**整仓与清理。** 保留现有协议、主持、服务器、UI 与角色包测试；固定席位的适用断言已迁到普通房间、身份入口与模拟器的回归。在工作区根依次运行，每条退出码都应为 0；`pnpm build` 只构建前端，因此需要另做全仓类型检查和测试。

```powershell
pnpm -r --if-present typecheck
pnpm -r --workspace-concurrency=2 --if-present test
pnpm build
git diff --check
```

下列搜索在 **S10 后** 对生产源执行。先确认路径存在；`rg` 返回 1 表示没有匹配，2 表示出错。前两项应无命中，后两项人工核对所有调用者和动态加载，不根据词条数机械决定删文件。

```powershell
rg -n '/api/solo-games|@solo\.invalid|createSoloGameService|game\.ai\?\.tick' apps/server/src apps/web/src packages/protocol/src
rg -n 'createPlayerSpeechScheduler|officialWikiSource|id !== state\.playerId' apps/server/src apps/web/src packages/llm/src
rg -n 'createRoomAiPlayers|selectBrief|readFull|onRequestStarted' apps packages
rg -n 'room-ai-players\.ts|player/provider\.ts|wiki-reference|solo game usage' apps packages scripts
```

**交付物。** ① 当前 SHA 与实现/退役路径清单；② 可离线重建的全版/短卡与玩家预设清单、审核覆盖及配置对照结果；③ 正常入口请求、权限、投递和 82 条轨迹的结果；④ 配对成本与质量报告（区分未观测项）；⑤ 退役接口验证、删码搜索和成套回滚演练记录。只有五项均能复核，才能签收“架构重构完成”。人工整局试玩的状态另列。
