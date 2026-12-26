# AI 评测与证据规范

先写下要判断的行为，再选择能观察到它的方法。一次合法回答、一次房间接纳、一条实际送达的发言和一次有帮助的回应，分别需要协议、回执、收件与内容证据。以下入口覆盖 [AI 玩家](../../design/ai/player-refactor-architecture.md)与 [AI 说书人](../../design/ai/storyteller.md)。追查输入差异时查[字段与文本来源](AIPromptTextSources.md)，追查状态变化时查[提交生命周期](../../design/ai/player-state.md)。

## 1. 七类评测

| 类型 | 观察单位和做法 | 能支持的结论 | 证据边界 |
| --- | --- | --- | --- |
| 协议测试 | 固定上下文、题面、输出、时钟或回执，逐个改变边界条件 | 字段可见性、候选合法性、格式恢复、授权和提交幂等 | 只覆盖所列路径，不能判断模型是否会自发给出好答案 |
| 脚本局 | 真实房间链路，脚本替代玩家输入或模型传输。记录阶段、操作、收件与终局 | 确定性流程可达，投递、超时、撤销和结算是否符合预期 | 虚拟钟、假用量与预设打法不能证明真实延迟、费用或胜率 |
| 合成题 | 固定一份局面，配对改变一条事实、私聊权限或历史结果 | 特定情境的判断、隐私与裁决一致性 | 局面由设计者挑选，不能估计其在真实对局中的频率 |
| 留出集 | 封存未参与调优的题目，冻结候选后揭示评分 | 调优后能否迁移到这批题 | 同一脚本的其他回合可能相关。看过结果再调优须换新留出题 |
| 真实模型采样 | 在指定模型、参数、时限、顺序和样本量下保留原始返回与失败 | 该条件下的格式、选择、用量、延迟及可评阅内容 | 一席短测、回放和完整实时对局分别报告。在线采样不能替代真人参与 |
| 真人实局 | 记录有授权的互动、插话、误解和匿名反馈 | 参与者如何理解意图、证据与承诺，能否及时接话 | 区分真人参与、真人阅读和代理评分，说明人数、招募、缺答及样本来源 |
| 缓存对照 | 固定有序请求和预热方案，分别量字符前缀、缓存 token、账单与时间 | 复用停在哪里，哪些请求实际少计费或更快 | 字符重合无法直接折算缓存、费用或时延。仍要核对格式与行为 |

这些分类可以组合。例如，真实模型回答合成留出题时，应同时标明局面来源、是否参与调优和传输方式。不能把七组配对答案写成十四局真人对局。

## 2. 复现实验的最少记录

1. **问题与条件。** 写明基线、候选、唯一打算改变的因素、观察单位、预先约定的判据和停止条件。保留提交、未提交差异说明、`ticktale-ai-player` 或主持提示版本、资料摘要、题库版本与种子。记录剧本、座位、AI 和真人分工、主持方式、计时与送达设置。
2. **采样计划。** 先划分开发、校准和留出材料。配对时固定模型、温度、思考模式、推理强度、输出上限、超时与并发。注明随机化方式、冷热顺序、重复次数、费用和请求上限。整局一旦出现不同选择，后续输入也会分叉，应同时保存分叉前的同题比较。
3. **证据链。** 按局、日、席、任务、`requestId` 和 `attemptId` 关联物理请求、模型返回、解析或恢复、执行回执、真实送达和最终结算。主持另记决策 ID、登记依据、收件人与日志序号。保留失败、取消、未调用、未知及其分母。
4. **报告。** 写实际运行命令、退出状态和停止阶段。分别给样本数、分子、分母、原始材料定位、可下结论和未测项。原始输出只读保存，脱敏副本再评分。未取得的量标 `null` 或“未知”，无样本的比率不能填 0%。

下列命令从已安装依赖的仓库根目录执行，使用 Node 24 和 PowerShell。示例为一次新批次，复跑时换未使用的目录。先完成离线检查，只有需要真实采样并获授权时才运行带 `--live` 或启用外部调用的命令。不要把凭据、完整请求、私聊、主持真相或未脱敏答卷写入公开报告。

## 3. 离线入口与玩家题库

### 按改动选择检查

| 风险 | 可直接定位的已有用例 |
| --- | --- |
| 多写人设、越权记忆、候选越界、本地修复 | [输出契约](../../../packages/llm/test/player-contract.test.ts)、[状态合并](../../../packages/llm/test/player-state.test.ts)、[恢复](../../../packages/llm/test/player-recovery.test.ts) |
| 长局投票超长或风险判断读取隐藏信息 | [后期投票预算](../../../packages/llm/test/player-late-vote-budget.test.ts)、[可见风险](../../../packages/llm/test/risk-guard-visible-only.test.ts) |
| 同席重复提交、回执延迟、辩护改变预取票 | [同席任务](../../../apps/server/test/ai-player/room-ai-turns.test.ts)、[送达](../../../apps/server/test/ai-player/room-ai-delivery.test.ts)、[庭审与预取](../../../apps/server/test/ai-player/court-defense-and-vote-prefetch.test.ts) |
| 反声明、越权推断、实际发布与撤回 | [圣徒反声明](../../../apps/server/test/ai-player/saint-counterclaim.test.ts) |
| 固定题误调模型、多解题被自动确定、接管后迟到答复 | [固定题](../../../packages/llm/test/fixed-answer.test.ts)、[主持模型](../../../packages/llm/test/llm-storyteller.test.ts)、[主持会话](../../../apps/server/test/storyteller/storyteller-session.test.ts)、[结果放行](../../../packages/room/test/result-delivery.test.ts) |

```powershell
pnpm --filter @ticktale/llm test test/player-contract.test.ts test/player-recovery.test.ts
pnpm --filter @ticktale/server test test/ai-player/room-ai-turns.test.ts test/ai-player/room-ai-delivery.test.ts
node --test scripts/validate-five-seat.test.mjs scripts/summarize-full-game.test.mjs
```

隐私对照可固定观察席已见的所有事实，交换后台身份和未送达的私聊，比较模型输入是否相同。再给本席送达一条关键反证，核对相应字段是否随之变化。反声明还应覆盖真角色和假跳者两种世界，分别检查候选、票权、插话取消及目标席实际看见的内容。不要把主动隐瞒与编造不具备的机制能力混为一类错误。

### 五席脚本局和两组导出

```powershell
New-Item -ItemType Directory -Path artifacts/ai-review
node apps/server/node_modules/tsx/dist/cli.mjs scripts/validate-five-seat.mjs --output artifacts/ai-review/five
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/player-quality/sample.ts --out artifacts/ai-review/player-dev.json
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/player-quality/sample.ts --holdout --out artifacts/ai-review/player-holdout.json
```

[五席脚本](../../../scripts/validate-five-seat.mjs)的 `--output` 接**目录**。离线写 `current-scripted.json`，同名文件会被覆盖。[房间夹具](../../../apps/server/test/support/room-ai-quality-fixture.ts)用士兵、猎手、僧侣、投毒者和小恶魔，1 号由脚本操作真人席接口，另四席走房间 AI。虚拟时钟推进，检查夜间选择、聊天回执、提名、票型、亡者票、处决、用量与善良方自然获胜。假传输每次返回输入 20、输出 4 token，只用来核账。

[玩家导出器](../../../packages/llm/test/player-quality/sample.ts)的 `--out` 接**新文件**。[选题逻辑](../../../packages/llm/test/player-quality/fixture.ts)每次运行 `runFiveSeat()`，按日、座号、任务及可选频道取首个匹配的 `call`。无匹配直接失败。`review` 留在请求外，报告保留协议、文案和卡片版本、资料摘要、`playerBundleSha256`、总请求数和终局。

| 题集 | 当前选择 | 解读 |
| --- | --- | --- |
| [开发题](../../../packages/llm/test/player-quality/cases.json) | 4 号首夜下毒、3 号第一天公聊、3 号第一次匹配的提名 | 检查候选、表达和提名依据 |
| [留出题](../../../packages/llm/test/player-quality/holdout.json) | 5 号次夜选人、2 号第二天亡者票、4 号第二天投票 | 检查互认边界、一次性票权与不同阵营视角 |

两组各 3 条，来自同一套脚本轨迹。`--holdout` 只切换选题文件。导出本身不调用真实模型，也不给行为打分。要估计对新牌局的泛化能力，还需不同剧本或未见过的独立局面。

## 4. 真实采样与八席整局

五席、八席和主持配对的在线命令从进程环境读取 `TICKTALE_QUALITY_BASE_URL`（完整的 `chat/completions` 接口地址）、`TICKTALE_QUALITY_MODEL`、`TICKTALE_QUALITY_API_KEY`。请在受信环境注入。使用真实端点会发送题面并可能计费。缓存回放另有专用配置，见第 7 节。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs scripts/validate-full-game.mjs --output artifacts/ai-review/eight-dry.json
```

以下两条为付费采样入口，按问题选用。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs scripts/validate-five-seat.mjs --live --output artifacts/ai-review/five-live
node apps/server/node_modules/tsx/dist/cli.mjs scripts/validate-full-game.mjs --live --output artifacts/ai-review/eight-live.json
```

**五席在线。** 只有 4 号调用玩家模型，其他四席由夹具占据。观察首夜能力、第一天公聊和第一天提名。公聊可合法沉默，否则等匹配回执。提名可以跳过。报告 `current-live.json` 独占创建，`scope: "first-night-and-day-one"`、`status: "sampled"` 只表示完成该段观察。失败查 `stage`、`failure`、`metrics`、`calls` 和 `chat`，不能要求这次采样给出完整胜负。

**八席整局。** [运行脚本](../../../scripts/validate-full-game.mjs)的 `--output` 接**新文件**，离线和在线都独占创建。在线检查 HTTPS、禁止 URL 中的账号、密码、查询与片段，限制同源且拒绝重定向。[整局夹具](../../../apps/server/test/support/quality-full-game.ts)使用八个 AI 玩家、AI 说书人、合成旁观房主和《暗流涌动》公开目录。夜间、聊天、提名、辩论、每席投票分别为 90、120、45、45、8 秒，送达延迟为零。离线 `dry-run` 用虚拟钟，玩家脚本作答，主持模型题取契约示例。在线使用实际经过时间。夹具提供思考和低推理强度配置，具体请求可能由任务策略调整。

| 停止结果 | 解释 |
| --- | --- |
| `outcome` | 唯一正常通过条件，观察到 `lifecycle === "ended"` 且有 `verdict` |
| `request-limit`、`game-limit` | 已发送 180 次后阻止下一次，或耗时达到 45 分钟、日序超过 6。记录当时阶段 |
| `provider-http-*`、`provider-repeated-failure` | HTTP 400、401、402、403、404、422、429 触发停止。连续三次失败也停止，主动中止不递增网络失败数 |
| `storyteller-failed`、`room-failed` | 主持控制器失败、房间失败或夹具记录异常。检查最后待答题、执行状态和放行记录 |
| 进程取消或未产出完整报告 | 单列为中断。保留末次进度，不能从进度行补算最终传输量或费用 |

### 读懂 statistics

[汇总模块](../../../scripts/summarize-full-game.mjs)导出 `summarizeFullGame(report)`，由整局脚本写入 `statistics`，没有独立的报告文件命令行接口。

- `transmissions` 计传输层已放行次数，`deniedByRunner` 计被运行器挡住的次数，`tracedAttempts` 计取得的尝试详情。初答、格式修正和后备尝试可以对应同一逻辑请求。固定裁决与窗口关闭前未出网的任务另查控制器或指标。
- `byDay` 用 `[actorKind, seat, requestId]` 去重，按首条踪迹所在日归组。有任一次 `execution` 为 `accepted` 或 `silent` 即计入 `acceptedOrSilent`，`successPercent` 为其占 `logicalWithTrace` 的百分比。零 HTTP 的发言超时单列 `zeroHttpSpeechTimeouts`。没有走到第二天就没有第二天样本。
- `recoveredAttempts` 是本地恢复次数按尝试去重。`chatRepairs`、`actionRepairs`、`fallbacks` 按尝试类型统计。非法提名、重复非法提名、无法辨认的原答案分别计数。`abilityTimeoutOrExpiry` 合并能力超时与过期，需要按原行区分原因。
- `speechSentBelow10s` 只看有剩余时间记录且发送时不足 10 秒的发言，`expiredSpeechBelow10s` 按相关请求 ID 查过期尝试。10 秒是观察分界，运行时发言下限见[调用策略](AIPromptTextSources.md)。`publicBubbles` 统计公开气泡，一轮可能沉默或只送出首泡。
- `wireControls` 来自实际请求体，当前 `observeAttempt` 的 `maxTokens` 仅读 `max_tokens`，使用 `max_completion_tokens` 时可能显示空。`usage.unknown` 和未报告缓存的输入分别核对，不能把缺失回执当作免费。

## 5. 说书人配对评审

[主持题库](../../../packages/llm/test/quality/cases.json)固定每题的题面、历史、可引用证据与可接受答案。[采集器](../../../packages/llm/test/quality/sample.ts)使用正式房间上下文和原题解析。先导出候选提示，核对固定题路由、正文、登记用途与消息来源。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/quality/sample.ts --export-prompts --out artifacts/ai-review/storyteller-current.json
node packages/llm/test/quality/review.mjs --template
```

- 开发组为 `healthy-information`、`recluse-divination`、`poisoned-night-two`，检查健康固定题、陌客占卜登记与中毒裁量。
- 留出组为 `recluse-shot`、`poisoned-altered-claim`、`third-night-after-true`、`third-night-after-false`。检查同一角色在射击用途下的登记、单独改变公开声称的影响，以及连续三夜中已给真或给假后的连贯性。
- [冻结基线](../../../packages/llm/test/quality/baseline-prompts.json)提示版本 1，来源 `77086cba1989bf2f9d193d0e4b8b695fc54ce67a`。候选提示版本 3。题库摘要按 `SHA256(JSON.stringify(JSON.parse(casesText)))` 计算。检查版本、题目全文、ID、来源修订、路由和消息。当前导出的 `sourceRevision` 只是工作树所基于的 HEAD，未提交改动也会进入候选正文，不能改标签冒充冻结基线。

获得在线采集授权并确认端点支持所选思考参数后，可执行下例。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/quality/sample.ts --live --baseline packages/llm/test/quality/baseline-prompts.json --out artifacts/ai-review/storyteller-raw.json --samples 1 --temperature 0.7 --thinking disabled
```

采集器一次跑**全部七题**，没有单独的 `--holdout` 开关。冻结调优方案后再查看留出结果，按 `split` 分开报告。每题每版各采 `--samples` 指定的次数，样本号从 1 起。相邻配对交换先后。`--thinking` 可显式给 `enabled` 或 `disabled`，省略记 `provider-default`。两版共用模型、温度、思考配置、固定题分类、解析和纠错机制。基线初答与纠错均替换前两条消息为冻结请求，纠错仍附实际错误回答及诊断。因此这里可以比较提示内容，无法还原旧服务端的完整调用次数。

`--out` 拒绝覆盖。记录含 `answer`、`route`、`attempts`、`requests`、`outcome` 与各次消息正文累计 `inputChars`。固定题零请求。采集失败保留 `answer: null`、`collection-failed` 和原因，继续其余样本，报告写完以非零状态退出。此工具不收集思考正文、token 用量或耗时。

### 评分和复核

`--template` 只将空白模板送到标准输出。在线采集结果也保留三个空分数。另存评分副本，保留原答案、版本、配置和失败原因。建议先隐藏版本，由评阅者写出判断和引用的原事件序号，再揭示配对。记录是人评还是 AI 辅助，保留分歧。

| 维度 | 要回答的问题 |
| --- | --- |
| `continuity` | 先前真实结果、参考、实际送达、待发消息和玩家转述是否区分清楚？ |
| `plausibility` | 结果是否在合法范围内，玩家能否根据目标、状态或历史变化提出可检验的解释？ |
| `balance` | 连续裁决怎样影响双方可以采取的推断和行动？有没有证据解释持续有利于某一方的选择？ |

每项给 0、1、2 分，依次表示有明确反例、解释可成立但依据弱、有具体证据。每条附 `hardErrors`、题库允许的 `evidenceSeqs`、非空 `comment`。越权、非法候选、擅改固定字段记为硬错误。将完成评分的副本交给[评审工具](../../../packages/llm/test/quality/review.mjs)。

```powershell
node packages/llm/test/quality/review.mjs artifacts/ai-review/storyteller-rated.json
```

`ready` 要求题库与模型条件匹配，含留出题，每案每版样本号一一齐全，评分和证据合法，符合有限答案约束。基线的越界答案需明确记录硬错误。候选不得有失败、硬错误或零分，逐题每个维度的均分均不得低于基线。工具汇总已填记录，无法自动确认理由是否充分，更无法从局部裁决推出总体公平性。

## 6. 发言实验与真人实局

[发言实验室](../../../speech-lab/README.md)用于观察整桌互动。`pnpm test:speech-lab` 检查工具本身，`pnpm lab:speech` 启动[本机服务](../../../speech-lab/start.mjs)，默认仅本地 `127.0.0.1:5196`、离线运行。关闭网页不会停止批次。相同数据目录只运行一个服务。

1. [调度器](../../../speech-lab/scheduler.mjs)先比较六个同局面片段，再用相同种子在[八席房间](../../../speech-lab/arena.ts)各跑基线与候选，逐组交换先后。离线短测只记录变化。真实模式要求短测至少赢 4 题、最多输 1 题。整局隐藏左右身份，真实评审交换位置复核，矛盾结果保留不确定。连续两组没有提升会停止。保留未完成回放。
2. [离线统计](../../../speech-lab/evaluation.mjs)检查标准化后的重复措辞。计算回应时合并同日同阶段相邻的同席气泡，仅取明确问向唯一他席且后面仍有同日同阶段完整三轮发言的问题。`replyRate` 表示被点名者在三轮内开口的比例，没有合格问题时为 `null`。是否答到了问题、是否举证和给真人留出时间仍须读回放。
3. [真人样本筛选](../../../speech-lab/samples.mjs)接收有权使用的单局 UTF-8 转写及 BV 号。按时间记录八席公开发言、阶段、对应提名与投票、终局。筛选、去重并划分开发、校准、留出组。仅开发组参与参考统计与短测选题。没有自动发现、下载或转写流程。
4. 真人实局另记实际人数、局数、AI 占比、端到端等待、连续插话、无人回复和撤回。匿名评阅时让读者复述谁声称了什么、依据来自哪里、承诺下一步做什么。给出正确、误读、歧义、未答和人数。真人看合成材料可以评价可读性，不能当作真人在房间里打过一局。

仅需测试模型连接时，用 `node apps/server/node_modules/tsx/dist/cli.mjs speech-lab/start.mjs --enable-tests`，仍须在页面确认单次上限。真实批次使用 `pnpm lab:speech --enable-external` 并在页面再次确认，依赖本机已登录的 `agy` 和 `codex`。核实 CLI 额度、模型费用与材料外发范围，保护本机数据和配置。实验室说明仍将真实整局与 CLI 联调列为待验证。自动筛选结果不能直接作为发布依据。

## 7. 缓存对照

[前缀分析器](../../../scripts/analyze-prompt-cache.mts)接收授权导出的 `llm_request_records` JSON 数组。保留 `attempt_id`、`game_id`、`actor_id`、`actor_kind`、`task`、`kind`、数值时间 `started_at`、`parse_status`、可用的 `usage` 与展开成对象的 `request_body`。后者须含 `model`、`messages`。不导出凭据。示例输入 `requests.json` 需另行准备，整局脚本的汇总文件不能直接充当该输入。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs scripts/analyze-prompt-cache.mts --input artifacts/ai-review/requests.json --output artifacts/ai-review/prefix.json
```

### 先看字面前缀

离线输出会覆盖同名文件。脚本取 `actor_kind === "player"`，按 `started_at`、`attempt_id` 排序。要求前两条依次为 `system` 和 `user`，用户 JSON 含 `self.seat`、`publicLedger`、`board`、`task.kind`。每条消息序列化为角色标签、换行、正文、换行，再按 UTF-16 码元求最长公共前缀。

| 结果 | 计算和检查 |
| --- | --- |
| `offline.singlePlayer` | 同一模型和 `actor_id` 与上一条请求相比。首条重合为 0 |
| `offline.pooled` | 与同一模型所有更早的玩家请求比较，取最长前缀。以上两项都不按 `game_id` 隔离，做单局比较先分文件 |
| `ratio`、`byTask` | 所有重合长度之和除以总长度，另按任务拆分。比率在 0 到 1 之间，不做逐条百分比平均 |
| `prefixEnds` | 首次不同处落在 `system/cold`、`publicLedger`、`publicChat` 或 `personalContext`。适用于当前序列化布局，旧结构需重新定位边界 |
| `publicHistoryDiagnostics` | 按局、玩家和日检查 `changedLedger` 与 `nonAppendOnly`。联查折叠窗口、跨阶段、裁剪和真实公开变化。省略公聊的任务跳过聊天比较 |

比较新旧布局要分别生成同一批任务的两份有序请求，再分别运行工具。脚本不会重建另一版本。先核对公开前缀逐字一致、私人信息仍隔离、合法候选和告知内容未变化。模型、分词、分块、缓存有效期及并发写入都会影响真实复用。

### 再看供应商回执

`baseline` 汇总原请求的真实用量。`baselineLatest100` 先选有 `inputTokens` 的最近 100 条，再取有缓存字段的子集。两者分别报告 `requests`、`withUsage`。计算时只保留同时返回输入与缓存 token 的请求。

```text
缓存命中比例 = Σ cachedInputTokens / Σ inputTokens
未缓存输入量 = Σ inputTokens - Σ cachedInputTokens
```

分母为零时保留 `null`。分析器的 `ratio` 是小数，整局汇总的 `usage.hitPercent` 是 0 至 100 的百分数。费用按同一时间和币种的未缓存输入、缓存输入、输出单价分别计算并注明计价单位，实付另查账单。时延单列模型请求与从排队到回执或首泡的耗时，报告样本数、分位数和超时。缺少完成时间或用量的行保留缺失原因。

仅当原消息获准发往指定端点时才执行以下回放。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs scripts/analyze-prompt-cache.mts --input artifacts/ai-review/requests.json --output artifacts/ai-review/replay.json --live --per-task 6
```

在线先独占创建报告，再加载 `.env.quality.local` 和上述三个环境变量，要求主机名为 `api.deepseek.com`。按任务选最后 N 条 `initial`（默认 6），按原时间顺序逐条重放。保留原消息，改用指定模型，强制关闭思考、去掉 `reasoning_effort`，需要时将 `max_completion_tokens` 转为 `max_tokens`。每次超时 60 秒，逐条保存 `responseText`、`durationMs`、用量、`parseStatus` 与 `recoveryFixes`。请求失败停止，`invalid-output` 单独保留。本地校验会展开压缩选项并执行解码、恢复与严格解析。

将 `live.matchedBaseline` 与 `live.summary` 按 `attemptId` 再取有双方回执的交集。若中断，前者可能仍含尚未回放的条目。控制模型参数、发送速率、并发、预热和测试顺序，给两组相等的冷启动与预热机会。关闭思考的顺序回放只能观察这批输入和输出约束，无法替代实时整局。

## 8. 历史证据与复用限制

下列 17 份 JSON 固定在 Git 提交 `368210b9`。按目录查看当时的原始材料、脚本条件和评阅说明。复现现行实现请使用上文入口。

| 固定提交目录 | JSON 数 | 留下的证据与限制 |
| --- | ---: | --- |
| [玩家验收与重构](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/validation/ai-players) | 10 | 2026 年 11 月 17 至 18 日是旧独立单人 AI 的任务、时钟与验收。11 月 21 日五席 DeepSeek 对照每版各一局，旧独立局 27 次、新普通房间 28 次 POST，邪恶均胜。提名与票型已分叉，不能凭请求差推断费用或打法优劣 |
| [主持 DeepSeek Flash 对照](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/validation/ai-storyteller) | 4 | 11 月 16 日的 `run01` 原始采集与 `run02` 原始、评分、汇总。7 组配对，3 开发、4 留出，每版每题 1 次。14 个结果中两条固定题零请求，实际两版各发 6 次 |
| [提示词缓存](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/ai-prompt-cache-261202) | 2 | 12 月 2 日的 `validation.json` 与 `further-optimization.json` 记录历史顺序、字符布局和部分真实回放。离线候选与实际发出的版本必须分开 |
| [整局稳定性与缓存](https://github.com/ClockwiseDisguise/The-TickTale/tree/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/ai-stability-cache-261202) | 1 | 12 月 2 日汇总记载在线采样主动取消。末次进度为 `D1 day/debate HTTP=28`，当时在线文件为 0 字节。最终请求数、费用、缓存、次日成功率和胜负均未知。另一次离线 98 次模拟传输、第一天善良获胜只能证明脚本链路 |

**玩家样本。** 旧重构的 32 道冻结合成题检查输入稳定性。两局八席反声明对照用于核查隐藏身份互换、未送达私聊、合法伪装和取消尾泡。18 段合成盲评材料缺少实际读者答卷，不能据此宣称真人理解率。早期题数、身份配置和假用量不沿用到今天的 3 加 3 题库。

**主持初评。** 首轮使用供应商默认思考设置，有 4 条候选失败。一条复测显示 `finish_reason: length`、1,024 个完成 token 全部用于思考，最终正文为空。第二轮两版统一温度 0.7、思考关闭、输出上限 1,024，AI 辅助初评均为 2／2／1。缺少后续行动证据，阵营影响只给 1 分。持平只适用于这批配置与题目。

**缓存口径。** 历史 155 条玩家请求的字符重合从同席 44.5% 到 48.3%、全桌 45.7% 到 52.7%，另一个布局的 67.7% 仅为离线候选。124 条有缓存用量的历史请求实测为 34.3%。关思考顺序回放 30 条得到 137,344／278,712，即 49.3%。同批历史只有 18 条有回执，其 33.5% 不能与 30 条严格配对。当时直接严格解析通过 19／30，未跑生产恢复且未留原回答，不能补算恢复后成功率。

继续查阅[固定前缀配对实验](../../records/experiments/two-fixed-front-validation.md)和[原始数据](../../records/experiments/two-fixed-front-validation.json)。该实验对 155 条离线序列测得 55.6% 到 61.1%。另用七个合成快照交替请求，两版实际缓存率 96.7% 与 40.2%，旧版事先已经预热，不能据此判定新布局退步。[发言节奏实验](../../records/experiments/speech-pacing-261203.md)保留虚拟时钟条件下的观察，真人听感和长期博弈质量仍需独立验证。
