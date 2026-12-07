# LLM 客户端、AI 说书人与 AI 玩家

`@ticktale/llm/client` 提供 OpenAI 兼容的服务端客户端。主出口还提供 AI 说书人和 AI 玩家。玩家协议、状态、动态结构与纯提示拼装由 `@ticktale/llm/player` 提供。服务端通过 `@ticktale/llm/player-content` 单独加载可版本化的提示文案。

## AI 玩家

`createLlmPlayer(options)` 接收本局已加载的 `PlayerContent`、公开剧本角色 ID 和角色卡，从其绑定的账号加载模型凭据。普通房间使用 [createRoomPlayerModel](../../apps/server/src/application/ai-player/runtime/room-player-model.ts) 创建每席 provider。请求由 `speak(context, task, call)` 或 `decide(context, task, call)` 发出，返回带 `gameId`、`playerId`、`requestId` 的 `PlayerTurnResult`。

- 每次请求两条消息。固定 `system` 依次包含 `shared/common.md`、公开剧本角色表和静态输出契约骨架，同一剧本下跨席位、发言与行动共享。动态 `user` 依次放置标准配置、输出要求、发言指引或行动通用规则、公开历史，再按需追加具体行动指引。后段包含本席认知阵营、角色与人设指引、私有历史、状态、当前任务和动态契约。发言发送完整人设、本席过往发言及 `roleStrategies: { own, bluff }`。行动只发送人设的 `summary`、`traits`，按需挂载本席认知角色的行动卡与结构化 `candidateHints`。
- 当前协议 `player-turn-v6` 要求模型返回 `{ update, answer }`。发言为 `{ say: readonly string[]; mentions?: readonly number[] }` 或 `{ silent: true }`，每组条数由人设 `maxBubbles` 限制，`mentions` 仅用于公聊。操作值在正式候选和资格内解析。宿主在 [座位协调器](../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)内统一处理回执和状态提交。
- 模型维护三个状态块：`memory.notebook`、`strategy` 与 `persona.mood`。只有发言可更新笔记；全部行动任务（含确认）禁止 `update.memory`，可返回 `update: {}`。弹性恢复会丢弃行动中多余的笔记更新，保留合法答案。状态解析仍校验结构、枚举与注册范围，再按约定局部合并。
- 每泡聊天正文通过单行可见传输校验后原样交付。单次最多两泡；首泡接受后保留同席锁，尾泡在合法频道窗口内发完或结束后统一提交状态，并从结束时刻计算间隔与冷却。服务端根据公开座号、昵称、静态角色词和模型的 `mentions` 路由唤醒，语义与战术判断由模型完成。
- 默认输出上限 4096 tokens。服务端可用 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 设置完整消息的 UTF-16 字符上限。超限会显式产生 `LlmPlayerCapacityError`。仅行动任务可因格式错误重试一次，保持两条消息，重试说明置于 `user.repair`。凭据回退、截止、取消与物理请求用量使用同一传输组件。

玩家实际启用思考时，单条请求默认限时 60 秒。普通房间的行动窗口从该机会首次启动计时，默认至少预留单条思考超时加 5 秒，且受阶段和任务截止约束。可用 `TICKTALE_PLAYER_THINKING_TIMEOUT_MS` 指定单条思考超时，`TICKTALE_PLAYER_TIMEOUT_MS` 指定通用玩家请求超时，`TICKTALE_PLAYER_TOTAL_BUDGET_MS` 指定玩家回合总预算，`TICKTALE_AI_ACTION_TURN_DEADLINE_MS` 固定房间行动窗口。

每次发言 HTTP 发送前检查宿主发言窗口。启用思考至少需剩余 12 秒，普通发言至少需 4 秒，等于门槛时可发送。可分别通过 `TICKTALE_PLAYER_THINKING_SPEECH_MIN_REMAINING_MS` 和 `TICKTALE_PLAYER_SPEECH_MIN_REMAINING_MS` 调整，单位为毫秒。凭据回退与同凭据重试均按本次凭据复核。

[提示文案](content/player/)由本包发布。[角色打法、人设与完整知识](../content/README.md)由共享内容包发布。 [运行架构](AIPlayerPlan.md)、[回合协议](../../docs/design/ai/prompt.md)和[当前离线评测](test/player-quality/README.md)提供接口和复核入口。

候选提示只使用正式送达的互认、本人能力选择及公开生死，不从聊天或笔记猜测。新 `teamRecognition` 保留 `audience`、`demons` 与 `minions` 候选数组，不从首项推断真实恶魔；对应提示为 `recognitionCandidate`，不把名单中的魔术师认证为真实邪恶队友。旧 `evilRecognition` 仍可读取；`roleInPlay` 仅保留被告知在场的角色，不披露能力来源。模型失败后的宿主回退按角色用途优先避开自身、已知队友、死者或上夜重复目标，再在同级候选中随机抽取；强制选人只有人数不足时才逐级放宽，可选技能默认放弃。

```powershell
pnpm --filter @ticktale/llm typecheck
pnpm --filter @ticktale/llm test
```

## 说书人提示词

玩家固定人数的可选选择携带 `allowedCounts`（如 `[0,2]`），从引擎网关到界面、模型契约及严格解析共同校验；连续范围保留 `min`、`max` 语义。由另一玩家授予的选择只通过 `grantedByOther: true` 标明，本次省略无关的本席行动卡，不暴露实际能力来源。

`src/storyteller/prompts` 提供真实模型 provider 所需的消息生成与输出解析，本身不发起网络请求：

```ts
import {
  buildStorytellerPrompt,
  buildStorytellerRepairPrompt,
  parseStorytellerResponse,
} from '@ticktale/llm';

const prompt = buildStorytellerPrompt(question, optionalContext);
// prompt.messages 可直接用于 OpenAI 兼容的 chat/completions

const answer = parseStorytellerResponse(modelText); // 只取出 answer 原值
```

- 模型只应返回 `{"answer": ...}`。`parseStorytellerResponse` 允许一个完整代码围栏，但拒绝前后散文；它不做领域校验或规范化，freeform 的 schema 与其余答案仍由原网关最终裁定。
- `buildStorytellerRepairPrompt(question, { previous, error })` 在解析或约束失败后生成一次纠错请求，复用原题、上次输出和回答契约；上次输出超过 4000 字符、错误文本超过 500 字符时保留头尾截断，不会截掉末尾的 JSON 主体。
- `projectQuestion` 只投影可序列化字段，不会把 `schema`、函数或引擎对象发给模型；`reference` 和 `form.value` 会做 JSON 深拷贝。
- `content/storyteller/` 的严格清单提供独立静态 `system.md`、纠错指令和六张场景卡。场景卡与命中的角色导演卡只注入 `user` 的「裁决指引」。无序选人、选角色、三伪装候选按对局和决策身份确定性重排，初次请求与纠错保持一致，不修改引擎候选和答案映射。
- `balanceSummary` 保留真实存活与阵营人数、恶魔存活状态、有限死人余票、天数、处决次数及终盘标记，超长上下文裁剪时仍完整保留。生产主持快照区分真实生死、公开生死和僵怖假死后的有限票。请求 trace 携带实际使用的 `promptDigest` 与 `contentDigest`。
- `StorytellerPromptContext` 是可选的游戏上下文（阶段、夜晚/白天、座位真相、剧本角色、公开事实），由调用方提供；`createLlmStoryteller` 可通过 `context` 选项注入静态对象或每次裁决求值的函数。AI 房间通过服务端的 room-llm-storyteller 工厂提供当前引擎工作状态的只读说书人投影，包含同一夜前序行动已改变的状态；客户端快照仍使用已提交基线。房间按裁决的正式角色提供完整的能力、运作方式和规则细节，采用 `ruleKnowledge.sections`。
- 提示词包含说书人可见的角色真相；宿主仅将提示和答案写入受权限、保留期控制的请求记录，不向普通日志或未授权客户端暴露，密钥始终脱敏。

## 模型调用

`createLlmStoryteller` 把提示词、模型请求、回退与纠错串成 core 的 `Storyteller`。凭据每次裁决重新读取，`baseUrl` 来自管理员维护的预设，账号只能选择预设：

```ts
import { createLlmStoryteller } from '@ticktale/llm';

const provider = createLlmStoryteller({
  loadCredentials: () => aiSettings.credentials(configurationOwnerId),
});
```

- 请求直接发往管理员预设中的完整接口地址，请求体为 JSON mode：`stream: false`、`response_format: { type: 'json_object' }`；`temperature` 默认 0.7（可配置，0–2）。思考开关、思考强度选项及输出最大值按预设的模型能力适配，不使用域名或模型名白名单。默认输出上限为 1024，开启思考时默认 4096；显式 `maxTokens` 优先，并按预设能力上限校验。总输出额度包含思考，过小仍可能没有完整答案。提名和投票使用既有的 512 上限及能力允许时关闭思考，其他角色行动与主持保留凭据配置。
- 大剧本的魔典类问题可能超过默认 `max_tokens`，会以 invalid-json 触发纠错并最终失败；按剧本规模调高 `maxTokens`。
- 按凭据顺序回退。单次裁决总预算默认 30 秒，未配置 `timeoutMs` 时单条请求可使用剩余裁决预算；显式单条超时仍受剩余总预算约束。网络错误、超时与 HTTP 非 2xx 换下一条，外部取消立即终止。
- 模型输出无法解析或不符合问题形状时，同一条目只纠错一次；仍失败再换下一条。凭据读取失败抛 `reason: 'unavailable'`，全部条目失败抛 `'failed'` 或 `'timeout'`，外部取消抛 `'cancelled'`，无可用条目抛 `'no-credentials'`；`LlmStorytellerError` 同时带 `attempts`（尝试的条目数）与 `requests`（实际出站请求数，含纠错）。由控制面按失败暂停自动主持。
- 返回前把答案收敛到 `Storyteller` 端口承诺的形状：`choosePlayer` 返回 candidates 中的 `PlayerRef`，`chooseRole` 返回 candidates 中的 `Role`，`freeform` 返回 `schema.parse` 的结果；领域校验与再次规范化仍由引擎网关负责。

账号设置使用 `@ticktale/llm/client` 的 `testModelConnection({ baseUrl, apiKey, model })` 检查配置。检测与说书人共用 `requestChatCompletion`，其中 `baseUrl` 是完整接口地址；调用方必须只传入由管理员预设解析出的地址，该函数本身只校验 http(s) 形式，不做来源或地址安全分类。宿主应按出站策略注入 `fetch`（先解析并固定连接地址、关闭或逐跳校验重定向）；`ChatFetchInit` 是自定义结构，不能直接把 `globalThis.fetch` 赋给 `fetch`，需要包一层。不要记录请求体、模型输出或密钥。
