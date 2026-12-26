# AI 说书人架构

说书人只回答当前挂起的主持问题。读一次裁决记录时，要分别确认**谁有权作答、题面允许哪些答案、网关是否接纳、哪位收件人已看到什么**。这四项各有证据。即使没有发出模型请求，也可能完成了一次正式裁决。

## 1. 主持身份与玩家身份的权限差异

| 身份 | 输入与权限 | 边界 |
| --- | --- | --- |
| AI 玩家 | [本席事实和个人状态](player-state.md)、当前玩家任务 | 可根据实际收件推理，不能读取主持工作快照。聊天声称不能改变能力来源 |
| AI 说书人 | 本题、授权机制真相、裁决依据、候选与回答约束 | 给原题提交一个答案。不会替普通玩家投票、发言、选目标或自行推进阶段 |
| 真人说书人 | 获授权的主持视图与待答题，必要时控制执行模式 | 可以在人工模式下处理自己的题。玩家选择、封闭群体选择和魔典展示各有专门权限 |
| 房主或模型配置提供者 | 准备期设置、账号模型授权，符合条件时可重试 | 仅凭房主身份或提供凭据，不能读取主持真相或取得玩家私有操作权 |

[准备期管理](../../../packages/room/src/manager/preparation.ts)在选择 AI 主持时保存 `aiOwnerId`。随后转让房主不会自动把主持调用改用新房主的模型。选择真人主持、移交主持与对局中的执行模式切换是不同操作。[房间管理](../../../packages/room/src/manager/game.ts)负责开局权限、模型可用性和房间命令，[应用装配](../../../apps/server/src/application/create-application.ts)绑定本局的用量、取消信号和诊断。

## 2. 游戏决策网关和主持适配

1. [引擎上下文](../../../packages/core/src/engine/context.ts)的 `ctx.storyteller.decide` 调用 `gateway.open`，注册 `kind: "storyteller"`、问题、稳定决策 ID 与原题解析器。引擎命令在这里等待。[决策网关](../../../packages/core/src/ports/decision-gateway.ts)以 ID 管理挂起项，答案可在命令等待期间旁路注入。
2. [房间会话](../../../packages/room/src/session/decisions.ts)接入题目记录、常规确认与魔典授权。已由常规确认器持有或已批准展示的题从自动主持列表中排除。[主持控制器](../../../packages/room/src/storyteller-control.ts)在自动模式下检查尚未尝试的待答项。
3. [主持桥](../../../apps/server/src/application/storyteller/storyteller-bridge.ts)只处理已打开的题。通常要求 `kind === "storyteller"` 且未设 `ownerSeat`。例外是群体选择中 `group` 存在且 `ownerSeat === 0` 的主持参与项。`chooseOption` 转成只接受选项 ID 的自由题，`choosePlayer` 转成恰选一席再取座号。普通玩家题不会进入这条链。
4. 正式房间使用[房间主持适配](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)创建 [LLM provider](../../../packages/llm/src/storyteller/provider.ts)。若应用注入自定义主持，则由桥调用该实现，不能据此推定它也使用 LLM 的固定题分类或预算。
5. provider 返回答案原值或规范候选。控制器再次检查当前执行版本与待答项，再调用同一网关的 `answer(id, answer)`。领域解析通过后，原命令继续完成登记、告知或其他结算。无需再开一个问题请求同一条假信息。

`freeform` 可带有转换行为的 `schema.parse`。桥的包装器先试验原始值是否合法，再把原始值交回去。这样即使校验发生多次，网关也不会对已经转换过的返回值重复做同一转换。

## 3. 当前问题、机制真相与能力依据

从[题型定义](../../../packages/core/src/storyteller/decision-point.ts)追到[题面投影](../../../packages/llm/src/storyteller/prompts/projection.ts)，先分清下列来源。

| 依据 | 解释 |
| --- | --- |
| `type`、`prompt`、`form`、`candidates`、`allowed` | 题型决定可返回的形状。题面中的可编辑位、合法组合、数量、固定字段始终优先于建议 |
| `roleId`、`actorSeat`、`registrationQuery` | 区分题目角色、行动席位和实际发起查询的能力。登记查询保留 `askerSeat`、`targetSeat`、`reading` 及可选的 `abilityRole`、`abilityInstanceId`、`abilityMode`、`actionId`、`actionKey`、`purpose` |
| `registrationConsequence` | 由 `purpose` 映射出的用途说明，例如占卜查验、猎手射击或提名触发。单次登记只影响该查询，不能改写真实身份、阵营或扩大候选 |
| `players`、`knownIdentities` | [工作快照](../../../packages/room/src/game-session.ts)同时保留真实身份与生死、醉毒、认知角色、亡者票和公开生死。投影的 `players` 保留真相，`knownIdentities` 只补充认知差异，`publicAlive` 省略表示与 `alive` 一致，`drunk`、`poisoned` 省略表示相应标记为假 |
| `reference`、`truth`、`actualMessage` | 题目可给参考结果和机制依据。最后发给玩家的内容须看实际消息与放行状态。参考值、机制真相、登记结果和最终告知可能不同 |
| `balanceSummary` | 从工作状态计算 `aliveTotal`、`aliveGood`、`aliveEvil`、`demonAlive`、`deadVotesRemaining`、`day`、`executedCount` 以及 `finalThreeApproaching`（真实存活数至多 4）。只在有裁量空间时辅助判断 |

例如，查询者使用某能力读取目标、目标允许登记成其他角色时，要从本次 `allowed` 或信息计划中选一种合法依据。先前向同一席给过的读数可以用来检查连贯性。玩家公聊中自称某角色，只能作为未核实的说法。已公开死亡也不能代替真实生死判断。

**额外隔离**有两处。主持自己参与仍在封闭作答的群体选择时，快照过滤相应的 `group-choice.resolved`。`madness` 表单带 `immediate` 时，模型的游戏上下文仅保留 `phase`、`day`、`night` 与 `ruleKnowledge`，根据本题提供的言论证据判断，不加载历史发言、隐藏身份或阵营平衡来补证。

## 4. 固定答案快速路径

[固定答案判定](../../../packages/llm/src/storyteller/fixed-answer.ts)发生在取消检查之后、加载本题上下文与凭据之前。只有 `type === "freeform"` 且明确满足下表的表单命中。表中列的是 `answer` 的值。

| `form.type` | 精确条件 | 返回值 |
| --- | --- | --- |
| `confirmation` | 普通确认表单 | `{"confirmed":true}` |
| `recognition` | 引擎已把互认安排确定为该确认表单 | 布尔值 `true`。双方名单、是否互认由上游决定，选择伪装角色另走 `bluffs` |
| `information` | `editable === false` **或** `shape === "none"` | `structuredClone(form.value)`，即使为空信息也保留完整对象 |
| `informationPlan` | `plan.options.length === 1` 且唯一选项的 `registrationVariantIds.length <= 1` | `{ planId, revision, optionId }`，有唯一登记依据时另带 `registrationVariantId` |
| `grimoire` | `editable === false` | `{"confirmed":true}`，不附魔典行 |

同一条可告知消息若对应两种登记依据，仍需裁量。即使可编辑数字的上下界相等、选人只剩一个候选、两人信息只有一组配对，也不能据此推断固定答案。无表单、题干含“确认”或默认有推荐选项同样不触发。

命中时 `onCall.route` 为 `fixed`，`attempts`、`requests`、`inputChars` 均为 0。这里跳过的是本题模型调用。开局时的账号检查、网关解析、发布等待、魔典授权和收件记录仍各自执行。另有[房间常规确认器](../../../packages/room/src/routine-confirmation.ts)，在开题时按 `confirmRoutineActions` 处理可自动确认的动作，排除 `reviewChoice` 和要求人工确认的项。它可能让题目在到达 provider 前就得到处理。

## 5. 允许模型裁量的题型

模型输出一个 `{"answer": ...}` 信封，无玩家的 `update`。下表以[动态回答契约](../../../packages/llm/src/storyteller/prompts/contract.ts)为准。`freeform` 的最终限制来自该题自己的 schema，不能按自由作文理解。

| 题型或表单 | 可以选择的内容 |
| --- | --- |
| `choosePlayer` | 互异候选座号数组，符合 `count.min/max`、可选的 `allowedCounts` 和 `atLeastOneOf`。只有数量约束允许时才可为空 |
| `chooseRole`、`chooseAlignment` | 候选角色 ID，或 `good`、`evil` 之一 |
| `registerPlayer` | 只含 `role`、`team`、`alignment` 的对象。`allowed` 非空时必须是其中**同一条**的非空逐维子集，不得拼接两条。空列表允许空对象，仍校验角色注册与枚举 |
| `playerRole`、`bluffs` | 前者返回只含一席的 `seats` 和角色 `role`。后者选 `count` 个互异合法角色 ID，存在 `recipients` 时按收件人顺序逐组提供 |
| 可编辑 `information` | `number`、`boolean`、`role` 只可改指定 `field`，保留完整对象与固定目标。`choice` 必须选 `choices` 中的完整对象 |
| `pairInformation`、`dreamerInformation` | `twoPlayersOneRole` 取同一合法座位对及该对允许的角色，只有 `allowNone` 且有 `noneType` 才可报无人。`dreamerRoles` 保持目标，善恶角色必须同属 `pairs` 的一对 |
| `informationPlanFilter` | 返回 `planId`、`revision`、`queryId` 与从 0 开始的 `candidateIndex`。仅收窄私密候选，尚未登记或送达 |
| `informationPlan` | 按当前计划和版本选 `optionId`，有依据时指定该选项允许的 `registrationVariantId`。不能自行书写消息。见下例 |
| `subjectiveInformation` | 从 `references` 和 `messages` 选完整 `reference` 与 `message`，后者候选缺省时复用前者。`truthful` 要相同，`false` 要不同，`unrestricted` 可相同 |
| `savantInformation` | `savantStatements` 提供两条非空命题及对应 `truths`。按 `truthPolicy` 约束一真一假、两假或不限定。真假标签只供主持校验 |
| `artistInformation`、`fishermanAdvice` | 艺术家的 `artistAnswer` 保留原问题，值从 `answers` 选。渔夫建议 `advice` 服从长度、阵营和有益性约束，`helpsTeamWin` 是私密判断 |
| `roleListInformation` | 保留消息类型，`roles` 从 `allowedRoleIds` 取互异项，受 `minCount`、`maxCount` 限制 |
| `madness`、`booleanRuling` | 前者只给 `{"execute":true}` 或 `{"execute":false}`。后者直接给布尔值，对应题面两种标签 |
| 可编辑 `grimoire` | `confirmed: true` 和完整 `players`。每席恰好一行，含 `seat`、`role`、`alignment`、`alive`、`drunk`、`poisoned`、`perceivedRole`、`deadVoteAvailable`。酒鬼的认知角色从 `perceivedRoles` 选，其他为 `null` |
| 无表单的 `freeform` | 按题干和原 schema 返回 JSON 值。郎中的文字题只给符合要求的一个词。`reference` 不自动成为答案模板 |

例如某计划 `p` 的版本为 3，唯一选项 `p:o0` 可以由 `v1` 或 `v2` 两种登记产生。仍需选择一个合法依据，模型可回答如下。

```json
{
  "answer": {
    "planId": "p",
    "revision": 3,
    "optionId": "p:o0",
    "registrationVariantId": "v2"
  }
}
```

[信息计划实现](../../../packages/characters/src/ability/information-plan.ts)复核计划、版本、选项和依据。省略依据时，解析器可取该选项的默认依据，这不会增加固定题范围。通过后由能力代码提交登记，再告知选中的消息。错误版本、其他选项的依据或擅加 `message` 均不能生效。

## 6. 规则资料、导演卡与历史投影

### 同题使用同一份授权依据

正式房间对同一问题对象首次取得的主持工作快照做深拷贝，保存关联的决策 ID，并共享进行中的上下文加载。加载失败可重建上下文，仍使用首次取得的快照。新问题对象重新取数。缺少工作快照时本题准备失败，不能用玩家视图或上一次已提交的旧局面代替。

[资料加载](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)对 `question.roleId` 与 `registrationQuery.abilityRole` 去重。系统题先核对 `systemId` 和已注册系统能力，不把系统 ID 当角色去搜。角色题通过[完整知识读取器](../../../packages/content/src/knowledge/full.ts)取必需的 `ability`，有可用且非空的统一规则章节时再附 `operation`（运作方式）或 `rules`（规则细节）。`ruleKnowledge` 带版本，各节含角色、章节、标题、完整文本、段落 ID 和可用的来源修订号。

[导演卡](../../../packages/content/storyteller-roles/)只为有卡的相关角色提供裁量建议。缺少某角色的专卡可继续，缺失必需能力正文、声明的文件损坏或资料版本不一致则停止准备。卡片与[场景指引](../../../packages/llm/content/storyteller/scenarios/)一同进入用户消息，不能放宽真假政策或合法集合。

### 历史如何取舍

[主持投影](../../../packages/llm/src/storyteller/prompts/context.ts)区分真实记录 `truth`、已放行的 `public` 与 `private`、尚未放行的 `pending`。`public.claim` 与公聊标记 `unverified-player-claim`。关联事件时先对 `seq`、`actionId`、日序、席位与查询用途，不能把同一事件的多份摘要当成独立证据。

| 内容 | 初选与保留 |
| --- | --- |
| [`history`](../../../packages/llm/src/storyteller/prompts/history.ts) | 默认 12,000 字符，允许配置的下限 1,000。按日计数，必要时合并较早日段。当前登记行动、相关席位和角色、关联行动、当日公开或待发事件优先，选后恢复序号顺序 |
| [`publicFacts`、`publicStatements`、`pastOutcomes`](../../../packages/llm/src/storyteller/prompts/evidence.ts) | 各自初选按条目序列化长度累计，上限分别为 4,000、6,000、6,000 字符。依次补充已发布且非声明的公开事实、有来源的公聊、相关收件和登记及投票处决生死结果 |
| `ongoingChoices`、`pendingInformation` | 保留开局选择和尚未结束的私有状态，以及等发布的实际信息。`coverage`、`evidenceCoverage` 和 `omittedForPrompt` 标记覆盖或省略情况。没有看到记录时不能断言从未发生 |

[消息组装](../../../packages/llm/src/storyteller/prompts/prompt.ts)先按序号去重，省去空容器和可推导字段。总预算为 64,000 字符，普通请求也为纠错预留空间。超限时依次从 `publicFacts`、`publicStatements.entries`、`history.days`、`history.entries`、`pastOutcomes` 的头部移除整项并记账。必要题面、规则段落和回答契约仍放不下就报错，不截断 JSON 或改造候选。

## 7. 合法候选校验、修正与超时

- [展示排序](../../../packages/llm/src/storyteller/prompts/projection.ts)只对选人、选角和伪装角色候选做确定性重排。使用游戏、日期、问题来源、决策 ID（缺省取历史末序号）等生成种子。示例和题面采用同一顺序，验证仍对照原题。大型配对计划可按共同依据分组，最终返回完整 ID。
- [信封解析](../../../packages/llm/src/storyteller/prompts/envelope.ts)可去掉开头 BOM、外层空白或整段代码围栏，要求 JSON 对象且自有 `answer` 键。提示要求只给这一键。提取器本身没有拒绝所有额外顶层键，不能用“解析成功”替代严格格式检查。
- provider 校验数量、重复、枚举和候选，将座号与角色 ID 还原成原题候选对象，登记检查维度，表单走原 schema。[引擎解析](../../../packages/core/src/engine/context/parsing.ts)再检查包括 `atLeastOneOf`、角色注册在内的领域条件。只在网关被拒的答案不会自动进入 provider 的格式修正循环。
- 每次模型裁决重新读取有序凭据。每次尝试一条凭据，先请求一次，返回文本解析或约束失败时至多纠错一次。纠错保留原 `system`、`user`，再附上次 `assistant` 答案及带错误和契约的 `user`。上次答案最多 4,000 字符，错误最多 500 字符，超长保留头尾。传输失败可转下一凭据，取消直接停止。

| provider 默认值 | 普通模式 | 有效思考模式为 `enabled` |
| --- | ---: | ---: |
| 单次请求超时 | 30,000 ms | 45,000 ms |
| 整次裁决预算 | 60,000 ms | 90,000 ms |
| 缺省输出上限 | 1,024 token | 4,096 token |

每次尝试的超时还受剩余总预算限制。读取上下文与凭据计时从本次裁决开始，换凭据按有效模式从**同一起点**重算截止时间。显式超时、总预算、模型条目和能力上限会影响实际值，详见[模型客户端](../../../packages/llm/src/client/chat-completion.ts)与[服务端配置](../../../apps/server/src/infrastructure/env.ts)。不要把玩家快速决策的 512／2,048 token 套到主持。失败分类为 `cancelled`、`timeout`、`no-credentials`、`unavailable`、`failed`。

## 8. 答案提交与信息送达

**接纳答案、发布结果和玩家看见内容是三个时点。** 核查时把决策 ID、行动 ID、批次、接收席位与日志序号对应起来。

1. 网关按挂起 ID 校验。普通题通过后移出待答集，原命令继续。解析失败原题保持挂起。可改答至截止的群体选择先保存草稿，收束时取有效草稿。
2. [引擎告知](../../../packages/core/src/engine/context/delivery.ts)校验消息、目标和告知资格。发给主持自身的内容可只写 `ruling.made` 真相事件。发给玩家的信息经 `beforeInformation` 进入[房间送达](../../../packages/room/src/session/decisions.ts)，等待期间仅主持工作状态可见 `pendingInformation`，记录 `recipientSeat`、`day`、`phase`、`delivery: "pending"`、`actualMessage` 和可用的 `actionId`。
3. [送达时钟](../../../packages/room/src/delivery-clock.ts)按逻辑 `batchId` 复用同一次放行。默认延迟范围 0 至 0 秒，房间可配置 `minSeconds`、`maxSeconds`。非零延迟由 `tick` 推进，同批互认共享放行，同一行动的不同结果可分批。公开结算、声明驳回和魔典授权也有自己的发布批次。关闭会话会取消仍在等待的发布。
4. 放行后写入相应席位的 `information.received`，以 `actualMessage` 表示获告内容。公开状态另按公开事件发布。检查玩家端时从其可见日志或收件追溯，不能拿主持的 `reference`、未发布项或模型 HTTP 成功替代送达证据。

[魔典授权](../../../packages/room/src/grimoire-access.ts)有独立的 `awaiting → ready → viewing` 过程。批准后等待放行并生成授权 ID，只有绑定账号与席位打开时才得到允许展示的行。只读展示按实时投影，可编辑展示用已校验的准备数据。收起可回到就绪，结束或授权失效后清理。批准到结束之间原引擎动作可能仍挂起，不得再次为同一展示请示模型。

## 9. 真人接管、重试和恢复

[主持控制状态](../../../packages/room/src/storyteller-control.ts)包含 `mode`、`version`、`available` 和 `status`（`idle`、`waiting`、`failed`）。[会话视图](../../../packages/room/src/session/decisions.ts)在 AI 主持房也向非主持提供控制摘要，将其看到的 `waiting` 映射为 `idle`。这不授予查看题面或手动作答的权限。

同一版本内按决策 ID 防止重复派发。失败暂停自动处理，普通轮询不会无限重试。控制器在异步返回时复查版本、模式、失败状态和原待答项。切换模式或重试会推进版本，旧答案即使稍后返回也不能覆盖新裁决。

| 情形 | 恢复操作与权限 |
| --- | --- |
| 真人说书人启用了自动裁决，原题失败或需要人工处理 | 当前真人说书人用 `storyteller.control` 切回 `human`，重新读取待答题，按原 ID 提交。切回 `automated` 需要可用适配器及 AI 权限。人工记录的言论仍在裁定时须先完成该题 |
| 房间选择的是 AI 主持 | 当前房主通过 `storyteller.retry` 重试。管理器检查房主、AI 使用资格和房间主持类型，会话还要求当前自动模式、可用适配器与失败状态。重试不发放主持身份、原题或魔典 |
| 更改模型配置或暂时无法加载资料 | 先排查配置、快照与资料版本。重新调用可读新凭据，同一题对象沿用固定的工作快照。新题才重新取得局面 |
| 原题已完成、会话关闭、批次仍待放行 | 先查原 ID 及收件状态。已接纳的结果不应重判。等待发布时排查时钟和授权，不能靠再发一次模型请求补送 |

实际权限见[房间角色检查](../../../packages/room/src/lobby.ts)、[控制与重试分发](../../../packages/room/src/manager/game.ts)和[接管测试](../../../apps/server/test/storyteller/storyteller-session.test.ts)。真人房是否有自动适配器取决于宿主注入，不能假定每个真人房都能切换。玩家断线也不会把其普通选择权交给 AI 说书人。

## 10. 评测入口与已知限制

| 要确认的事 | 最短证据路径 |
| --- | --- |
| 固定题不调用模型，多解题保留裁量 | [固定题用例](../../../packages/llm/test/fixed-answer.test.ts)、[房间上下文与零请求断言](../../../apps/server/test/storyteller/room-llm-storyteller.test.ts) |
| 候选、修正、超时、迟到答案 | [provider 测试](../../../packages/llm/test/llm-storyteller.test.ts)、[主持桥测试](../../../apps/server/test/storyteller/storyteller-bridge.test.ts)、[决策网关测试](../../../packages/core/test/decision-gateway.test.ts) |
| 放行、重连可见性、魔典隔离 | [结果送达](../../../packages/room/test/result-delivery.test.ts)、[授权展示](../../../packages/room/test/grimoire-access.test.ts) |
| 裁决是否连贯、有可核实的解释、兼顾双方 | [配对题库](../../../packages/llm/test/quality/cases.json)、[评审工具](../../../packages/llm/test/quality/review.mjs)、[评测规范](../../reference/ai/evaluation.md) |

`onCall` 区分 `fixed` 与 `model`，以 `attempts` 计凭据尝试、`requests` 计含修正的请求、`inputChars` 计各次消息正文累计长度。真实费用取服务端用量回执。网关能证明结构与候选满足规则，无法代替人工判断自然语言命题是否属实、假信息是否可信、长期裁决是否公平。历史可能被裁剪，导演卡只覆盖部分角色。新增表单时应同步核对固定路径、展示投影、动态契约、领域解析和收件人视角，文案位置见[提示词来源](../../reference/ai/AIPromptTextSources.md)。
