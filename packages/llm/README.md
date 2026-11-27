# LLM 客户端、AI 说书人与 AI 玩家

`@ticktale/llm/client` 提供 OpenAI 兼容的服务端客户端。主出口还提供 AI 说书人和 AI 玩家。玩家协议、状态、动态结构与纯提示拼装由 `@ticktale/llm/player` 提供。服务端通过 `@ticktale/llm/player-content` 单独加载可版本化的提示文案。

## AI 玩家

`createLlmPlayer(options)` 接收本局已加载的 `PlayerContent`、公开剧本角色 ID 和角色卡，从其绑定的账号加载模型凭据。普通房间使用 [createRoomPlayerModel](../../apps/server/src/application/ai-player/runtime/room-player-model.ts) 创建每席 provider。请求由 `speak(context, task, call)` 或 `decide(context, task, call)` 发出，返回带 `gameId`、`playerId`、`requestId` 的 `PlayerTurnResult`。

- 每次请求两条消息。固定 `system` 包含共用提示、认知阵营说明、输出约束、公开剧本角色表，末尾为只读 `roleStrategies: { own, bluff }`，统一提供本席认知角色和当前不同伪装角色的打法卡。最多两张，无不同伪装时 `bluff` 为 `null`。认知角色、阵营或不同伪装角色变化时重建前缀；聊天、笔记和情绪变化不重建。动态 `user` 按前缀缓存友好顺序排布：静态段（`persona`、`standardSetup`）→ 仅追加段（`information`、`actions`、`log`、`myPastStatements`）→ 每轮易变段（`self`、`memory`、`strategy`、`mood`、`task`、`contract`）。本席可见的原始记录完整发送。
- 当前协议 `player-turn-v5` 要求模型返回 `{ update, answer }`。发言为 `{ say: readonly string[]; mentions?: readonly number[] }` 或 `{ silent: true }`，每组条数由人设 `maxBubbles` 限制，`mentions` 仅用于公聊。操作值在正式候选和资格内解析。宿主在 [座位协调器](../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)内统一处理回执和状态提交。
- 模型维护三个状态块：`memory` 精简为自由文本推理笔记本 `notebook: string`，保留 `strategy` 与 `persona.mood`。状态解析校验结构、枚举与注册范围，再按约定局部合并；不映射数值或归一化。
- 每泡聊天正文通过单行可见传输校验后原样交付。单次最多两泡；首泡接受后保留同席锁，尾泡在合法频道窗口内发完或结束后统一提交状态，并从结束时刻计算间隔与冷却。服务端根据公开座号、昵称、静态角色词和模型的 `mentions` 路由唤醒，语义与战术判断由模型完成。
- 默认输出上限 4096 tokens。服务端可用 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 设置完整消息的 UTF-16 字符上限。超限会显式产生 `LlmPlayerCapacityError`。格式错误最多重试一次，保持两条消息，重试说明置于 `user.task`。凭据回退、截止、取消与物理请求用量使用同一传输组件。

[提示文案](content/player/)由本包发布。[角色打法、人设与完整知识](../content/README.md)由共享内容包发布。 [运行架构](AIPlayerPlan.md)、[回合协议](../../docs/design/ai/prompt.md)和[当前离线评测](test/player-quality/README.md)提供接口和复核入口。

```powershell
pnpm --filter @ticktale/llm typecheck
pnpm --filter @ticktale/llm test
```

## 说书人提示词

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
- `StorytellerPromptContext` 是可选的游戏上下文（阶段、夜晚/白天、座位真相、剧本角色、公开事实），由调用方提供；`createLlmStoryteller` 可通过 `context` 选项注入静态对象或每次裁决求值的函数。AI 房间通过服务端的 room-llm-storyteller 工厂提供当前引擎工作状态的只读说书人投影，包含同一夜前序行动已改变的状态；客户端快照仍使用已提交基线。房间按裁决的正式角色提供完整的能力、运作方式和规则细节，采用 `ruleKnowledge.sections`。
- 提示词包含说书人可见的角色真相，这是功能必需；接入 provider 时必须按账号配置、出站地址与日志脱敏规则处理，不能记录 prompt、答案或密钥。

## 模型调用

`createLlmStoryteller` 把提示词、模型请求、回退与纠错串成 core 的 `Storyteller`。凭据每次裁决重新读取，`baseUrl` 来自管理员维护的预设，账号只能选择预设：

```ts
import { createLlmStoryteller } from '@ticktale/llm';

const provider = createLlmStoryteller({
  loadCredentials: () => aiSettings.credentials(configurationOwnerId),
});
```

- 请求直接发往预设中的完整接口地址（例如 `POST https://api.deepseek.com/chat/completions`），请求体为 JSON mode：`stream: false`、`response_format: { type: 'json_object' }`；`temperature` 默认 0.7（可配置，0–2），`max_tokens` 默认 1024。`thinking` 是供应商扩展字段，未知端点默认不发送；官方 `https://api.deepseek.com` 的 `deepseek-flash`、`deepseek-v4-flash` 和 `deepseek-v4-pro` 默认发送 `thinking: { type: 'disabled' }`，避免思考内容耗尽短裁决输出预算后返回空答案。凭据可带 `thinking: 'enabled' | 'disabled'`，优先于端点默认值；provider 级选项又优先于凭据值。`thinking: 'enabled'` 时 `max_tokens` 自动抬到至少 `MIN_MAX_TOKENS_WITH_THINKING`（4096），无需调用方自行调整。行为依据 [DeepSeek 思考模式文档](https://api-docs.deepseek.com/guides/thinking_mode/)。
- 大剧本的魔典类问题可能超过默认 `max_tokens`，会以 invalid-json 触发纠错并最终失败；按剧本规模调高 `maxTokens`。
- 按凭据顺序回退。单条请求默认 15 秒超时，单次裁决总预算默认 30 秒；网络错误、超时与 HTTP 非 2xx 换下一条，外部取消立即终止。
- 模型输出无法解析或不符合问题形状时，同一条目只纠错一次；仍失败再换下一条。凭据读取失败抛 `reason: 'unavailable'`，全部条目失败抛 `'failed'` 或 `'timeout'`，外部取消抛 `'cancelled'`，无可用条目抛 `'no-credentials'`；`LlmStorytellerError` 同时带 `attempts`（尝试的条目数）与 `requests`（实际出站请求数，含纠错）。由控制面按失败暂停自动主持。
- 返回前把答案收敛到 `Storyteller` 端口承诺的形状：`choosePlayer` 返回 candidates 中的 `PlayerRef`，`chooseRole` 返回 candidates 中的 `Role`，`freeform` 返回 `schema.parse` 的结果；领域校验与再次规范化仍由引擎网关负责。

账号设置使用 `@ticktale/llm/client` 的 `testModelConnection({ baseUrl, apiKey, model })` 检查配置。检测与说书人共用 `requestChatCompletion`，其中 `baseUrl` 是完整接口地址；调用方必须只传入由管理员预设解析出的地址，该函数本身只校验 http(s) 形式，不做来源或地址安全分类。宿主应按出站策略注入 `fetch`（先解析并固定连接地址、关闭或逐跳校验重定向）；`ChatFetchInit` 是自定义结构，不能直接把 `globalThis.fetch` 赋给 `fetch`，需要包一层。不要记录请求体、模型输出或密钥。
