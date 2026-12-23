# AI 玩家运行架构

2026-11-26 架构记录。后续发言/行动双轨、角色卡注入与固定前缀调整以 [2026-11-30 行动卡设计](../../ai-action-cards-261130/design.md) 和[当前回合协议](prompt.md)为准；本文保留此前重构的结构与实施过程。发布状态以[部署记录](../../../../guides/operations/Runtime.md#手动部署)为准。

本方案说明运行时边界。[回合协议](prompt.md)、[玩家状态](player-state.md) 与 [策略与表达](strategy-model.md) 共同定义当前唯一玩家协议。[二期执行计划](../../ai-player-optimize-261125/plan2.md) 给出多气泡与唤醒路由的实施范围，[三期执行计划](../../ai-player-optimize-261125/plan3.md) 收紧双泡上限并调整投递锁与公聊节奏，[四期执行计划](../../ai-player-optimize-261125/plan4.md) 补齐未发声席轮转、伪装可选资料与 AI 角色词唤醒；[一期执行记录](player-refactor-plan.md) 保留早期重构过程。

## 1. 已确认的边界

1. AI 玩家自己阅读原始可见记录，自己维护 memory、strategy、persona。
2. 代码只提取公开座号、在座昵称、静态角色词及 AI 的 mentions 作为唤醒硬锚点，依据候选席自身授权的角色与状态排队。语义、真假、声明和战术由模型判断；路由不改写上下文、记忆或发言，模型可以选择沉默。
3. 保留现有操作能力和房间/引擎接口：选玩家、角色、阵营，提名，投票与死亡票，公开能力，公私聊，授权魔典查看。
4. 保留机械调度：机会排队、优先级、冷却、输入暂停、截止、取消、并发额度、权限和执行回执。
5. 游戏规则的合法性仍由引擎裁决。玩家记忆里的怀疑与假设，不是引擎事实。
6. 只有一套玩家协议、一条生产调用链、一份座位状态。删除旧实现、旧字段、旧配置和旧入口，不设 feature flag、双读双写、旧字段转换、旧提示回退或旧模型结果解析器。
7. 此次重构 AI 玩家，并迁移共享资料包及说书人/Wiki 的资料读取，以完整退出 brief。说书人其他裁决逻辑、游戏引擎规则、账户模型配置和百科页面的独立能力保留。

代码可以用消息 ID、序号、发件人、收件人、频道、日期、阶段、操作 ID 和回执做机械处理。不能把正文转换成“他已经退水”“这是新证据”等派生判断。正文原样进入模型和消息存储。

## 2. 当前调用链

~~~mermaid
flowchart TD
  A[本席授权快照与已送达事件] --> B[原始事实投影]
  B --> C[本席任务协调器]
  D[机械机会队列] --> C
  E[本席 memory / strategy / persona] --> C
  C --> F[固定 system + 动态 user]
  F --> G[一次模型调用]
  G --> H[结构解析与操作资格检查]
  H --> I[结果草稿 update + answer]
  I --> J[有效沉默或跳过]
  I --> K[现有聊天或游戏操作接口]
  K --> L[操作接受回执]
  J --> M[提交本席状态一次]
  L --> M
  K --> A
  M --> E
~~~

“先生成 update，再生成 answer”是模型输出协议；“何时保存 update”是运行时事务边界。代码不检查两者语义是否一致。模型可以撒谎、改变策略、说错话；只要输出结构与操作资格合法，就不会因聊天内容被程序否决。

## 3. 数据所有权

| 数据 | 唯一来源 | 代码职责 |
| --- | --- | --- |
| self | 本席授权快照里的认知身份、阵营、生死、当前桌面与本席可见资源 | 白名单投影当前日期、阶段、公开名册和提名、投票摘要，以及本席死亡票和剩余技能次数 |
| information | 正式送达本席的信息及合法魔典授权快照 | 按收件范围接收，原文保留 |
| actions | 该席已获接受的操作及执行状态 | 根据回执记账；草稿不进入 |
| log | 全部本席可见聊天、公开事件、公开死亡 | 宿主保留 ID；模型保留正文、时序、身份称呼和受众，不携带追踪 ID |
| memory | 模型 update.memory | 结构与标签检查、局部合并 |
| strategy | 模型 update.strategy | 局部合并；不推断、强制或校验打法 |
| persona | 人设文案提供 maxBubbles/summary/traits/style/stress/rewrites/avoid，运行时初始化 mood，之后由模型 update.persona.mood 更新 | 卡面只读、按 cardId 注入；mood 局部合并，不按压力规则计算情绪 |
| task | 当前授权操作或机械发言机会 | 给出频道、对象、候选、数量、资格和期限 |
| revision / requestId / receipt | 宿主 | 取消、串行化、幂等；不成为认知事实 |

认知可以继续包含死者。memory.realRole、suspicion、links 和 strategy.push 只检查座位存在，不统一禁止死亡座位。实际操作能否选死者，完全服从该次 task 的候选范围。

公开角色表来自剧本允许角色清单，不来自实际分配的隐藏身份。禁止用真实阵营、醉毒状态、隐藏恶魔位置或主持权限筛选模型材料、假跳候选和发言机会。

## 4. 唯一输入与输出协议

每次发言或操作请求都只有两条消息：

~~~text
system = 共用规则与认知边界 + 公开剧本角色表 + 固定输出契约骨架
user   = 开局比例、输出说明与共用任务指引 + publicLog + 本次任务与本席指引
       + privateLog、information、actions + 本席状态与发言摘录 + task、动态 contract
~~~

publicLog、privateLog、information、actions 按连续的日期和阶段分组，并保留可见原文。task 给出当前合法选项，提名任务同时列出不可选座位。contract 携带本回合的动态约束，宿主始终用完整契约校验输出。

策略卡只提供本席认知角色和当前已选伪装角色，在发言的 user 消息中通过只读 roleStrategies 提供。own 为本角色的 {roleId, text}；bluff 仅在已接受的 strategy.bluff.roleId 与本角色不同时提供另一张 {roleId, text}，否则为 null。认知角色未知时 own.roleId 为 null，使用未知卡。两张卡都不属于可回写状态，不从聊天正文选卡。切换或清空伪装会更新本席发言指引，卡片缓存键包含不同伪装角色 ID；聊天、笔记、姿态、情绪和任务变化继续复用相同前缀。

模型唯一输出：

~~~ts
interface TurnOutput<A> {
  update: PlayerStatePatch; // 必填；没有变化时 {}
  answer: A;               // 必填；由 task 决定结构
}
~~~

宿主在模型输出之外携带 gameId、playerId、requestId、事实版本与状态版本。调用选项还必须提供 requestTask 用量类别；私聊的人类或 AI 类别依据正式参与者元数据确定，不能用 reply 触发词代替。provider 校验类别与任务匹配，模型不能修改这些标识或用量类别。移除旧 intent/memo 外壳、平铺输出、followUps、披露标签以及多套答案解析。

### 4.1 发言

~~~json
{
  "task": {
    "kind": "speech",
    "channel": "direct",
    "to": 4,
    "trigger": "reply"
  }
}
~~~

答案只能为 {"say":["原文"]} 或 {"silent":true}，互斥。公开机会不带 to，私聊机会在模型调用前已经绑定唯一合法收件人。新生产接口不再接受旧 direct.peerIds 多目标机会；需要联系不同座位时，宿主分别形成明确对象的机会，模型可以沉默。

聊天参与者可以是坐席玩家，也可以是房间内的说书人或观战者。日志 from/to 与私聊 task.to 统一使用座位号或 `{kind: "storyteller" | "spectator", id, name}`；身份来自发送时成员元数据。完整保留获准看到的非坐席聊天及其私聊回复，不伪造座位、不让模型更改绑定收件人。

一次发言由模型输出 1 至人设上限条气泡，上限为 2 条，每条最多 300 个 Unicode 码点。提示建议每泡 5–35 字；本地恢复按原顺序把多余气泡合入最后一个允许气泡。超过 300 个码点时优先保留至上限以内的最后一个句末标点，找不到时在上限处截断。首泡接受后持有同席锁至尾泡结束，再统一提交状态；泡间延迟按字数计算。

### 4.2 游戏操作

| task.kind | answer | 现有执行接口 |
| --- | --- | --- |
| choosePlayers | { kind, seats } | decision.answer；重复、数量与候选违反资格时拒绝 |
| chooseRole | { kind, roleId } | decision.answer；仅获准时 roleId 可以是 null |
| chooseAlignment | { kind, alignment } | decision.answer |
| nominate | { kind, targetSeat } 或 { kind: "skip" } | game.command / nominate；skip 不提交提名 |
| vote | { kind, raised, useDeadVote } | vote.set |
| ability | { kind, optionId } 或获准的 skip | game.command / publicClaim；保留猎手和月之子完整执行路径 |
| confirm | { kind: "confirm" } | 仅在正式送达该玩家、且可答的确认请求存在时执行 |

confirm 目前在 LLM 类型中存在，但普通玩家宿主没有生产该任务的调用链。它不等于说书人确认框；不得借用主持权限自动确认。保留该结构契约与拒绝越权测试，不凭空新增玩家能力。

选人允许零目标时，提交 seats: []，不能只在本地标成完成。角色选择若原始能力允许不选，应把可空资格传到 task 并提交 null；必须同时贯通授权 DTO、解析与 decision.answer，不能靠未定义的 skip 适配。不允许跳过的任务不得接受 skip。

魔典沿用 grant 授权的 open → viewing → finish 宿主流程。获准内容进入 information；不开放读取全局魔典的模型工具。

LlmPlayer 的 speak / decide 两个职责入口可以保留，二者使用同一输入事实、状态和 TurnOutput。这是新协议的两个任务入口，不是旧接口适配器。所有调用者在同次改造中迁移，不提供旧签名重载。

## 5. 状态及局部更新

### 5.1 唯一状态

memory 使用 ownInfoTrust、suspicion、realRole、links；strategy 使用 bluff、stance、disclose、push、note；persona 使用 cardId、mood。删除 trustClaim、considerRoleId、reconsiderOn、preferences、disclosedToAudience、marks、viewpoint、position、heat、iClaimed、iSharedInfo 等旧字段。

运行时状态按本席授权的其他座位初始化。ownInfoTrust 为中等，其他座位 suspicion 为中立、realRole 的候选与笔记为空，links 为空，bluff/push 为 null，stance 为 watch，disclose 为 others-only，note 为空。persona.cardId 记录所选人设卡的 ID，卡面文本在组装提示时按 ID 从内容包读取；persona.mood 由 state.ts 的状态初始化函数设为 calm/1，随后由模型更新。人设卡含 id、name、nickname、maxBubbles、summary、traits、style、stress、rewrites、avoid 十字段。

### 5.2 合并规则

- update、answer 必须存在。省略某一状态块或字段表示保留；{} 是合法空更新。
- suspicion、realRole 按座位键合并，不覆盖未提及的座位。
- 某个 realRole[seat] 的 candidates 数组整体替换，note 省略则保留。
- links 数组整体替换；[] 清空。未知对象键拒绝，不接受任意 JSON 深合并。
- strategy.push 和 bluff 可显式设 null 清空；其他字段不以 null 表示省略。
- 同一 roleId 下的 bluff 可局部更新；roleId 改变时必须提交完整新 bluff，不能继承旧 reading、exit。
- persona 只接受 mood；卡面文本只读，回写卡面字段或 cardId 时整份结果被拒绝。
- 不自动生成 note、sinceDay、退水理由或情绪。sinceDay 从本版状态协议移除。

### 5.3 标签与结构校验

ownInfoTrust、links.strength 与候选 sure 在输入、回写和保存中统一采用极低、较低、中等、较高、极高五档，拒绝数字和未知标签。没有隐藏数值映射、权重归一化、排序或每轮变化上限。候选列表按模型给出的顺序整体替换，空数组立即清空。suspicion 沿用高度怀疑、有些怀疑、中立、比较信任、高度信任。具体字段见 [玩家状态](player-state.md)。

bluff.stage 的推进、换身份次数、disclose 与发言一致性都只写入模型提示，代码只检查字段类型和枚举。同轮被顶并退水可直接输出最终 dropped。声明进展保存在 stage、reading 和策略笔记中，不要求模型回填消息编号。

## 6. 发言调度与同席协调

### 6.1 保留与退出

| 保留的机械行为 | 退出的正文驱动行为 |
| --- | --- |
| 开场、按时间产生的普通机会、席位公平轮转 | 语义识别问句、附和或代词并裁定应答对象 |
| 根据正式提名状态安排控诉与辩护双拍 | 根据“退水/旁证/矛盾”触发复投 |
| 私聊按明确收件人产生回复机会 | 从 AI 发言中抽取问题并安排下一位回答 |
| 公聊间隔、同席冷却、私聊冷却、输入暂停 | 相同文本/归一化文本去重与复述过滤 |
| 阶段/资格/期限变化取消，操作 ID 去重 | 按聊天内容分配 style、假跳角色或资料 |
| 预算、并发限制、强制行动预留 | 根据正文长短延长阅读等待 |

真人公聊先按同一发言者防抖聚合，默认等待 1.2 秒、连发封顶 3 秒；客观点名、角色词与各席自身关系状态按 P0/P1/P2 路由。AI 公聊合并 mentions 与正文座号、昵称锚点，并识别静态角色词以唤醒持有或伪装该角色的席位。AI 接力保留近四次公聊的防霸麦过滤；无合法被点席位时等待自主间隔。公聊唤醒使用 proactive，私聊回复使用 reply，真人打字通知不暂停 AI 发言。

首日顺麦结束后，自主公聊优先选择今天还没有获得公开发言尝试的席位，次日起其中的新死者优先；已尝试席位按 lastAttempt 轮转，静默或失败同样推进尝试顺序。无锚点 AI 接力的 cold 候选也沿用尝试轮转，仍排除原发言者和最近成功发言者；真人唤醒与明确点名保留原有路由。最近发言记录只在自主轮转同顺位时作为偏好，避免上一成功席位在其他席位持续失败后也无法返回。实际发声另以 spokenToday 记录，只有确认送达才更新；私聊与邪恶群聊不消耗公开发言尝试，跨日清空每日集合。静默不占成功发言组数，物理请求仍按真实用量计费。

节奏在开局按 setup.aiSpeech 冻结，并按 AI 人数缩放额度；标准档每连续六组纯 AI 自主或接力发言安排 5.5–8.5 秒呼吸窗口，可选发言回合最长 60 秒。首泡延迟与生成重叠，失败或静默使用 2–3.5 秒短退避；成功组数、并发和物理请求预算仍受本局上限约束。

AI 主动私聊保留当前额度限制，但不保留替模型选择战术的 tacticalWhisper。在获准私聊窗口内按固定公平轮转选定合法对象，模型通过 say/silent 决定是否开展交流。避免把“可以发私聊”变成宿主替玩家制定战术。

### 6.2 每席只有一个可写回合

引入按 gameId + playerId 管理的任务协调器。同一席位的公聊、私聊和操作共用状态版本；不同席位可并行。强制选择和投票优先于可选聊天，辩护优先于普通发言。强制任务可以取消正在生成或等待发送的可选草稿。

一个回合依次经历 queued → generating → ready → committing → committed；还可以结束为 cancelled、expired、failed。进入 committing 后，先完成该次操作接受与本地状态提交，再处理后续同席任务。不能在外部操作已接受后因状态版本变化丢掉对应 update。

机械默认操作和获准魔典 open/finish 使用同一协调器的宿主执行入口，沿用优先级、合法性复核、回执和独占提交规则。该入口不调用模型、不伪造 update，也不递增模型状态版本；不能在结果未知的原操作之外抢先写入默认值。

事实版本来自已授权事件序号、快照版本和本席状态版本，不对正文做哈希或语义比较。保持事件元数据、客观硬锚点及候选席自身状态相同时，正文其他措辞不改变唤醒轨迹。同一席的新可见事实在提交前使草稿过期；重生成只在剩余期限和固定调用额度内进行。

可选操作的未写入草稿因宿主取消而失效时，同一机会最多允许一次新生成：必须有新的授权事实版本或合法阶段，沿用该机会首次捕获的截止时间，并使用新请求 ID。有效 skip、真实模型/契约失败以及结果未知的外部写入不走这条重生成路径。

发言队列必须保存完整 TurnOutput，不能像现有队列只保留 intent。有效 silent 也返回明确完成事件，从而提交其 update；沉默不占发言冷却。被取消或超时的草稿整份丢弃。

## 7. 提交、回执与失败

发言首泡获接受后保留回执，尾泡以各自稳定操作 ID 在合法频道窗口内投递；整组结束时凭首泡回执提交一次对应 update 并释放同席锁；有效 silent 在调度正式采纳时提交。操作以引擎“已接受”为提交点，不等待长时间的技能结算；结算后产生的新信息由后续事件进入 information/log。获准 skip 作为无外部操作的完成回合提交。

取消、解析失败、无效操作和明确拒绝不提交 update。模型调用完成不是提交点。此规则完全依据任务生命周期，不读取 answer.say 的含义。

当前 chatSend 写入后只推事件，重复 operationId 不重发事件。实施时为内部调用补充稳定接受回执，重复同一 operationId 返回原回执。关联只用 game、actor、operationId、channel、recipient、entryId/seq；删除正文等值匹配及“没有 operationId 就比正文”的分支。AI 投递必须提供 operationId。真人现有聊天入口仍可按自己的身份和请求机制发送，不是旧 AI 协议通道。

同一回执最多合并一次状态。回执可早于 Promise 完成到达；推送失败但存储已写入仍算接受。不要在“已接受/结果未收到”时直接换一条默认行动。先按操作标识查回执或重取当前结构化决策状态。

失败策略只有新协议：

- 可选发言、主动提名、可选技能失败：放弃本机会，不造一句默认台词，不提交模型状态。
- 投票请求失败：已有接受票保持；尚未投票则采用不举手、不消耗死亡票的机械默认值。
- 强制选择失败：优先使用正式接口提供的默认值；没有默认值时，从当前合法候选按稳定顺序取满足最小数量的值。不得根据角色、聊天、怀疑度或生死偏好排序。
- 可选选择按正式接口的空答案提交；不能只清本地队列而使引擎永远等待。
- 模型回复先在本地做有限恢复，再进入严格契约校验：可去掉整段 JSON 围栏；仅在答案对象已经完整时补齐缺失的外层对象右括号；可将误放在 update.answer 的唯一答案移回根层。根层与嵌套答案并存时必须规范化后相同，重复 JSON 答案键或被截断的答案一律拒绝。
- 合法 answer 不因附带 update 出错而丢弃。记忆、策略与情绪按独立字段校验，舍弃无效字段并保留有效字段；bluff 和 push 分别整体校验。发言可规范化空白、舍弃无效点名元数据，不能猜测正文、目标或动作。候选范围、死亡票、动作类型、文本长度及宿主绑定仍须通过原有严格校验；恢复不会绕过阶段、期限与接受回执检查。
- 聊天格式未能本地恢复时结束发言机会。行动格式错误保留最多一次 repair，候选校验失败时携带当前合法候选。网络重试及备用凭据按剩余预算执行。保留共享客户端既有传输能力，不回退旧提示、旧答案格式或旧认知模型；默认操作不伪装成模型 update。恢复成功时，请求解析结果以 recovery.fixes 记录固定修复代码，不把被舍弃的原文字段带入诊断或重试提示。

提名与投票采用轻量任务策略：输出预算收紧为 512 tokens 与宿主、账号、预设上限的最小值；支持 `thinking.type` 的服务强制关闭这两类任务的思考，默认单次和回合时限为 30 秒。无开关的服务只发送已声明支持的参数。启用思考时单次默认超时为 60 秒。行动默认窗口以首次调度为起点，扩展至单次思考超时加 5 秒，并受任务、阶段和显式时限约束。发言在每次实际发送前检查剩余窗口，思考请求至少 12 秒，普通请求至少 4 秒。决策仍读取旧笔记，但 `update` 只允许 `strategy`、`persona`，违规记忆更新可在有限恢复中舍弃，不覆盖既有笔记。行动消息的 `user.persona` 包含 `summary` 和 `traits`。各任务共用同一个 `system` 前缀。

提名机会按天去重，全房串行调度，每轮默认最多询问三席；当天跳过后，合法推进目标变化可解锁，零提名且临近截止时另有一次兜底。优先级只用本席策略、感知身份与已接受的结构化公聊点名。投票无资格、提名者、普通被提名者和非关键的早期死亡票可通过正式本地效果与回执提交；可能改变处决结果的死亡票保留模型决定。普通公聊不会取消在飞提名/投票，也不会触发投票复核；资格变化或本次被提名者新增公聊共用最多一次复核。普通复核只在光标到达本席前发起，本地无资格票解锁后的首次模型决策可在本席光标进行。配置与验收边界见[实施记录](../../ai-nomination-vote-261130/implementation.md)。

## 8. 资料、缓存和全量日志

固定 system 由共用规则、公开剧本角色表与契约骨架组成。发言使用的短打法卡在本席 user 指引中提供。通用硬提示、阵营协议、任务指引与格式重试文案统一放 packages/llm/content/player/。角色策略卡、人设卡和完整知识资料统一归新包 packages/content（@ticktale/content）。不再设仓库根内容目录，也不在服务端保存策略文案副本。

打法卡依据完整公开资料编写；不根据模型说了什么临时补卡，不执行旧 brief 的 play/bluff 查询，不因资料不足改写发言。brief 整体退出，包括其 rules 用途；说书人先迁到完整资料读取，不能保留 brief 的共享例外。

### 8.1 两类内容的目录

以下是本次重构的目标目录，尚未创建生产内容文件：

~~~text
packages/
├─ llm/
│  ├─ content/player/
│  │  ├─ README.md
│  │  ├─ manifest.json            # 提示文案清单、协议与文案版本
│  │  ├─ common.md                # 共用硬提示
│  │  ├─ output.md                # update/answer 与状态字段说明
│  │  ├─ repair.md                # 仅格式错误重试
│  │  ├─ alignments/
│  │  │  ├─ good.md
│  │  │  ├─ evil.md
│  │  │  └─ unknown.md
│  │  └─ tasks/
│  │     ├─ speech.md
│  │     ├─ choose-players.md
│  │     ├─ choose-role.md
│  │     ├─ choose-alignment.md
│  │     ├─ nominate.md
│  │     ├─ vote.md
│  │     ├─ ability.md
│  │     └─ confirm.md
│  └─ src/player/
│     ├─ content.ts               # 本包提示文案加载与校验
│     └─ prompts.ts               # 纯拼装，不内嵌提示文案
├─ content/                      # 新工作区包 @ticktale/content
│  ├─ package.json
│  ├─ README.md
│  ├─ manifest.json              # 卡片清单与内容版本
│  ├─ role-strategies/
│  │  ├─ washerwoman.md
│  │  ├─ empath.md
│  │  ├─ soldier.md
│  │  ├─ imp.md
│  │  └─ unknown.md
│  ├─ personas/
│  │  ├─ cold-recorder.json       # 十字段卡面；不含 mood
│  │  ├─ pink-elf.json
│  │  └─ smiling-fox.json
│  ├─ knowledge/
│  │  ├─ full/                   # 从 characters 迁入，保留原文和来源
│  │  │  ├─ roles/
│  │  │  └─ articles/
│  │  ├─ manifest.json
│  │  └─ provenance.json
│  ├─ src/
│  │  ├─ role-strategies.ts
│  │  ├─ personas.ts
│  │  ├─ role-catalogue.ts        # 共享公开角色名称、能力描述
│  │  ├─ wiki-reference.ts
│  │  └─ knowledge/
│  │     ├─ full.ts              # 完整资料读取与浏览器安全导出
│  │     ├─ loaders.ts           # 各角色静态 import 路径，支持懒加载
│  │     └─ types.ts
│  ├─ scripts/                   # 资料导入、校验与本机快照工具
│  └─ test/
└─ characters/                   # 角色能力实现、注册和规则执行
   └─ src/                       # 角色实现与注册
~~~

角色策略卡覆盖实际注册的角色集合。目录树列出其中几张，`unknown` 卡专用于本席认知角色未知。

人设卡示例：

~~~json
{
  "id": "cold-recorder",
  "name": "极简算账派",
  "nickname": "冷面书记",
  "maxBubbles": 1,
  "summary": "用简明结论和依据交流。",
  "traits": [
    "独立判断，发现新事实及时修正。"
  ],
  "style": [
    "先给结论，再补依据。"
  ],
  "stress": "受质疑时按事实解释。",
  "rewrites": [
    {
      "plain": "请说明前后说法的矛盾。",
      "say": [
        "前后互斥：先把发生顺序报清。"
      ]
    }
  ],
  "avoid": [
    "保留关键座号与依据，不照抄示范。"
  ]
}
~~~

id/name 是内容管理元数据，nickname 是玩家列表与聊天里的显示名（不进入提示词）。summary、traits、style、stress 和 avoid 描述性格、句法与压力反应，rewrites 提供受 maxBubbles 限制的分泡示范。加载器校验结构和逐泡传输边界并深度冻结内容。运行时状态只保存 cardId 与 mood，模型只更新局内情绪。

### 8.2 内容、代码和规则的边界

| 放置位置 | 内容 |
| --- | --- |
| packages/llm/content/player/ | 共用硬提示、阵营协议、输出说明、任务指引、格式重试文案 |
| packages/content/role-strategies/、personas/ | 角色打法卡和人设文案 |
| packages/content/knowledge/full/ | 迁入的完整公开知识资料，供 Wiki、玩家与说书人读取 |
| packages/llm/src/player/content.ts | 提示文案加载、结构检查与摘要；通过独立 Node 子路径导出 |
| packages/content/src/ | 卡片与完整资料的正式读取接口；浏览器读取与 Node 文件加载分开 |
| apps/server/src/application/ai-player/config/timing.json | 间隔、冷却、期限和额度等机械参数 |
| packages/llm/src/player/ | TypeScript 契约、结构解析、纯拼装、模型传输；不内嵌自然语言提示兜底 |
| packages/characters/ | 角色能力实现与注册；公开资料从新包读取，游戏规则仍由引擎执行 |
| docs/design/ai/ | 设计与示例说明；不作为生产提示加载目录 |

公开能力描述不是另一份自由调参文案。现有 public-role-descriptions 与 full 所需的 Wiki 链接元数据同步迁到新包，full 不反向依赖 characters 的运行代码。characters 的实际信息渲染可依赖 @ticktale/content/roles，但新包不依赖 characters 或 llm，避免循环；旧模块只为转发而存在的导出删除，消费者直接改用新包。

manifest 引用新包完整资料和公开角色表的版本，加载后生成剧本角色表，不另外复制 ability.md。打法卡写处境和打法，不能成为引擎裁决规则。原始聊天、系统正式投递和动作结果仍来自对局，不存入内容包。

行动任务指引来自 content/player/action，放入动态 user.taskGuide。这样同席切换发言、投票或选人时复用固定 system 前缀。固定契约骨架位于共用 system，动态尾部只带当前枚举、候选和随任务变化的约束，解释文案集中在 output.md 和任务文件。

共用 system 固定规则、公开角色表和契约骨架，阵营片段、output 与发言用的 roleStrategies 进入 user。own、bluff 从同一冻结内容快照精确读取，不遍历注入其他角色；无不同伪装时 bluff 为 null。内容文件是纯文本/数据，不执行模板脚本，不允许它们定义工具路由、调用代码、放宽操作权限或加入条件式策略规则。

### 8.3 加载、校验、预览和生效

- 每个包通过自己的模块 URL 定位资产，不依赖 cwd 或跨包 ../../ 路径。@ticktale/llm/player-content 负责提示文案；@ticktale/content/role-strategies、/personas、/knowledge/full 分别提供共享资料。@ticktale/llm/player 聚合当前状态、契约和纯提示拼装接口，接收已加载快照，不引入 provider 或 Node 文件读取。卡片快照携带同次读取校验的 rulesSource，组合根核对卡片摘要及规则来源一致后冻结。
- llm 提示清单与共享内容清单各自声明所属文件和版本；组合根检查二者与唯一协议的适配。只接受当前清单结构，验证路径属于各包根、必需文件非空、ID 唯一、角色覆盖、人设字段结构与版本一致。
- 内容文件的检查不等于聊天语义校验。检查器不判断玩家说得是否正确；不把卡片内容编译为聊天过滤规则。
- 缺文件、未知角色卡、版本错误或格式错误直接阻止该内容包启用，报告具体路径；不尝试旧 presets、代码内默认提示、旧文档或通用角色兜底。
- promptDigest 覆盖 llm 提示清单与文案；contentDigest 覆盖共享包清单、卡片与知识摘要。均按固定路径顺序和 LF 换行计算，README 不参与运行时摘要；只改版本字符串不能代替内容摘要。
- 增加 content:check 和 content:preview 命令。preview 使用合成席位/任务，输出实际两条消息和摘要，不发模型请求，不使用真实私聊或密钥。结构化输出契约也一并展示。
- 初版不做文件热监听。启动时加载一个不可变内容快照，每局绑定其摘要；编辑文案后经校验、预览和正常发布/服务重新加载生效，不在进行中的局里换文本。
- 通用提示调优修改 packages/llm/content/player，卡片调优修改 packages/content/role-strategies 或 personas；修改字段、操作能力或合并规则才修改 TypeScript 和协议文档。prompt.md 负责定义协议，生产文案以相应包内资产为唯一来源；不能靠旧路径副本、re-export 或源码默认值维持兼容。

### 8.4 完整规则资料

网页 Wiki、独立 Wiki 预览、本机快照插件及发布验证使用共享内容包的完整知识和显式资产入口。共享资料保留懒加载清单、授权溯源及来源引用，支持导入和本地校验。

说书人改为按任务里的 roleId 与 registrationQuery.abilityRole 确定性读取完整 ability、rules，以及存在时的运作方式章节；不扫描聊天选资料，不生成另一套精简包。某角色的 rules 节可能只写角色互动，不能单独把它当完整能力依据。使用圣徒、调查员、主谋和较长规则章节覆盖这一点。

完整资料为异步读取。说书人 provider 的 context 接口改为可等待，并保持固定答案先行、同一问题快照固定、取消与期限生效；同一问题并发请求共享 Promise，失败后移除失败 Promise，以允许基于首次固定快照重试，不重新抓取现场事实。删除原 600 字 brief 裁剪规则，按完整章节和实际模型上下文预算处理；容量不足明确报错，不截断规则、回退 brief 或丢掉关键条件。

说书人接收的规则形状是 `ruleKnowledge: { version, sections }`，章节保留来源修订和段落 ID。Wiki 仍可读取角色文章原有的打法与伪装部分。

### 8.5 缓存与全量日志

缓存键包含协议版本、promptDigest、contentDigest、剧本角色清单与规则资料版本、本席认知角色和认知阵营。只有这组输入不变时复用。角色/阵营被正式通知改变时使旧请求失效并重建本席指引，仍使用本局绑定的内容快照；不能承诺“整局永远不变”。prefix 复用不等于已经获得供应商缓存命中，计费按实际回报。

log 不再按关键词选证据，不提炼 position，不做来源归并，不截成最近若干条。现有 chat seq 是频道内序号，publicJournalHead 只能定位公开日志前缀，无法确定同一公开前缀下跨公私聊的精确顺序。因此在 game-session 正式发布聊天或日志时分配局内单调 publishOrder，并把它作为内部元数据保留到历史读取。它表示“正式送达顺序”，不取隐藏引擎事件的执行顺序。

本席历史读取先按受众过滤，再按 publishOrder 排序；宿主保留稳定记录 ID，模型只得到日期、阶段、原文和可读参与者，不得到追踪 ID 或全局计数，避免从序号缺口推断别席私聊。该内部排序字段不加入面向用户的公共聊天 DTO；为服务端授权事实读取提供同一正式内部视图。information/actions 可继续独立分区，保留各自的真实送达顺序。

启动时补全已有的本席可见历史后再启动模型，订阅与历史读取用游标去重。不能只收启动后的聊天，也不能依据正文、跨频道 seq 或客户端时间猜顺序。新局一开始就采用新发布位置；不为旧局提供旧日志推序兼容路径。

普通玩家请求默认输出预算为 4096 tokens；启用思考的首次请求默认使用 8192 tokens。思考与最终答案共享此预算，不保证为 JSON 预留固定额度。宿主显式 maxTokens 优先，其次采用账号模型条目的 maxTokens，最后使用按预设最大输出收紧的任务默认值；显式上限不会被自动抬高，超过预设上限则拒绝发送。能力来自管理员服务预设的 capabilities（thinking 开关、reasoningEfforts 档位、可选 maxOutputTokens），不再按域名或模型名推断；账号加密配置仅保存选择，provider 读取凭据时解析当前预设能力。能力修改不清除密钥，地址修订仍按原规则管理。仅向服务发送已声明支持的扩展参数；支持开关时默认关闭，明确强度可开启，显式关闭优先；仅支持强度时不发送思考开关，忽略旧开关值。所有回复先做本地恢复，仅行动任务在格式仍不合法时请求模型修复；仅在预设支持开关时关闭修复请求的思考，默认预算回到 4096，否则维持已声明强度。修复共享首次请求的原总时限与两次尝试上限，显式上限继续生效，实际额度按发送预算预留。校验错误给出固定字段路径和允许结构，不回传未校验的原文、字段名或字段值；规范化后的状态更新与答案仍须整体通过严格校验。服务端可设置 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 限制两条消息内容总 UTF-16 长度。请求超限在发送前报告容量错误，保留完整日志供后续处理。

## 9. 代码组织

### LLM 包

| 文件 | 处理 |
| --- | --- |
| player/types.ts | 重写：唯一任务、状态、patch、输出类型 |
| player/prompts.ts | 重写：接收 PlayerContent，纯两消息拼装与 task 契约；无内嵌自然语言提示 |
| player/content.ts、content/player/ | 新增：本包提示文案、独立 Node 加载入口和摘要 |
| player/context.ts | 重写：新字段白名单和不可变快照，不做证据选择 |
| player/chat.ts | 重写：say/silent 结构与传输格式，不解析角色和内容 |
| player/decision.ts | 重写：保留操作候选/数量/资格解析，去 focusEvidenceIds |
| player/provider.ts | 重写：统一 TurnOutput，保留鉴权、请求、取消、用量外壳 |
| player/state.ts、player/contract.ts | 新增：状态合并/数值约束、统一输出解析 |
| player/validation.ts | 保留纯结构工具；删除不再使用的导出 |
| evidence.ts、disclosure.ts、speech-text.ts、role-mechanics.ts | 删除 |
| task-context.ts、role-selection.ts、role-advice.ts | 删除 |
| speech-scheduler-types.ts、speech-timing.ts | 机械实现迁到服务端后删除原文件和包出口 |
| src/index.ts | 清除旧玩家类型与辅助函数出口；共享 client/storyteller 出口保留 |

### 服务端

| 文件/目录 | 处理 |
| --- | --- |
| room-ai-runtime.ts | 保留按局生命周期、账号/模型绑定、用量；换唯一 store |
| room-ai-players.ts | 收缩为装配和 tick 协调，不再兼任证据推断与所有行动实现 |
| room-ai-context.ts | 新增：本席原始事实、历史恢复、ID 与顺序投影 |
| room-ai-state.ts | 新增：局/席状态、版本、提交记录和 dispose |
| room-ai-turns.ts | 新增：同席串行、优先级抢占、完整草稿及提交状态机 |
| room-ai-actions.ts | 新增：任务资格、正式操作执行、机械失败默认值 |
| room-ai-speech-queue.ts | 重写：纯排队、时序和完整结果，不直接写认知 |
| room-ai-delivery.ts | 收缩：单条投递、稳定回执、输入通知 |
| room-ai-budget.ts | 从旧 delivery 抽取额度与强制请求预留 |
| speech-types.ts、speech-timing.ts | 接收服务端自有调度类型与时序配置 |
| room-ai-player-reference.ts | 仅留公开角色/正式事件的确定性映射 |
| room-player-model.ts | 唯一新 provider 装配；无旧 Wiki 适配 |
| player-content.ts | 组合 llm 文案与 @ticktale/content 资料和生成运行指纹 |
| room-ai-memory.ts、room-ai-vote-evidence.ts | 删除 |
| player-presets.ts、旧 presets/ | 删除；提示文案归 llm，卡片与 full 归新 content 包，机械参数仅留 config/timing.json |
| player-wiki-knowledge.ts | 删除玩家动态检索桥及初始化/dispose 接线 |

config 只有机械时序和额度；硬提示在 llm/content/player，人设文案与打法卡在新 content 包。mood 等席位状态参数由 state.ts 初始化并由模型维护，不混入文案卡。禁止把旧 shareEarly/verifyFirst、条件 style 或聊天规则换个名字搬进去。

## 10. 旧代码退出与发布

一次完整切换包含 provider、调用者、类型出口、fixture、评测工具、配置加载器、发布清单和活动文档。开发分支可以分任务提交，但中间版本不部署；最终生产只装配新路径。

发布清单用新的 playerBundleSha256 覆盖 promptDigest、contentDigest、所引用规则资料摘要和时间配置；knowledgeSha256 改取新包的知识清单。同步改 release-gate、ai-release.mjs、远端脚本 fixture 与测试，移除 presetsSha256 和迁移前目录 fallback。显式将 llm/content/player 与新共享包资产纳入服务器、房间实验室、网页和回放所需产物；使用产物目录运行内容检查，防止本地可用而上线缺 Markdown/JSON 文件。模型账户里的 ai-presets 是地址/模型/凭据配置，不属于旧玩家策略配置，保留。

新运行时不读取旧 memory，不迁移旧 memo，不支持旧 promptVersion。发布前停止新 AI 局进入旧进程、等待既有局结束并排空请求，再部署新版本。新局从新状态初始化；不把进行中的内存局切换为新状态机。失败回退只能整版本回退并遵循同样的排空规则，不能在新进程里切回旧代码。

首次升级也使用 deploy 工作流：上一版本由其自身校验器验证，无清单实例保留原始配套快照；新候选始终按当前协议校验。部署器不转换旧清单或旧局状态，恢复原版本时使用快照中的原代码。无法报告排空的运行实例须先停机，再进入同一部署事务。具体步骤见[手动部署](../../../../guides/operations/Runtime.md#手动部署)。

历史开发记录和冻结评测结果可以保留在 records，标明历史用途。活动设计文档保留 [回合协议](prompt.md)、[玩家状态](player-state.md) 与 [策略与表达](strategy-model.md) 三个入口，分别说明消息与操作契约、状态与更新规则、模型打法指引。

## 11. 协议实施检查

- 统一 update 必填、局部更新深度、null/数组语义和同轮退水最终状态。
- roleId 使用仓库注册表的唯一 ID，不并存 PascalCase/小写别名适配。
- 洗衣妇读具体镇民，调查员读具体爪牙。共情者 empath 读存活邻居中的邪恶人数，占卜师 fortuneteller 读所选两人中是否有恶魔。
- realRole 的不同候选作为互斥假设，可以跨阵营，也可以包括不同恶魔角色。
- memory 不禁止死者；操作候选由 task 定义。
- 删除代码从聊天计算 mood/heat/声明/压力的叙述和旧平铺输出。
- 删除固定日志长度和整局 system 永不改变的绝对承诺。
- 补齐操作契约、可选操作空答案、魔典授权流程、失败/取消/提交时机和发布退出规则。

## 12. 验收边界

确定性测试验证数据隔离、结构约束、操作能力、生命周期、日志原文和机械调度。使用相同元数据、不同正文的对照测试证明宿主不解读聊天；使用内容错误、重复、自相矛盾但结构合法的答案证明不会被语义过滤。

真实模型评测只观察读日志能力、跨轮策略连续、角色表现和成本，不在生产增加语义判分器。旧证词归并/角色读数拦截测试删除；隐私、死亡票、暂停恢复、选择范围、技能和魔典路径测试迁移。

最终退出条件：当前构建及其依赖中没有旧玩家入口、旧字段读取、旧配置路径、正文判定模块或旧协议回退；所有真实操作路径仍有集成测试。完整检查命令和逐任务交付见执行计划。
