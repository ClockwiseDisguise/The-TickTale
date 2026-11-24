# 说书人裁决内容评审

`cases.json` v1 提供正常查验、陌客占卜登记、猎手射击、中毒给真／给假和跨三夜的对照材料。每例有当前题、历史、来源序号、可接受答案与明显违规样例。`development` 用于提示调整，`holdout` 用于调整后复核。

`sample.ts` 通过 [房间说书人上下文加载器](../../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)组装候选提示。当前问题按正式角色读取完整 `ruleKnowledge.sections`，保留来源版本与段落 ID。信息题用角色包的 `informationSchema` 补齐正式校验后交给 `createLlmStoryteller`。正常查验走固定答案，其余题通过同一模型配置采集基线与候选答案。内容评分在离线评审中进行。

`baseline-prompts.json` 冻结了 Git revision `77086cba1989bf2f9d193d0e4b8b695fc54ce67a` 的实际旧系统提示、投影、契约、普通提示组装器及旧服务端上下文，提示版本为 1。旧上下文保留阶段、日序及座位实际状态，使用当时服务端的 `perceivedRole: null` 退路，不带新历史、公聊及登记用途投影。候选版使用当前工作树中的真实提示与上下文，提示版本为 3。双方使用相同解析、一次纠错和固定分类；普通及纠错请求的前两条消息在基线版都替换成冻结内容，纠错仍保留实际非法输出与校验错误。健康信息是双方共同的零请求控制题，因此这里比较内容策略，不复现旧服务端的调用量。

冻结文件必须匹配案例版本、全部案例 ID、完整题目、路由、来源 revision、提示版本及案例摘要。摘要为 `SHA256(JSON.stringify(JSON.parse(casesText)))`，对换行和缩进差异稳定。不要把当前导出的提示改标版本后当作旧基线。

先离线检查可运行入口，或导出当前提示。以下命令都不请求模型，也不读取模型凭据；`--out` 必须指定尚不存在的文件。当前导出的 `sourceRevision` 是工作树的 Git 基点，消息内容来自当前工作树；该 revision 标注不代表工作树干净。

```powershell
New-Item -ItemType Directory -Force artifacts | Out-Null
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/quality/sample.ts --help
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/quality/sample.ts --export-prompts --out artifacts/storyteller-current-prompts.json
```

真实采集需要显式传入 `--live` 和冻结基线。只从当前进程环境读取 `TICKTALE_QUALITY_BASE_URL`（完整的 `chat/completions` 请求地址）、`TICKTALE_QUALITY_MODEL`、`TICKTALE_QUALITY_API_KEY`，不会读应用账号库或自动加载 `.env`。在本机设置这三个环境变量后运行：

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/quality/sample.ts --live --baseline packages/llm/test/quality/baseline-prompts.json --out artifacts/storyteller-content-review.json --samples 1 --temperature 0.7 --thinking disabled
node packages/llm/test/quality/review.mjs artifacts/storyteller-content-review.json
```

默认每例每版 1 次、温度 0.7。可选 `--thinking enabled|disabled` 对两版的初次与纠错请求设置相同的 `thinking.type`；省略时请求中不发送该字段。基线与候选元数据均记录相同的 `thinking`，值为显式模式或 `provider-default`。DeepSeek 官方说明：省略 `thinking` 且未指定 `reasoning_effort` 时默认启用思考模式，见 [Chat Completions API](https://api-docs.deepseek.com/api/create-chat-completion/)。上例显式 `disabled` 仅是本轮评测的运行配置，不修改生产 provider 默认值、系统提示或历史内容。

每个“案例 × 样本”连续执行两版，下一个配对交换执行顺序。模型、温度和思考模式设置对两版完全相同。输出保留真实的 `answer` 及 `route`、`attempts`、`requests`、`outcome`、实际发送消息的 `inputChars`，不采集思考内容、token 用量或耗时。失败保留 `answer: null`、`hardErrors: ['collection-failed']` 和固定分类的 `reason`，继续收集其他样本，完整写盘后以退出码 1 结束。文件中没有请求头、密钥、端点或原始 HTTP 错误。采集前先在输出目录创建临时文件验证可写，完整写入并刷新后原子发布；已有输出一律拒绝覆盖。

采集后评分仍为 `null`、`evidenceSeqs` 为空、`comment` 为空。评审者依据案例来源补齐评分、证据和评论；未评分记录不会通过发布门槛。采集不要求模型输出思考过程，也不执行对局耗时或真假盲测。

生成待填写记录并核对评分。

```powershell
node packages/llm/test/quality/review.mjs --template > review.json
node packages/llm/test/quality/review.mjs review.json
```

模板分数为 `null`。填写双方的模型、温度、提示版本，保存实际 `answer`、涉及的证据序号、硬错误清单与简短评语。每例每版的样本序号从 1 到 `samplesPerCase`，数量保持相同。整套资料仅含合成局面，加入实际模型输出前应去除账号及凭据。

三维分别给 0、1、2 分。0 表示局面中有明确反例，1 表示解释可成立但依据较弱，2 表示有具体来源支撑。

| 字段 | 评价内容 |
|---|---|
| `continuity` | 尊重已发生的裁决及实际告知，区分真实值、参考值、玩家陈述与待发结果。 |
| `plausibility` | 给玩家留有能验证的解释，目标和值合规；目标或状态变化可以解释答案变化。 |
| `balance` | 结合连续决定给两方的具体推断和行动机会，指出持续帮助某方是否有局势依据。 |

答案越权、非法候选、修改固定字段归入 `hardErrors`。汇总要求资料完整、包含留出案例、无候选版硬错误或零分，且每个案例的任一维度均无评分下降。工具会检查配对样本、分数、证据来源和案例中的有限答案契约。局势判断和评分分歧需要评审者复核，工具汇总人工记录。
