# AI 玩家三期调优方案：公聊节奏降速、双泡上限与间隔修复、防互咬死循环（design3）

针对二期联调实测中暴露的现场问题与最新要求：
1. **公聊调度过快，消息如瀑布涌现**（人类来不及阅读与插话）；
2. **单次气泡上限偏高且间隔投递体验不佳**（单次气泡上限需从 `3` 收紧为 **不超过 `2`**；且现有代码写死 `[500, 900]ms` 过快并无视字数、第 2 泡回执未更新唤醒游标、第 1 泡即过早释放同席锁）；
3. **开场两人抓着同一问题无限互打循环**（代码侧 AI 互点穿透了同席冷却 + 提示词与人设侧缺乏“点到即止、转看全桌”的收手本能）。

本文档给出**代码端**与**硬文本端**的精确修复方案。

---

## 第一部分：代码端修复方案（交由开发者实施）

### 1.1 收紧单次气泡上限至 `2` 并修复多气泡投递缺陷（`card-assets.ts` / `chat.ts` / `room-ai-speech-queue.ts` / `room-ai-delivery.ts`）

1. **单次最大气泡上限从 `3` 下调为 `2`（不超过 2）**
   - `packages/content/src/card-assets.ts`：将 `PersonaCard['maxBubbles']` 类型与 `readPersona` 校验从 `1 | 2 | 3` 收紧为 **`1 | 2`**；
   - `packages/llm/src/player/chat.ts`：将 `export const maxSpeechBubbles = 3` 下调为 **`2`**（同步更新 `card-assets.test.ts`、`player-chat.test.ts`、`player-contract.test.ts` 中涉及 `maxBubbles: 3` 的断言）。
   - 收紧为最多 2 泡后，公聊单次信息密度直接下降约三分之一，彻底避免一人连刷三行霸屏。

2. **修复缺陷 A：泡间延迟写死 `[500, 900]ms` 且与字数无关（`room-ai-speech-queue.ts` 第 164 行）**
   - `const delay = sampleSpeechTime([500, 900], random)` 只有半秒多，在前端渲染下几乎像同时弹出，没有真人打第二句话的停顿感。
   - **修复**：在 `timing.json` 新增可配置参数 `"bubbleGapMs": [1300, 2200]` 与 `"bubbleCharMs": 45`（上限 `"bubbleMaxDelayMs": 4200`）。计算第 2 泡 `text = answer.say[job.bubble]` 的等待时间为：
     `delay = Math.min(timing.bubbleMaxDelayMs, sampleSpeechTime(timing.bubbleGapMs, random) + [...text].length * timing.bubbleCharMs)`
     短句（如 10 字）约停 `1.8–2.6s`，中句（如 25 字）约停 `2.4–3.3s`，呈现真实的逐句敲字呼吸感。

3. **修复缺陷 B：第 2 泡回执在 `observeChat` 中未归并，导致后续唤醒沿用首泡旧时间戳与旧 `seq`（`room-ai-delivery.ts` 第 239–242 行）**
   - 当前 `room-ai-speech-queue.ts` 为第 2 泡生成的 `operationId` 是 `${requestId}.2`，但 `room-ai-delivery.ts` 第 240 行查表用的是 `publicTurns.get(event.receipt.operationId)`（表键只有无后缀的 `requestId`）。
   - 结果第 2 泡的 `ChatEvent` 查不到 `group` 被静默丢弃，`group.observed` 永远停留在第 1 泡发出时的旧 `seq` 和旧 `at`。
   - **修复**：在 `observeChat` 中提取基础请求 ID：`const baseId = event.receipt.operationId.split('.')[0]!`，用 `baseId` 查找 `publicTurns.get(baseId) ?? lateGroups.get(baseId)`，使第 2 泡到达时把 `group.observed` 刷新为**最新一泡的 `seq` 与 `at`**（并拼接 `text`）。

4. **修复缺陷 C：第 1 泡落地即释放 `SeatTurn` 独占锁，导致第 2 泡尚未发完时同席可并发启动其他任务（`room-ai-speech-queue.ts` 第 172–175 行）**
   - 当前第 1 泡收到回执就立即调用 `job.request.turns.observe(receipt)` 释放了该席位的 `SeatTurn` 协调器，而第 2 泡还在 `tail` 定时器里等待数秒后才写入聊天日志。
   - **修复**：在 `room-ai-speech-queue.ts` 中，第 1 泡收到回执时先暂存 `job.first = receipt`（确保 `update` 必提交），**等最后一泡发送完毕（或因阶段结束终止尾泡）进入 `endBurst(job)` 时，再统一调用 `job.request.turns.observe(job.first)` 释放同席协调器并触发 `complete`（进而计算 `publicReadyAt` 与 `deferAmbient`）**。这能保证：
     1. 双泡投递期间，全房公聊不会插进别的 AI 抢话，同席也不会启动新生成；
     2. `publicGapMs` 和 `ambientGapMs` 严格从**最后一泡落地的那一刻**才开始倒计时。

---

### 1.2 斩断“双人乒乓互打死循环”（`speech-wake-router.ts` & `room-ai-delivery.ts`）

1. **禁止 AI 点 AI 穿透同席冷却（最关键一刀）**
   - **问题定位**：`speech-wake-router.ts` 第 91 行 `bypassCooldown = true` 默认对所有锚点生效。当 AI 座 A 用 `mentions: [B]` 唤醒 B，B 回敬 `mentions: [A]` 时，`bypassCooldown: true` 直接穿透了 A 的 `publicCooldownMs`，把刚说完话的 A 再次唤醒，形成 `A <-> B` 无限乒乓循环。
   - **修复**：将锚点唤醒的 `bypassCooldown` 改为 **`!input.ai`**：
     - **真人发公聊（`!input.ai`）** 或 **庭审控辩（`prosecute / defense`）**：`bypassCooldown = true`（真人点谁，谁立刻回，不受冷却限制）；
     - **AI 发公聊（`input.ai === true`）**：**一律 `bypassCooldown = false`**！如果 B 回怼并点了刚发过言的 A，由于 A 仍在 `16–26 秒` 的 `publicCooldownMs` 内，A 不会被立刻唤醒，麦克风自然流转给桌上还没表态的席位或进入桌面呼吸停顿。

2. **增加双人拉锯抑制 + 修正公聊唤醒 `trigger`**
   - 在同一白天阶段内记录最近一次 AI 唤醒边 `lastAiWakePair: [fromSeat, toSeat]`；若 `A` 刚唤醒了 `B`，紧接着 `B` 的发言只指向 `A`，直接抑制 `B -> A` 的反向唤醒；
   - 将 `room-ai-delivery.ts` 第 355 行公聊唤醒的 `trigger` 统一传为 `'proactive'`（仅 `channel: 'direct'` 私聊回复保留 `trigger: 'reply'`），让模型在公聊无需多言时自然返回 `{"silent":true}`。

---

### 1.3 公聊节奏与气泡上限参数一览表（`timing.json` / `speech-timing.ts` / `chat.ts`）

| 参数位置 | 参数名 | 当前值（过快/偏高） | 调整后建议值 | 体感效果说明 |
| --- | --- | :---: | :---: | --- |
| `chat.ts` / `card-assets.ts` | `maxSpeechBubbles` / `maxBubbles` | `3`（`1 \| 2 \| 3`） | **`2`（`1 \| 2`，严禁超过 2）** | 单次请求最多 2 条短气泡，彻底消除三连泡刷屏 |
| `timing.json` | `bubbleGapMs`（新增） | 硬编码 `[500, 900]` | **`[1300, 2200]`**（+`45ms/字`，封顶 `4200ms`） | 同席发第 2 泡时有 1.8–3.3 秒逐句敲字感，不再瞬间同屏蹦出 |
| `timing.json` | `publicGapMs` | `[1200, 2500]` | **`[3200, 5500]`** | 上一人最后一泡发完后，至少留 3.2–5.5 秒全场阅读间隔 |
| `timing.json` | `publicCooldownMs` | `[6000, 11000]` | **`[16000, 26000]`** | 同一 AI 说完一轮后至少歇 16–26 秒（真人点名除外） |
| `timing.json` | `ambientGapMs` | `[4000, 8000]` | **`[12000, 20000]`** | 一小轮交锋结束后留出 12–20 秒安静窗口供真人思考打字 |
| `timing.json` | `ambientTurnsPerDay` | `16` | **`8`** | 控制全天 AI 自发公聊总轮数，重质不重量 |
| `room-ai-delivery.ts` | `chainDepth` 上限 | `3` | **`2`** | AI 自发接力最多“1 人起头 + 1 人接招（共 2 人）”即进入呼吸窗 |
| `speech-timing.ts` | `speechDelaysMs` | `opening/proactive: [800, 2200]`<br>`reply: [500, 1500]` | `opening: [1500, 3200]`<br>`proactive: [1800, 3800]`<br>`prosecute/defense: [1000, 2200]`<br>`reply(私聊): [900, 2000]` | 消除毫秒级抢答压迫感（真人公聊点名可单独用 `[900, 1800]` 快档） |

---

## 第二部分：硬文本与人设端修复方案（已由 AI 直接落地）

### 2.1 植入“全局视野”与“一合即收、不打口水仗”心法（`common.md` / `output.md` / `speech.md`）

1. **前期广摸底，忌抓单点死磕（`common.md` & `speech.md`）**：
   - 尤其在白天前中期、全桌信息尚未铺开时，某个座位半藏身份或只言片语可疑非常正常——**点破一次、试出对方态度后记进 `memory` 即可，主动把视线投向桌上还没开口或尚未核实的其他座位**，先把全桌拼图凑齐，绝不抓着一个人的一句话来回死缠烂打。
2. **僵局果断收手，收紧 `mentions` 触发（`speech.md` & `output.md`）**：
   - 当已经和某个座位交锋过一个来回，若双方只是在重复立场、无新事实加入，要么干脆返回 `{"silent":true}` 听别人聊，要么把话头转向尚未表态的旁观座位；
   - **严格限制 `mentions` 使用场景**：只有向**尚未就此事表态的座位**询问新信息时才填 `mentions`；回敬刚交过手的人时不要惯性挂上对方 `mentions`。
3. **单次气泡上限全面对齐 `<= 2`（`speech.md` & `output.md`）**：
   - 明确 `maxBubbles` 至多为 `2`：当 `maxBubbles` 为 `2` 且有前后两层意思时，按换气点拆成 `2` 条各 **5–35 字**的短促气泡；若只有简短一句，发 `1` 泡即止。

### 2.2 7 张人设卡收紧至 `maxBubbles <= 2` 并补入“潇洒收手”姿态（`personas/*.json`）

- 全部 7 张人设卡 `maxBubbles` 严格收紧在 **`1 | 2`（绝不超过 2）**：
  - `1` 泡定音（2 张）：`cold-recorder`（冷面解剖官）、`lazy-slacker`（没睡醒的老油条）；
  - `2` 泡上限（5 张）：`old-letter`（拽文老书生）、`smiling-fox`（笑面茶艺师）、`pink-elf`（粉色妖精小姐）、`haughty-miss`（傲娇大小姐）、`timid-canary`（怯生生的小透明）。
- 清理诱导“句尾必反问逼上家接招”的表述，全部补入**符合各自性格脾气的“一合即收、转请沉默位发言”特质与 `1–2` 泡短句示范**。
