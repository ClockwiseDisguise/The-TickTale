# 说书人适配器

本包依赖 `core`，实现其 `Storyteller` 接口。当前提供脚本适配器与 OpenAI 兼容模型 provider；服务端默认仍未自动注入模型 provider。不要从浏览器导入本包。运行与存储边界见 [Runtime.md](../../docs/Runtime.md)。

```ts
import { createScriptedStoryteller } from '@ticktale/storyteller';

const storyteller = createScriptedStoryteller({
  steps: [
    { type: 'chooseAlignment', answer: 'good' },
    { type: 'freeform', answer: { type: 'empathCount', count: 1 } },
  ],
});
```

每个实例拥有一份独立脚本。`steps` 按调用顺序消费，问题类型或可选 `roleId` 不匹配时拒绝且不消费；脚本耗尽明确失败。`answer` 可以是值，也可以是接收 `StorytellerQuestion` 的同步函数。freeform 答案先通过问题自己的 schema，其余答案由引擎原网关规范化和校验。所有裁定统一通过 `decide`，信息内容的约束由调用方提供。

服务端组合根通过异步 `createServer({ storyteller: roomId => createScriptedStoryteller(...) })` 注入每局实例（从 `@ticktale/server` 导入）。监督者在开局后发送协议 v3 请求：

```json
{
  "version": 3,
  "kind": "request",
  "requestId": "enable-automation-1",
  "type": "storyteller.control",
  "payload": { "roomId": "实际房号", "mode": "automated" }
}
```

使用现有已认证 WS 连接发送。改为 `human` 可接管；每次新操作使用唯一 requestId。模式切换时控制权版本递增，旧任务结果失效。脚本错误使监督者可见状态变为 failed，原决策保留，需切回 human 处理。自动执行仅回答说书人决策，不替玩家行动，也不自动推进昼夜。

角色包根据能力规则构造假信息的 freeform 问题和 schema，经引擎待决策链路交给桥调用 `decide`。脚本以普通 freeform 步骤回答；引擎负责送达角色最终提交的信息。

## 提示词系统

`src/llm/prompts` 提供真实模型 provider 所需的消息生成与输出解析，本身不发起网络请求：

```ts
import {
  buildStorytellerPrompt,
  buildStorytellerRepairPrompt,
  parseStorytellerResponse,
} from '@ticktale/storyteller';

const prompt = buildStorytellerPrompt(question, optionalContext);
// prompt.messages 可直接用于 OpenAI 兼容的 chat/completions

const answer = parseStorytellerResponse(modelText); // 只取出 answer 原值
```

- 模型只应返回 `{"answer": ...}`。`parseStorytellerResponse` 允许一个完整代码围栏，但拒绝前后散文；它不做领域校验或规范化，freeform 的 schema 与其余答案仍由原网关最终裁定。
- `buildStorytellerRepairPrompt(question, { previous, error })` 在解析或约束失败后生成一次纠错请求，复用原题、上次输出和回答契约；上次输出超过 4000 字符、错误文本超过 500 字符时保留头尾截断，不会截掉末尾的 JSON 主体。
- `projectQuestion` 只投影可序列化字段，不会把 `schema`、函数或引擎对象发给模型；`reference` 和 `form.value` 会做 JSON 深拷贝。
- `StorytellerPromptContext` 是可选的游戏上下文（阶段、夜晚/白天、座位真相、剧本角色、公开事实），由调用方提供；`createLlmStoryteller` 可通过 `context` 选项注入静态对象或每次裁决求值的函数，server 尚未接线。
- 提示词包含说书人可见的角色真相，这是功能必需；接入 provider 时必须按账号配置、出站地址与日志脱敏规则处理，不能记录 prompt、答案或密钥。

## 模型调用

`createLlmStoryteller` 把提示词、模型请求、回退与纠错串成 core 的 `Storyteller`。凭据每次裁决重新读取，`baseUrl` 来自管理员维护的预设，账号只能选择预设：

```ts
import { createLlmStoryteller } from '@ticktale/storyteller';

const provider = createLlmStoryteller({
  loadCredentials: () => aiSettings.credentials(storytellerId),
});
```

- 请求直接发往预设中的完整接口地址（例如 `POST https://api.deepseek.com/chat/completions`），请求体为 JSON mode：`stream: false`、`response_format: { type: 'json_object' }`；`temperature` 默认 0.7（可配置，0–2），`max_tokens` 默认 1024。`thinking` 是供应商扩展字段，默认不发送；面向支持该开关的供应商可传 `thinking: 'enabled' | 'disabled'`。
- 大剧本的魔典类问题可能超过默认 `max_tokens`，会以 invalid-json 触发纠错并最终失败；按剧本规模调高 `maxTokens`。
- 按凭据顺序回退。单条请求默认 15 秒超时，单次裁决总预算默认 30 秒；网络错误、超时与 HTTP 非 2xx 换下一条，外部取消立即终止。
- 模型输出无法解析或不符合问题形状时，同一条目只纠错一次；仍失败再换下一条。凭据读取失败抛 `reason: 'unavailable'`，全部条目失败抛 `'failed'` 或 `'timeout'`，外部取消抛 `'cancelled'`，无可用条目抛 `'no-credentials'`；`LlmStorytellerError` 同时带 `attempts`（尝试的条目数）与 `requests`（实际出站请求数，含纠错）。由控制面按失败暂停自动主持。
- 返回前把答案收敛到 `Storyteller` 端口承诺的形状：`choosePlayer` 返回 candidates 中的 `PlayerRef`，`chooseRole` 返回 candidates 中的 `Role`，`freeform` 返回 `schema.parse` 的结果；领域校验与再次规范化仍由引擎网关负责。

低层调用可直接使用 `requestChatCompletion({ baseUrl, apiKey, model, messages })`，其中 `baseUrl` 是完整接口地址；调用方必须只传入由管理员预设解析出的地址，该函数本身只校验 http(s) 形式，不做来源或地址安全分类。宿主应按出站策略注入 `fetch`（先解析并固定连接地址、关闭或逐跳校验重定向）；`ChatFetchInit` 是自定义结构，不能直接把 `globalThis.fetch` 赋给 `fetch`，需要包一层。不要记录请求体、模型输出或密钥。
