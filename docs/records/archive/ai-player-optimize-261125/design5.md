# AI 玩家五期调度改进方案：按发言人次防霸麦、取消消息废稿、放宽配额与首日顺麦破冰（design5）

针对四期后对发言调度机制的全面梳理与最新敲定的圆桌节奏设计，五期聚焦解决以下四项核心目标：
1. **重构毛病 A（废除单人秒表冷却 `publicCooldownMs`，改用“近 4 条公聊滑窗人次”防霸麦）**：彻底根治“冷却占麦死等 20 秒”与“焦点位被追问时因秒表未到而装聋作哑”，同时允许 `A → B → A` 完整打完一个对质回合后自然换人；
2. **修复毛病 B（取消消息变动废稿）**：移除因新聊天/私聊到达导致在途生成草稿被误杀取消的逻辑；
3. **放宽限制 C（松绑接力轮数、休息窗、每日配额与提名期发言）**：让多 AI 讨论连贯自然、不早早断粮；
4. **升级开局机制（首日弹性顺麦破冰 + 次日起新死者优先破题）**：贴合真实钟楼桌面秩序，与已落地的“死亡信息博弈”提示词（`player-2026-11-27.3`）形成闭环。

---

## 一、重构毛病 A：废除单人秒表冷却，改用“按发言人次滑窗防霸麦”（`timing.json` / `room-ai-speech-queue.ts` / `room-ai-delivery.ts`）

### 1.1 为什么要废除固定秒数的 `publicCooldownMs`？
1. **制造全房死等死锁**：此前被 AI 唤醒的目标若仍在 `16–26s` 的 `publicCooldownMs` 内，入队后会独占 `publicTurns` 并在 `canSend` 中干等个人秒表走完，导致全桌陪等十余秒。
2. **误伤正常的焦点对质**：在已有全场换人间隔 `publicGapMs（2.6–4.5s）` 的前提下，只要中间隔了他人发言，时间自然已推进 `5–8 秒`。若给刚报完信息的焦点位挂长秒表冷却，别人紧接着反驳或追问他时，他要么卡住全桌，要么被跳过装聋作哑。
3. **“防二人转霸麦”本质是发言顺位与频次问题，而非秒数问题**。

### 1.2 替代方案：两条极简“发言人次规则”
1. **移除公聊单人时间冷却**：
   - 从 `timing.json` 与 `player-timing.ts` 中移除 `publicCooldownMs`（仅保留私聊同频道 `directCooldownMs: [2000, 6000]` 与全场公聊阅读间隔 `publicGapMs: [2600, 4500]`）；
   - `room-ai-speech-queue.ts` 的公聊 `canSend` 不再检查个人 `cooldown`，只要满足 `notBefore`、`!paused` 且 `at >= publicReadyAt` 即可发泡，从根源上消除“占住 `publicTurns` 干等个人冷却”的死锁。
2. **在 `room-ai-delivery.ts` 维护最近 `4` 条公聊发言者滑窗 `recentPublicSpeakers: string[]`**（每当公聊有真人或 AI 消息完成落地时推入发送者 `accountId`，只保留最近 `4` 条，随白天切换清空），按以下规则选人与过滤唤醒：
   - **真人触发唤醒（`!event.ai`）与庭审控辩（`prosecute / defense`）**：**不受滑窗限制**（真人点谁，谁随时回；仅禁止在无新消息时自己连发）。
   - **规则 ① 禁止连庄**：AI 触发的唤醒与 `ambient` 轮转中，过滤掉 `recentPublicSpeakers.at(-1) === candidateId` 的席位（刚说完上一条公聊的人不能自己接自己）。
   - **规则 ② 近 4 条滑窗频次上限（最多 `2` 次）**：
     - 统计候选人在 `recentPublicSpeakers`（最近 4 条公聊）中的出现次数 `count`；
     - **AI 硬锚点唤醒（`seat / role / relation`）**：要求 **`count < 2`**（同时移除三期的 `lastAiWakePair / excludedSeat` 单向封死！这样 `2号报线索 → 3号质疑2号 → 2号立刻回敬解释 [2, 3, 2]` 可以顺畅打完一整个来回；说完第 2 次后 `2号` 在滑窗内已满 `2` 次，下一棒自动交给旁观的 `4号 / 5号`，绝不会演变成无限二人转）；
     - **无锚点冷唤醒（`cold`）与 `ambient` 兜底轮转**：优先挑 `count === 0`（最近 4 条未发过言）的席位，把话筒自然散开到全桌。

---

## 二、修复毛病 B：取消因新聊天消息到达触发的在途草稿作废（`room-ai-speech-queue.ts` & `room-ai-delivery.ts`）

### 2.1 问题复盘
`room-ai-speech-queue.ts` 第 251 行在启动模型生成时记录了 `job.revision = request.revision()`（统计了所有公聊、私聊与日志条数），并在第 96 行一旦检测到 `revision` 变化就将作业 `cancelled` 丢弃。这导致真人无锚点发言触发 `hot + cold` 双路并发唤醒时，慢半秒完成的一路 100% 被先发出的那一路误杀；生成公聊期间收到私聊也会误杀草稿。

### 2.2 修复方案
1. **移除 `room-ai-speech-queue.ts` 中的 `revision` 比对取消逻辑**：
   - 删除 `Job` 上的 `revision` 快照校验（第 14、96、251 行）以及 `SpeechRequest` 上的 `revision` 字段；
   - 保留 `job.request.valid()`（校验房间运行状态、`phaseKey(game)` 阶段/提名/投票状态未切换、以及超时 `deadlineAt`），确保一旦阶段切换、进入新提名或开始投票，旧阶段的草稿依然会被安全拦截，但**同阶段内的新公聊或私聊消息不再作废在途草稿**。
2. **精简 `room-ai-delivery.ts` 第 204、210 行的首泡写入守卫**：
   - 将首泡 `send` 守卫中的 `eligibleGame(current) && current?.journalHead === expectedHead` 简化为 `eligibleGame(current)`。

---

## 三、放宽限制 C：松绑接力上限、休息窗、每日额度与提名阶段发言（`timing.json` & `room-ai-delivery.ts`）

### 3.1 参数调整对照表（`timing.json`）

| 参数名 | 原数值 | 调整后数值 | 调整目的与体感变化 |
| --- | :---: | :---: | --- |
| `publicCooldownMs` | `[16000, 26000]` | **删除（改用近 4 条滑窗 `<= 2` 次）** | 消除秒表封口与占麦死等，焦点对质即时接招、满一回合自然换人 |
| `openingGapMs`（新增） | 无（共用 `publicGapMs`） | **`[1800, 3000]`** | 首日顺麦与开场破冰专用轻快换人间隔，顺一圈不拖沓 |
| `publicGapMs` | `[3200, 5500]` | **`[2600, 4500]`** | 日常自由讨论换人阅读间隔，紧凑自然且留足阅读时间 |
| `ambientGapMs` | `[12000, 20000]` | **`[6500, 11000]`** | 将段落呼吸留白缩短至 6.5–11 秒，消除动辄 20 多秒的冷场断档 |
| `ambientTurnsPerDay` | `8` | **`18`** | 大幅放宽全天自由公聊与 AI 接话池（首日顺麦不扣此额度） |
| `directConversationsPerDay` | `1` | **`3`** | 每天允许 AI 主动发起 3 组私聊，激活好人对暗号与邪恶私下通气 |
| `optionalRequestsPerDay` | `30` | **`50`** | 匹配首日顺麦 + 日常放宽后的每日可选请求预算 |
| `optionalTokensPerDay` | `180000` | **`280000`** | 同步抬升每日可选 Token 预算上限，避免中后期因预算触顶静默 |

### 3.2 调度逻辑放宽（`room-ai-delivery.ts`）
1. **连续 AI 接力上限 `chainDepth` 从 `2` 放宽至 `4`**（第 133 行 `++chainDepth >= 4`）：允许最多 4 人次围绕同一话题有来有回交锋后再进入 `6.5–11 秒` 的呼吸留白窗。
2. **开放 `nominations`（提名等待期）的公聊讨论**：
   - 将公聊自发调度的可用窗口扩展为 `dayStage === 'chat'` **或** `dayStage === 'nominations' && !game.executionResolved && !game.executedToday`（无挂起提名/投票/技能结算时），使进入提名期尚未有人点提名时 AI 仍可围绕今日出人方向总结催票（主动发起私聊仍保持仅 `chat` 阶段）。

---

## 四、升级开局机制：首日弹性顺麦破冰 + 次日亡者优先破题（`room-ai-delivery.ts`）

### 4.1 第 1 天（`day === 1`）：轻快弹性顺麦一轮再自由推进
1. **建立顺时针破冰队列 `openingQueue`**：
   - 当 `ambientDay` 首次进入 `day === 1`（且处于 `dayStage === 'chat'`）时，按座位号升序整理本局全体入座列表，随机抽选一个起始座号生成顺时针序列，筛出其中的 AI 玩家 `accountId` 存入 `openingQueue: string[]`（**真人座位天然跳过，绝不阻塞等待真人按顺序说话**）。
2. **顺麦期间的弹性避让与防打岔规则**：
   - **真人优先权完全保留**：真人随时可自由发话；若真人发话触发了 `scheduleWakes`（`!event.ai`），被唤醒的 AI 优先响应真人（响应发出后若该 AI 仍在 `openingQueue` 中，将其移除避免重复破冰），随后继续顺完剩余 `openingQueue`。
   - **暂不触发 AI 横向插嘴与休息窗**：当 `openingQueue.length > 0` 时，AI 发出的 `opening` 破冰发言**不进入 `router.observe` 触发 AI 接话、不累加 `ambientSpoken` 与 `chainDepth`、也不调用 `deferAmbient()`**；队列发泡间隔使用轻快档 `openingGapMs: [1800, 3000]`。
3. **下一顺位单步预生成（1-Seat Lookahead Prefetch）**：
   - 顺麦阶段当 `publicTurns.size < 2` 时即可提前将下一顺位 AI 送入队列后台调用 LLM 预生成（复用 `optionalConcurrentRequests: 2` 与公聊频道单发锁 `publishing`），前一位发完过 `1.8–3.0s` 下一位即可无缝发出，7 名 AI 约 **20–28 秒**流畅顺完一圈。
4. **顺完无缝切换自由交锋**：
   - `openingQueue` 清空（或离开 `chat` 阶段）后，自动解锁常规唤醒路由与自由讨论，全桌底图已铺开，直接进入高质量盘账。

### 4.2 第 2 天起（`day >= 2`）：昨夜新死亡玩家优先破题
1. 在 `RoomSpeechSeat` 接口透传 `RoomActionSeat` 已有的 `diedToday(): boolean` 方法。
2. 当 `day >= 2` 时，在 `chooseSpeaker(candidates)` 中：若未发言池 `unspoken` 内存在 `entry.seat.diedToday() === true` 的昨夜新死亡席位，**最优先从中挑选**，且其当日首轮发言使用 `trigger: 'opening'`，让刚倒牌的好人或自刀/陪死的邪恶玩家第一时间主动发声，带动全桌围绕昨夜死因展开推理。

## 实施口径

- 近四次滑窗按公聊发言人次统计：真人每条消息算一次；AI 同一组的多泡发言在组完成后算一次，以最后落地消息的序号排序并去重。双泡不会缩短焦点位的一轮回应空间。
- 取消的是聊天消息变动引起的废稿；同席状态提交的内部版本检查、阶段与权限守卫继续保留。
- 首日顺麦豁免只属于首日轮次，次日起亡者使用 `opening` 时仍正常计算讨论额度与接力。预生成必须保留顺时针发布顺序；真人插话优先处理，已接受发言的回执和状态提交继续收尾。
- 约 20–28 秒为模型能及时返回时的节奏目标，真实耗时还取决于生成延迟、气泡数、真人插话和重试。
- 在席 AI 的快照短暂不可读时保留其原顺位，最多等待一个 `optionalTurnDeadlineMs`（当前 28 秒）；确认离席或等待期耗尽后推进。合法等候顺位或频道阅读间隔使未发顺麦草稿过期时，为该席创建新尝试；本席自身模型超时、失败或静默则推进。队列用已备稿阶段和过期事件的 `waitingForChannel` 区分这两种情况，保留原请求期限与实际预算。已开始写入的作业继续确认权威回执。
