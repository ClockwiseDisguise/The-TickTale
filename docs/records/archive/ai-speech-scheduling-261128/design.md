# AI 发言调度与节奏优化设计方案（design）

## 1. 背景与现状根因

当前 AI 发言调度需要依次经过 `触发机会 → 选择席位 → 请求预算 → 同席任务协调 → 模型生成与校验 → 等待发送窗口 → 房间写入 → 回执确认`。在实际对局中，白天公聊经常出现**“聊着聊着突然断档”**、**“后半天彻底寂寞无声”**以及**节奏割裂**的问题，主要源于以下 6 处叠加约束：

1. **AI 正文点名被忽略**：`speech-wake-router.ts` 对 AI 发言仅读取结构化 `answer.mentions`，模型在正文里显式写出“3号 / 三号 / @3 / 昵称”却漏填 `mentions` 时，被点名 AI 不会被唤醒。
2. **每日可选预算过早见底**：`optionalRequestsPerDay = 50` 统计的是物理请求（含首日顺麦、AI 私聊、格式修复、网络重试、主动沉默）。8～10 名 AI 的对局往往未用完每日 18 组讨论额度就先撞上 50 次上限，随后当天剩余时间全部可选发言直接被预算层静默拒绝；`optionalTokensPerDay = 1,000,000` 又采用序列化请求体码点数粗估，进一步放大虚高消耗。
3. **真人打字暂停锁死频道**：`typingPauseMs = 5000` 导致真人在输入框敲字、犹豫或记笔记时，公聊（首日顺麦、自主发言、AI 接力）与对应私聊持续挂起，且连发防抖也会因打字被延至 4.5 秒，造成“真人一打字全场突然闭嘴”的割裂体验。
4. **长间隔与呼吸窗口叠加冷场**：每连续 4 组非顺麦公聊（甚至把真人回应和攻辩也计入 `chainDepth`）就会触发 6.5–11 秒的呼吸窗口；若随后自主轮转发生失败（再次调用 `deferAmbient()`）或主动沉默，叠加首泡延迟与生成耗时，极易出现 15～30 秒死寂。
5. **固定 18 组额度与单 AI 轮转死角**：`ambientTurnsPerDay = 18` 不随 AI 人数扩展，人多或长白天容易提前耗尽；场上仅剩 1 名可用 AI 且刚发过公聊时，`chooseSpeaker` 硬性排除自己导致永久无候选。
6. **节奏参数写死、开局不可配**：`timing.json` 与硬编码在 `speech-timing.ts` 中的 `speechDelaysMs` 无法在开局时按玩家偏好调节；此外 `room-ai-speech-queue.ts` 中若写入回执长期处于 `unknown`，会一直占用 `publishing` 频道锁，存在卡死全场公聊的风险。

---

## 2. 设计原则与安全边界

本次优化坚持**“放宽不合理硬约束、舒缓且连贯的节奏、按局动态缩放、保留必要安全护栏”**：

1. **保留防霸麦与防刷屏护栏**：
   - 保留 `recentPublicTurns`（近 4 次公聊）的防霸麦过滤；
   - 保留总并发上限、每日预算硬上限、单次调用超时与最多 2 次尝试上限、房间 60 秒 30 条/账号限流与 20,000 条存储上限；
   - 邪恶群聊仍仅由真人消息唤醒，不因 AI 群聊消息递归触发。
2. **避免硬抢话与强行兜底**：
   - AI 点名被防霸麦拦截或仅点到真人时，**放弃本次接力**，不强行切给无关 AI 尬聊，交给舒缓的自主间隔自然接盘。
3. **协议配置与运行时解耦**：
   - 开局节奏配置纳入房间 `Setup` 协议（沿用 `deliveryDelay` / `times` 的准备态模式），开局冻结并按本局实际 AI 数量 `N` 解析出独立的 `PlayerTiming` 实例，互不污染其他房间。

---

## 3. 核心改造设计

### 3.1 AI 发言唤醒：合并正文显式点名与 `mentions`

**目标文件**：`apps/server/src/application/ai-player/runtime/speech-wake-router.ts`

1. **座号锚点合并去重**：
   - 对 `input.ai === true` 的消息，同时执行 `anchors(input.text, roster)` 与 `input.mentions` 提取。
   - 合并规则：先保留 `input.mentions` 中合法且在场的座号，再按正文出现顺序追加 `anchors(input.text, roster).seats` 中尚未包含的座号，统一去重并排除 `input.senderSeat`。
   - 角色词识别（P1）与主推目标关系（P2）保持不变。
2. **保留防霸麦与自然放弃接力**：
   - 维持 `scheduleWakes` 中对 AI 唤醒的现有过滤：不能唤醒刚说完的人（`recentPublicTurns.at(-1)`）；非冷轮转（`reason !== 'cold'`）候选在近 4 次公聊中已出现 2 次则跳过。
   - 若本次带锚点的唤醒经筛选后无合法 AI 候选（例如只点了真人，或被点 AI 全部触发防霸麦），**直接放弃本次接力**，不降级冷轮转，等待下一次自主间隔（`ambientGapMs`）自然接盘。

---

### 3.2 移除真人打字暂停与节奏重塑

**目标文件**：
- `apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts`
- `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
- `apps/server/src/application/ai-player/runtime/speech-wake-router.ts`
- `apps/server/src/application/ai-player/runtime/speech-timing.ts`
- `apps/server/src/application/ai-player/config/timing.json`
- `apps/server/src/application/ai-player/runtime/player-timing.ts`

1. **彻底移除“真人打字后暂停”**：
   - 移除 `typingQuiet` 窗口对公聊、首日顺麦、自主轮转、AI 接力与私聊的阻塞；
   - `router.flush` 不再因为真人正在打字而推迟已到防抖时间的消息；
   - 真人连发合并防抖调整为默认 **`1200ms`**，连发封顶延迟 **`3000ms`**；
   - `humanPauseMs` 从 `2000ms` 调轻为 **`1200ms`**，仅用于避免真人刚发完消息 AI 瞬间撞车。
   - 注：`noteHumanTyping` 如仍有上游调用方，保留为空实现或仅记录调试态，避免破坏调用契约。
2. **修正呼吸窗口计数与时长**：
   - `chainDepth` 改为**仅统计纯 AI 自主发言与 AI 接力**（即 `group.counted === true` 且非首日顺麦、非真人唤醒回应、非提名攻辩）。
   - 呼吸时长独立配置为 `breatheGapMs` 与 `breatheChainLimit`，不再与 `ambientGapMs` 耦合写死。
3. **失败 / 沉默短退避与顺麦衔接**：
   - 自主公聊（`counted === true`）返回 `failed` 或 `silent` 时，改为短退避 **`2000–3500ms`**（不再推迟一整轮 `ambientGapMs`），以便尽快轮转到下一位 AI。
   - 首日顺麦队列清空切入自由讨论时，将 `nextAmbientAt` 设为短衔接窗口 **`2500–4000ms`**，避免顺麦结束瞬间出现长冷场。
4. **将 `speechDelaysMs` 纳入 `PlayerTiming` 配置体系**：
   - 不再硬编码在 `speech-timing.ts` 模块常量中，改为随节奏档位一起解析，便于不同档位统一协调体感。

#### 三档节奏预设参数（偏舒缓、兼顾流畅不断档）

| 参数 | 紧凑 (`brisk`) | 标准 (`balanced`，默认) | 舒缓 (`relaxed`) | 说明 |
|---|---:|---:|---:|---|
| 公聊组间隔 `publicGapMs` | `1.8 – 3.2s` | **`2.5 – 4.5s`** | `3.5 – 6.0s` | 上一组收尾到下一组发出 |
| 顺麦间隔 `openingGapMs` | `1.2 – 2.2s` | **`1.8 – 3.2s`** | `2.5 – 4.5s` | 首日顺麦 / 次日亡者 opening |
| 自主冷场间隔 `ambientGapMs` | `3.0 – 5.0s` | **`4.5 – 7.5s`** | `6.5 – 10.5s` | 无接力或接力放弃后的自然接盘 |
| 呼吸窗口 `breatheGapMs` | `4.0 – 6.5s`（每 8 组） | **`5.5 – 8.5s`（每 6 组）** | `7.5 – 11.5s`（每 5 组） | 仅计纯 AI 自主/接力 |
| 多泡间隔 `bubbleGapMs` | `0.9 – 1.5s` (+30ms/字, 上限 2.8s) | **`1.2 – 2.0s` (+40ms/字, 上限 3.8s)** | `1.5 – 2.5s` (+45ms/字, 上限 4.5s) | 同 AI 连续气泡之间 |
| 首泡延迟 `proactive` | `1.0 – 2.2s` | **`1.5 – 3.0s`** | `2.0 – 4.0s` | 与模型生成重叠 |
| 首泡延迟 `opening` | `1.0 – 2.0s` | **`1.4 – 2.8s`** | `1.8 – 3.6s` | 与模型生成重叠 |
| 首泡延迟 `reply / prosecute / defense` | `0.7 – 1.5s` | **`1.0 – 2.0s`** | `1.3 – 2.5s` | 私聊回复与提名攻辩 |
| 失败/沉默短退避 `retryAmbientGapMs` | `1.5 – 2.5s` | **`2.0 – 3.5s`** | `2.5 – 4.5s` | 避免连续冷场 |

---

### 3.3 按 AI 人数动态缩放额度与预算

以开局时房间内实际占座的 AI 数量 `N`（`bots.length`）为基准，在创建单局 `PlayerTiming` 时动态计算额度与预算，兼顾 4～5 人小局与 10～15 人大局：

| 控制项 | 旧默认值 | 动态计算公式 | 6 AI 示例 | 10 AI 示例 | 备注 |
|---|---|---|---:|---:|---|
| 每日自主讨论组数 `ambientTurnsPerDay` | `18` | `max(24, N * 5)` | `30` 组 | `50` 组 | 跨日重置；`brisk` 可乘 `1.2`，`relaxed` 可乘 `0.85`（向下取整且不低于 20） |
| 每日可选物理请求 `optionalRequestsPerDay` | `50` | `max(120, N * 25)` | `150` 次 | `250` 次 | 覆盖首日顺麦、私聊、格式修复、沉默 |
| 每日可选估算 Token `optionalTokensPerDay` | `1,000,000` | `max(3_000_000, N * 500_000)` | `300 万` | `500 万` | 匹配当前序列化码点粗估 |
| 可选并发 `optionalConcurrentRequests` | `2` | `min(4, max(2, ceil(N / 3)))` | `2` | `4` | 缓解顺麦预热与私聊互抢槽 |
| 总并发 `maxConcurrentRequests` | `6` | `min(12, max(6, N))` | `6` | `10` | 必要请求满载仍可排队 |
| 每日 AI 主动私聊对话 `directConversationsPerDay` | `3` | `min(8, max(3, floor(N / 2)))` | `3` | `5` | 随人数适度增长 |
| 每段 AI 私聊物理请求 `directRequestsPerConversation` | `2` | `3` | `3` | `3` | 避免发起方一次格式修复耗尽接收方回复额度 |

*注：若宿主通过 `options.timing` 显式覆盖了某个字段，以宿主显式覆盖值优先，保证单测和压测可控。*

---

### 3.4 自由轮转放宽与回执超时兜底

1. **单 AI 轮转兜底**：
   - `chooseSpeaker(candidates)` 在 `candidates.length === 1` 时，若唯一候选恰好是 `recentPublicTurns.at(-1)`，不再返回 `undefined` 导致永久哑火，允许其在正常 `ambientGapMs` 间隔后继续发言。
   - `candidates.length >= 2` 时保持既有公平顺序：排除刚说完的人 → 优先近 4 次未出现者 → 优先今日未发声者（次日起新死者优先）→ 按 `lastAttempt` 轮转、同顺位随机。
2. **写入回执 `unknown` 超时保护**：
   - 在 `room-ai-speech-queue.ts` 中为处于 `committing` 且长期无法确认回执（`unknown`）的作业记录首次不明时刻；
   - 超过兜底上限（例如 `30s` 且经多次 `reconcile` 仍无回执）时，强制结束本次尾泡/释放 `publishing` 频道锁并上报 `onFailure` 告警，防止单次异常永久锁死公聊频道。

---

### 3.5 `Setup` 协议扩展设计

沿用 `packages/protocol/src/dto/preparation.ts` 中 `deliveryDelay` 与 `times` 的协议模式：

1. **协议 Schema（`packages/protocol/src/dto/preparation.ts`）**：
   ```ts
   export const aiSpeechPresetSchema = z.enum(['brisk', 'balanced', 'relaxed']);

   export const aiSpeechGapRangeSchema = z.strictObject({
     minSeconds: z.number().min(0.5).max(30),
     maxSeconds: z.number().min(0.5).max(30),
   }).refine(value => value.minSeconds <= value.maxSeconds, 'minimum gap exceeds maximum');

   export const aiSpeechConfigSchema = z.strictObject({
     preset: aiSpeechPresetSchema,
     /** 可选自定义公聊组间隔（秒）；缺省采用 preset 对应默认值 */
     publicGap: aiSpeechGapRangeSchema.optional(),
     /** 可选自定义自主冷场间隔（秒）；缺省采用 preset 对应默认值 */
     ambientGap: aiSpeechGapRangeSchema.optional(),
   });
   ```
   - 在 `setupSchema` 中增加 `aiSpeech: aiSpeechConfigSchema`（新建房间默认 `{ preset: 'balanced' }`）。
2. **准备期命令（`packages/protocol/src/rest/rooms.ts`）**：
   - 在 `preparationRequestSchemas` 中新增 `'room.setAiSpeech'`：
     ```ts
     'room.setAiSpeech': z.strictObject({
       roomId: roomCodeSchema,
       ...aiSpeechConfigSchema.shape,
     }).refine(
       value => (!value.publicGap || value.publicGap.minSeconds <= value.publicGap.maxSeconds)
         && (!value.ambientGap || value.ambientGap.minSeconds <= value.ambientGap.maxSeconds),
       'minimum gap exceeds maximum',
     ),
     ```
3. **房间域与服务端传递链路**：
   - `packages/room`：房间准备态保存 `aiSpeech`（默认 `{ preset: 'balanced' }`），提供 `setAiSpeech` 方法（仅房主在 `lobby` 态可改），纳入 `getSetup()` / `getConfiguration()` / `snapshot.setup` 输出，并在旧房间持久化数据缺失该字段时自动回退 `{ preset: 'balanced' }`。
   - `apps/server`：
     - `create-application.ts` 路由 `room.setAiSpeech` 至 `manager.setAiSpeech`；
     - `room-ai-runtime.ts` 在 `start()` 时读取本局 `setup.aiSpeech` 与占座 AI 数量 `N`，经 `resolveRoomPlayerTiming(baseTiming, aiSpeech, N)` 生成本局专用 `PlayerTiming`，传入 `createRoomAiBudget` 与 `createRoomAiPlayers`。
   - **安全钳位**：`resolveRoomPlayerTiming` 将 `publicGap` / `ambientGap` 换算为毫秒并钳位在安全边界内（`publicGap`: `[500, 30000]ms`，`ambientGap`: `[1000, 60000]ms`），防止极端参数触发刷屏限流或长时间死寂。
