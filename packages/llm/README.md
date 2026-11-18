# LLM 客户端、AI 说书人与 AI 玩家

`@ticktale/llm/client` 提供 OpenAI 兼容的服务端客户端。`@ticktale/llm` 导出同一客户端以及使用它的 AI 说书人、AI 玩家、提示词工具和类型。

## AI 玩家

`createLlmPlayer(options)` 提供独立的 `speak` 与 `decide`。同一实例可供多个座位并发调用，每次输入显式携带该座位的信息。调用方按对局和玩家保存已发生的经历，并将需要的历史随下一次调用传入。接口定义位于 [player/types.ts](src/player/types.ts)，设计见 [AIPlayerPlan.md](AIPlayerPlan.md)。

```ts
import { createLlmPlayer, type PlayerContext } from '@ticktale/llm';

const player = createLlmPlayer({
  loadCredentials: async () => [{
    baseUrl: 'https://model.example/chat/completions',
    apiKey: 'YOUR_SERVER_SIDE_KEY',
    model: 'YOUR_MODEL',
  }],
});

const context: PlayerContext = {
  gameId: 'game-1', playerId: 'p2', seat: 2,
  day: 1, phase: 'day', stage: 'chat',
  self: { role: 'empath', alignment: 'good' },
  players: [
    { id: 'p1', seat: 1, name: '玩家一', alive: true },
    { id: 'p2', seat: 2, name: '玩家二', alive: true },
    { id: 'p3', seat: 3, name: '玩家三', alive: true },
  ],
  scriptRoles: [{ id: 'empath', name: '共情者', ability: '每夜得知相邻存活玩家中邪恶玩家的数量。' }],
  information: [{ id: 'night-1', playerId: 'p2', day: 1, phase: 'night', text: '你得知数字 1。' }],
  publicFacts: [{ id: 'dawn-1', day: 1, phase: 'day', text: '首夜无人死亡。' }],
  actions: [],
  chat: [{ gameId: 'game-1', seq: 1, day: 1, phase: 'day', senderId: 'p1', recipientId: 'p2', body: '你有线索吗？' }],
};

const speech = await player.speak(context, {
  id: 'speech-1', kind: 'public', reason: '白天分享线索',
});
const reply = await player.speak(context, {
  id: 'reply-1', kind: 'reply', peerId: 'p1', reason: '回复玩家一的私聊',
});
const decision = await player.decide(context, {
  id: 'nomination-1', kind: 'nominate', prompt: '是否提名一位玩家？', candidates: [1, 3],
});

// Each result binds the host's identity and request id to a validated intent.
// { gameId: 'game-1', playerId: 'p2', requestId: 'nomination-1',
//   intent: { kind: 'nominate', targetSeat: 3 } }
```

发言机会支持 `public`、指定对象的 `reply` 和携带 `peerIds` 的主动 `direct`。输出为 `silent`、`public { body, followUps? }` 或 `direct { peerId, body, followUps? }`。`body` 是首条消息，`followUps` 最多两条，一次生成共 1–3 个气泡；旧的仅 `body` 输出保持兼容。每条按单行 NFC 可见文本校验，长度为 1–300 个 Unicode 码点，整组合计不超过 300 码点。提示建议普通气泡 8–35 字，允许简短回答与较长辩护。回复机会只接受原私聊对象，主动私聊只接受提供的成员。

单人局宿主逐条调用正常聊天入口，组内间隔 2–4 秒。公聊组占有话轮直到完成或取消；真人同频道插话、阶段或提名变化、到期及发送失败会取消未发尾句。只有实际送达的气泡进入座位上下文，用量摘要分别计发言组和气泡数。已送达的明确单人公开问题可触发一次定向 AI 回答，回答不会继续触发自动接话；AI 之间不主动私聊。

| 行动问题的 kind | 必需的约束 | intent 字段 |
| --- | --- | --- |
| `choosePlayers` | `candidates`、`min`、`max` | `seats` |
| `chooseRole` | 角色 ID `candidates` | `roleId` |
| `chooseAlignment` | `good` 或 `evil` 的 `candidates` | `alignment` |
| `nominate` | 合法座号 `candidates` | `targetSeat`，也可返回 `skip` |
| `vote` | `nominator`、`nominee`、`canRaise`、`isDead`、`deadVoteAvailable` | `raised`、`useDeadVote` |
| `ability` | `options` 中的 `id`、`description` | `optionId`，宿主将选项映射到具体能力操作 |
| `confirm` | 本次确认的 `prompt` | `kind: 'confirm'`，直接确认并节省模型请求 |

所有行动问题带 `id` 和 `prompt`。选人、角色、阵营和能力问题可显式设置 `allowSkip: true`。投票中死亡玩家举手需要同时确认使用尚未消耗的死亡票；`canRaise: false` 可表达管家暂不能举手等状态。模型回答通过 `{"answer": intent}` 信封解析，额外字段、重复目标和候选范围外答案会被拒绝。

投票问题可带 `focusEvidenceIds?: readonly string[]`，指定本次决定必须看到的已送达证词。单人宿主为初次投票、资格变更和有限复核传入本席选中的 ID。provider 验证其唯一性、当前席位可见性及来源闭包，并在旧历史之前完整装入证词。未知、他人私聊、异局、重复 ID 或必要证据装不进预算时返回 `invalid-request`，不发模型请求。自定义宿主可省略该字段，沿用普通材料选择。投票解析仍只接受 `raised / useDeadVote`；格式说明使用任务中的候选，不把首位候选或默认弃票作为单选示例。

宿主对输入信息完成授权，再交给 provider 按字段白名单投影。`self` 使用本人的认知身份，`information` 和 `actions` 按 `playerId` 筛选。`publicFacts` 包含公开事件；玩家正式声明带 `claimantSeat`，与聊天统一标为 `unverified-player-claim`。正式文字声明还可提供渲染前的 `statementBody` 和收到声明时本席去重聊天行数 `observedChatCount`，用于判断跨流先后；这两项辅助字段在发送模型前移除。同一昼夜缺少可靠跨流顺序的引用保留未确认来源。私密能力展示写入本人的 `information`。聊天仅保留同局公聊和本人参与的私聊，频道内 `seq` 的去重键含对局及会话双方。成员 ID 用于聊天对象，座号用于规则目标。

`viewpoint` 由允许的原始行重新构建，传入的衍生观点不会覆盖它。证据保留事件 `id / kind / sourceIds / text` 和说话者。明确转述使用可唯一核对的既有来源；无法核对时为 `[]`。不同人的独立亲历保留不同来源，混合发言可同时保留本人及被引用来源。正式声明和聊天共用此规则。`position` 分别保留本人已公开的自称、承诺及已成功提交的票；草稿和失败动作不进入已完成记忆。

序列化任务与投影上下文默认合计不超过 16000 字符，可用 `contextMaxChars` 调整。模型取得本人认知角色和当前任务所需的完整公开规则，其他角色保留公开名字；`ruleStatus` 区分 `full / omitted / missing`。发言使用已装入的完整能力卡选择新伪装，本人缺少说明时可如实报身份并说明未知。预算优先保留选中的必要证词、可见来源、关联指控和撤回，再填较早正式信息和近期对话。必要结构本身超限会返回 `invalid-request`，省略或安全截短历史时设置 `historyTruncated`。返回的意图由宿主确认发送或行动完成后写入经历。

单人投票控制器每席每次提名至多增加一次聊天复核，触发依据为实际送达的退水或首份新增独立旁证。相同选择不重复写入，失败或失效复核保留此前有效票；管家等资格变化单独处理。房间投影的可选 `voting.writePaused: true` 只对尚有开放票位的玩家表示匿名暂停，不带声明者及内容，也不进入模型上下文。恢复与提交均重新核对引擎窗口。部署该投影时，使用旧严格 schema 的客户端需要同步更新。

调用复用现有 JSON mode 模型客户端。`timeoutMs` 默认 15000，`totalBudgetMs` 默认 30000，`maxTokens` 默认 1024，可配置 `temperature`、`thinking`、`fetch` 和 `now`。凭据按顺序回退，每条凭据对格式或答案约束错误纠正一次。每次调用的第三参数可传 `{ signal, deadlineAt }`，其中 `deadlineAt` 是与 `now()` 使用同一时钟的绝对毫秒数。凭据读取、网络调用和纠错共享总预算，取消与超时会终止等待并阻止迟到结果成功返回。

失败抛出 `LlmPlayerError`，包含 `reason`、`attempts` 与 `requests`。`reason` 为 `invalid-request`、`cancelled`、`timeout`、`no-credentials`、`unavailable` 或 `failed`。`onCall` 只提供调用类型、结果类别、模型或固定回答路径、计数、耗时与输入字符数，回调异常不影响结果。模型端点和出站控制沿用下文的客户端约定。宿主接入时负责当前状态复核、消息发送、命令执行和行为调度。

包级回归使用可注入的模型响应，覆盖会话隔离、连续经历、合法动作、纠错、模型回退与时限。

```powershell
pnpm --filter @ticktale/llm test
pnpm --filter @ticktale/llm typecheck
```

## 发言调度

`createPlayerSpeechScheduler()` 为一场对局管理发言机会。宿主提供每名玩家当前可见的 `context` 和对应的 `revision`，周期性调用 `tick()`。调度器提前调用 `speak` 生成回复，在等待、冷却和真人停顿条件满足后，通过 `tick()` 一次性交付可发送的意图。模型耗时与等待时间并行计算。

| 参数 | 默认值（毫秒） | 生效范围 |
| --- | --- | --- |
| `delaysMs.opening`、`delaysMs.proactive` | `[3000, 8000]` | 开场、主动分享或主动私聊 |
| `delaysMs.mentioned`、`delaysMs.reply`、`delaysMs.defense` | `[2000, 6000]` | 被点名、私聊回复、提名辩护 |
| `publicGapMs` | `[2000, 4000]` | 全场相邻两条 AI 公聊 |
| `publicCooldownMs` | `[10000, 20000]` | 同一玩家连续公聊 |
| `directCooldownMs` | `[2000, 6000]` | 同一对成员的私聊 |
| `humanPauseMs` | `2000` | 同一频道内最近一次真人消息后的等待 |

区间两端均包含在随机采样范围内，允许配置为 `[0, 0]`。每个机会在入队时采样等待时间，发送意图交付时采样下一次冷却。同一机会因上下文更新而重新生成时，会从更新被检测到的时刻重新采样等待时间。`priority` 可覆盖触发类型的优先级，数值越小越优先；默认依次为 `defense`、`reply`、`mentioned`、`opening`、`proactive`。优先级相同的机会依入队顺序处理，各机会仍须满足自己的时间限制。

下面沿用上面的 `player` 与 `context`。

```ts
import { createPlayerSpeechScheduler } from '@ticktale/llm';

let visibleState = { context, revision: '1' };
const scheduler = createPlayerSpeechScheduler({
  gameId: context.gameId,
  player,
  getState: playerId => playerId === visibleState.context.playerId ? visibleState : undefined,
  timing: {
    delaysMs: { opening: [3000, 8000], reply: [2000, 6000] },
    publicGapMs: [2000, 4000],
    publicCooldownMs: [10000, 20000],
    directCooldownMs: [2000, 6000],
    humanPauseMs: 2000,
  },
});

const id = scheduler.schedule({
  playerId: context.playerId,
  opportunity: { id: 'opening-1', kind: 'public', reason: '白天开场分享线索' },
  trigger: 'opening',
  expiresAt: Date.now() + 30_000,
});

// Called periodically by the host. The first tick starts generation.
// A later tick releases each eligible intent once.
const ready = scheduler.tick();
for (const speech of ready) {
  // speech.result contains gameId, playerId, requestId and intent.
  // The host checks speech.revision, then sends through its authorized chat API.
}

// After updating the player's visible conversation, debounce the human message.
visibleState = { context: { ...context, chat: [...context.chat!, {
  gameId: context.gameId, seq: 1, day: 1, phase: 'day', senderId: 'p1', body: '我再补充一句。',
}] }, revision: '2' };
scheduler.noteHumanMessage({ senderId: 'p1' });

// A private message pauses only that pair's pending conversation.
scheduler.noteHumanMessage({ senderId: 'p1', recipientId: 'p2' });
// A public typing signal holds ordinary public work for five seconds.
// Renew at most once every three seconds; do not include the draft text.
scheduler.noteHumanTyping();
scheduler.cancel(id);
scheduler.dispose();
```

`getState` 返回的版本与对应玩家获得的新信息同步更新。版本应只跟随该玩家有权读取的变化，确保第三方私聊不会改变无关玩家的发言节奏。准备中的回复、包括沉默结果，在每次 `tick()` 时重新核对版本；同阶段的新版本会触发重新生成。昼夜、天数、细分阶段发生变化或 `getState` 返回 `undefined` 时，旧机会被取消。对局结束时调用 `dispose()`，当前模型请求随之取消，迟到结果被忽略。

`noteHumanMessage` 会使受影响频道中的草稿失效，连续调用将等待窗口延长到最后一条真人消息之后。公聊与各对成员的私聊分别计算停顿和间隔。宿主根据点名、私聊对象和辩护角色安排相关玩家的机会；AI 自身的消息由宿主按实际交流需要产生后续机会。

`noteHumanTyping()` 使用调度器时钟，把普通公聊的启动和交付暂缓 5 秒；再次调用续期。辩护和原有截止时间优先，私聊不受影响。单人宿主同时暂停已生成组的未发公聊气泡；输入信号本身不取消尾句，实际公聊插话才取消。客户端信号仅含 `{ type: 'typing', channel: 'public' }`，草稿内容留在本机。

每个机会必须有未来的 `expiresAt`。该时限也传入 `speak` 的 `deadlineAt`，超时的机会会在 `tick()` 中清理。相同玩家与机会 ID 的重复提交返回原调度 ID。同一玩家的新公聊机会会替换尚未交付的旧公聊；指定单一对象的主动私聊与私聊回复共享替换位置，候选多个对象的主动私聊按候选集合合并。模型失败后 `onFailure` 报告 `model-failed`，结果身份或发言契约不合法时报告 `invalid-result`，状态读取异常时报告 `state-unavailable`。失败事件只携带调度 ID、玩家 ID 和类别，其他玩家可继续发言。需要重试时由宿主用新的机会 ID 提交。

冷却从调度器交付意图时开始计算，宿主承担实际发送与最终状态复核。`now` 与 `random` 可注入，便于使用逻辑时钟和确定性随机源进行测试。`tick()` 的调用频率决定交付精度。

## 提示词系统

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
- `StorytellerPromptContext` 是可选的游戏上下文（阶段、夜晚/白天、座位真相、剧本角色、公开事实），由调用方提供；`createLlmStoryteller` 可通过 `context` 选项注入静态对象或每次裁决求值的函数。AI 房间通过服务端的 room-llm-storyteller 工厂提供当前引擎工作状态的只读说书人投影，包含同一夜前序行动已改变的状态；客户端快照仍使用已提交基线。
- 提示词包含说书人可见的角色真相，这是功能必需；接入 provider 时必须按账号配置、出站地址与日志脱敏规则处理，不能记录 prompt、答案或密钥。

## 模型调用

`createLlmStoryteller` 把提示词、模型请求、回退与纠错串成 core 的 `Storyteller`。凭据每次裁决重新读取，`baseUrl` 来自管理员维护的预设，账号只能选择预设：

```ts
import { createLlmStoryteller } from '@ticktale/llm';

const provider = createLlmStoryteller({
  loadCredentials: () => aiSettings.credentials(configurationOwnerId),
});
```

- 请求直接发往预设中的完整接口地址（例如 `POST https://api.deepseek.com/chat/completions`），请求体为 JSON mode：`stream: false`、`response_format: { type: 'json_object' }`；`temperature` 默认 0.7（可配置，0–2），`max_tokens` 默认 1024。`thinking` 是供应商扩展字段，未知端点默认不发送；官方 `https://api.deepseek.com` 的 `deepseek-flash`、`deepseek-v4-flash` 和 `deepseek-v4-pro` 默认发送 `thinking: { type: 'disabled' }`，避免思考内容耗尽短裁决输出预算后返回空答案。显式传入 `thinking: 'enabled' | 'disabled'` 优先于默认值；启用思考时应相应增加 `maxTokens`。行为依据 [DeepSeek 思考模式文档](https://api-docs.deepseek.com/guides/thinking_mode/)。
- 大剧本的魔典类问题可能超过默认 `max_tokens`，会以 invalid-json 触发纠错并最终失败；按剧本规模调高 `maxTokens`。
- 按凭据顺序回退。单条请求默认 15 秒超时，单次裁决总预算默认 30 秒；网络错误、超时与 HTTP 非 2xx 换下一条，外部取消立即终止。
- 模型输出无法解析或不符合问题形状时，同一条目只纠错一次；仍失败再换下一条。凭据读取失败抛 `reason: 'unavailable'`，全部条目失败抛 `'failed'` 或 `'timeout'`，外部取消抛 `'cancelled'`，无可用条目抛 `'no-credentials'`；`LlmStorytellerError` 同时带 `attempts`（尝试的条目数）与 `requests`（实际出站请求数，含纠错）。由控制面按失败暂停自动主持。
- 返回前把答案收敛到 `Storyteller` 端口承诺的形状：`choosePlayer` 返回 candidates 中的 `PlayerRef`，`chooseRole` 返回 candidates 中的 `Role`，`freeform` 返回 `schema.parse` 的结果；领域校验与再次规范化仍由引擎网关负责。

账号设置使用 `@ticktale/llm/client` 的 `testModelConnection({ baseUrl, apiKey, model })` 检查配置。检测与说书人共用 `requestChatCompletion`，其中 `baseUrl` 是完整接口地址；调用方必须只传入由管理员预设解析出的地址，该函数本身只校验 http(s) 形式，不做来源或地址安全分类。宿主应按出站策略注入 `fetch`（先解析并固定连接地址、关闭或逐跳校验重定向）；`ChatFetchInit` 是自定义结构，不能直接把 `globalThis.fetch` 赋给 `fetch`，需要包一层。不要记录请求体、模型输出或密钥。
