# AI 玩家运行架构

每个 AI 玩家只接收自己有权查看的信息。AI 说书人走独立的裁决通道，可按当前问题读取规则依据和机制真相。两者的输入、输出和状态彼此分开。

## 从对局到模型

[席位上下文](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)从授权视图和送达记录生成本席事实。例如，中了毒的占卜师会读到说书人实际给出的答案。如果它从未得知中毒，就没有依据把中毒写成已确认事实。模型可以在[个人笔记](player-state.md)中保留这一猜测。

房间的[行动适配器](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts)把待答问题转换为模型任务，保留当下可用的候选范围。语言模型包按[回合协议](prompt.md)组装两条消息，校验答案结构。最终合法性仍由房间在提交时判断。

## 公聊怎样接话

[发言调度器](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-scheduler.ts)首日默认安排最多 4 席开场，优先让当天新死者和有首夜信息的席位发言。之后每天最多 3 席开场，新死者优先，存活者按此前发言次数和时间排序。前两席可以并行准备，按开场顺序发布。除回应点名外，死者只有在当天刚死，或还持有幽灵票且场上至多 5 人存活时，才有一次主动发言机会。死者选择沉默也会用掉这次机会，仍可回应新的点名。

[唤醒路由](../../../apps/server/src/application/ai-player/runtime/speech-wake-router.ts)合并真人短时间内的连续消息，结合座号、昵称、角色词和 AI 的 `mentions` 选择回应者。真人发言通常只唤醒一席，明确要求几人轮流回答时才按点名顺序安排多席。没有点名时，优先找对发言者的身份或信息已有笔记的 AI。普通陈述中提及角色或座号仅供选人，最多安排一席主动接话，仍可沉默。

[公聊秩序管理器](../../../apps/server/src/application/ai-player/runtime/floor-manager.ts)按已送达的公聊轮次计数，私聊不会推进公聊冷却。

- 真人点名或 AI 明确向某席提问时，优先安排被点名的 AI。调度器暂停其他主动发言，优先权最长保留 18 秒，经过两轮新发言或切换阶段也会失效。
- 最近 4 轮中同一目标被提及至少 3 次，接下来 3 轮引导其他人转向新线索。两人在最近 6 轮里交替点名 4 次，接下来 4 轮暂停双方互相唤醒。当天 AI 至少发言 6 条后，若对某席的提及占比达到 40%，主动发言会收到换线索的提示，点名回复和庭审不受这条提示限制。
- 默认每 4 轮 AI 发言留出 4～6 秒供真人插话。真人发言将剩余停顿缩短到至多 1.5 秒，保留已有计数和冷却。讨论安静 11 秒后，优先找当日还没发言的存活席位接续。
- 正在询问提名或上一轮刚结算的 4 秒内，暂停新主动公聊，只处理真人直接点名。进入庭审后，指控和辩护使用独立的发言机会。席位发表庭审发言后，调度器清掉对该席较早的点名，保留之后真人提出的新问题。

## 私聊和邪恶频道

[私聊调度器](../../../apps/server/src/application/ai-player/runtime/private-floor.ts)在白天自由讨论开始 25 秒后，等公聊开场和待发消息处理完，再检查已提交的当日 `strategy.whisperIntent`。双方都须存活，同一对玩家当天只主动开启一次。前两天没有可用意图时，可根据本席收到的首夜信息、选人记录或共情者的存活邻座安排核实。全桌每天至多补一次，每个发起席整局至多补一次。

[请求预算](../../../apps/server/src/application/ai-player/runtime/room-ai-budget.ts)默认每天允许 AI 主动开启 5 段私聊，两次开启至少间隔 15 秒。AI 之间每段最多发起和回复各一次。主动私聊真人另有三项限制，真人主动发来的消息仍可优先回复。

- 所有 AI 合计每天最多向同一真人主动发起 2 次。
- 上一次主动私聊真人送达后，全桌至少等 75 秒才能再主动私聊任何真人。
- 对方刚打字、发公聊或发私聊时，等待 8 秒，发布前再次核对。

7 人及以上的对局中，只有本席认知为邪恶、仍存活且在正式 `game.evilChat.members` 名单中有队友的 AI 才能主动发起群聊。首日讨论开始后 20～40 秒，优先让恶魔按自己正式收到的三个伪装角色协调分工。次日起，队友在黎明死亡或场上至多 5 人存活时，可商量票向或夜间目标。每天最多主动发起一句，确认送达后才允许另一名队友再确认一句。真人在群里发言时，停止当日自动协调，安排一席回复。

## 收到答案之后

[发言队列](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts)在发布前核对轮次、频道和当前阶段。[回合协调器](../../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)负责本席状态版本和回执。模型先提出草稿，再由[送达逻辑](../../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts)确认发言是否实际进入频道。阶段切换后作废的草稿不会成为已经说过的话。同一个席位分成两条气泡时，下一轮也不能抢先覆盖这次尚未提交的状态。

## 对局诊断

创建应用时可传入 `onDecisionTrace` 和 `onSpeechTrace`。每个逻辑请求使用同一个 `requestId`。预取完成只表示产生了草稿，写入回执不明时继续核对，直到席位结算才发出一次[审计事件](../../../apps/server/src/application/ai-player/runtime/turn-audit.ts)。

| 字段 | 统计口径 |
| --- | --- |
| `route` | `model` 为模型请求，`shortcut` 为确定性行动，`fallback` 为必要行动失败后的替代操作。后两者没有模型调用，统计模型沉默和跳过时排除。 |
| `modelOutcome` | 区分模型给出答案、主动沉默、主动跳过、超时、取消与错误。模型已返回后丢弃的草稿仍保留原结果。 |
| `acceptedOutcome` | 通过校验并收到操作回执记为 `accepted`，有效沉默与跳过记为 `skipped`，未接纳记为 `rejected`。 |
| `publishedOutcome` | 房间确认的操作记为 `published`，未发布的草稿记为 `dropped`，沉默和跳过记为 `not_applicable`。投票写入成功后仍可能改票，统计最终票型应读取结算事件。 |
| `cancelReason` | 区分阶段变化、到期、真人打断、投票游标已过、预取失效、预算拒绝和对局释放。 |
| `attempts`、`inputChars` | 同一请求实际发出的 HTTP 次数及单次最大输入字符数，格式重试单独计入次数。 |
| `modelFailure`、`capacityRejection` | 模型异常仅记录错误类型。容量拒绝单列拟发送字符数及上限，不混入已派发输入。 |
| `modelMs`、`latencyMs` | 分别记录模型生成和从调度到最终结算的毫秒数。预取等待开票会增加后者。 |

回放输入与输出可使用[玩家离线评测](../../../packages/llm/test/player-quality/README.md)。早期的[发言节奏实验](../../records/experiments/speech-pacing-261203.md)保留当时的参数，当前节奏见[默认配置](../../../apps/server/src/application/ai-player/config/timing.json)。
