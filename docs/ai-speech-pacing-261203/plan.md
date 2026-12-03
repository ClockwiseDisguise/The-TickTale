# AI 白天发言节奏、私聊限频与过期修复执行计划

- **对应设计**：[design.md](./design.md)
- **日期**：2026-12-03

---

## 阶段一：时序配置与私聊并发/频次控制

### 1.1 调整默认配置并支持可选节流参数
- **文件**：
  - `apps/server/src/application/ai-player/config/timing.json`
  - `apps/server/src/application/ai-player/runtime/player-timing.ts`
- **改动**：
  - `timing.json`：
    - `directConversationsPerDay`: `3 → 1`
    - `directRequestsPerConversation`: `3 → 2`
    - 可选显式配置 `directStartDelayMs: 45000`、`directOpenGapMs: 60000`、`directMaxConcurrent: 1`、`wakeStaleMs: 40000`、`laterDayOpeningSeats: 3`。
  - `player-timing.ts`：
    - 在 `parsePlayerTiming` 中将上述新字段作为带默认值的可选字段解析并校验（保持向后兼容，不破坏现有单测夹具）。

### 1.2 为公聊保留专属并发槽（防止私聊饿死公聊）
- **文件**：`apps/server/src/application/ai-player/runtime/room-ai-budget.ts`
- **改动**：
  - 跟踪当前在途的 AI 间私聊数 `whisperInFlight`；
  - 对 `task === 'ai-private-chat'` 准入增加两项保护：
    1. `whisperInFlight < timing.directMaxConcurrent`（默认最多 1 路 AI 间私聊同时在途）；
    2. 仅当可选并发剩余槽位 `> 1`（或 `optionalConcurrentRequests === 1` 时无其他公聊在途），为公聊保留至少 1 个并发槽。
  - 新增辅助查询（如 `canAdmitWhisper()`），供 `scheduleWhisper` 在开场前前置判断，避免无意义占用配额。

---

## 阶段二：调度优先级、私聊节流与 D2+ 轻量开场预取

### 2.1 公聊优先调度 + 私聊开场延迟/间隔保护
- **文件**：`apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
- **改动**：
  - 在 `schedulePublic` 中：
    - 将 `scheduleWakes(entries)` 提到 `scheduleWhisper(...)` 之前；
    - 记录当天进入 `dayStage === 'chat'` 的时间 `dayChatStartedAt` 与上次开私聊时间 `lastWhisperOpenedAt`；
    - `scheduleWhisper` 增加守卫：距 `dayChatStartedAt < timing.directStartDelayMs`、距 `lastWhisperOpenedAt < timing.directOpenGapMs`、或当前 `batches.length > 0` / `!budget.canAdmitWhisper()` 时跳过。

### 2.2 D2+ 天亮精简开场双路预取
- **文件**：`apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
- **改动**：
  - `updateOpening` 放宽条件：不再局限于 `dayNumber === 1`，改为 `first.game.phase === 'day' && first.game.dayStage === 'chat'`（按 `openingDay` 追踪，每天初始化一次）；
  - D1 保持全员 AI 入队；
  - D2+ 构建精简 `openingQueue`（最多 `timing.laterDayOpeningSeats` = 3 席）：优先放入 `seat.diedToday?.()` 的今日死者，再顺位补齐未发言的存活 AI；
  - 复用既有 `scheduleOpening` 的双路预取 + 队头顺序发布 + 人类插队暂停逻辑。

---

## 阶段三：修复多唤醒 `observedAt` 过期 Bug

### 3.1 分离唤醒新鲜度检查与模型推理截止时间
- **文件**：`apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
- **改动**：
  - 在 `scheduleWakes` 中：
    - 对 `event.ai === true` 的唤醒，检查 `now() >= event.at + timing.wakeStaleMs`（人类唤醒仍用 `optionalTurnDeadlineMs`），超期直接丢弃，不再派发给模型；
    - 对 `event.ai === true` 的单条消息唤醒列表，截断至最多 2 位候选人（避免一条长发言塞满队列引发级联过期）。
  - 在 `schedule` 中：
    - 推理截止时间改为从实际启动时刻起算：`const deadlineAt = Math.min(now() + timing.optionalTurnDeadlineMs, game.phaseDeadline ?? votingEndsAt ?? Infinity);`，消除第 2、3 位唤醒只剩 13s 残血时间被掐死的现象。

---

## 阶段四：单元测试与全量验证

### 4.1 补充/更新单元测试
- **文件**：
  - `apps/server/test/` 下 AI 玩家调度与预算相关测试（`room-ai-delivery` / `room-ai-budget` / `player-timing`）
- **新增测试用例**：
  1. **公聊并发槽保护**：`optionalConcurrentRequests = 2` 且 1 路私聊在途时，公聊可正常拿槽；公聊占满剩余槽或 `batches` 非空时，`scheduleWhisper` 不会抢占最后一槽。
  2. **私聊限频与开场保护期**：白天前 45s 不发起 AI 间私聊；单日 AI 间私聊不超过 `directConversationsPerDay * directRequestsPerConversation`（默认 1×2 = 2 次）。
  3. **D2+ 轻量开场预取**：D2 进入白天后自动构建 ≤3 席 `openingQueue`（今日死者优先）并支持双路预取按序发布。
  4. **多唤醒不因旧 `event.at` 残血过期**：同一条公聊唤醒 2 位 AI，第 1 位耗时 25s 后，第 2 位仍获得完整 `optionalTurnDeadlineMs` 推理窗口；超过 `wakeStaleMs` 的陈旧唤醒直接丢弃、不发 HTTP 请求。

### 4.2 回归与实机验收
- **静态与单测**：
  - `pnpm typecheck`
  - `pnpm --filter @ticktale/server test`
- **实机对比验收（对比 `1203` / `1203-3`）**：
  - D2 / D3 300 秒讨论期内成功公聊稳定提升至 **18–24 条**，开场前 30 秒无冷场；
  - 单日 `ai-private-chat` 降至 **≤ 2 次**，不再出现公聊长时间被私聊饿死；
  - D2 多唤醒连续 13–34s `expired` 消失；
  - 整局缓存命中率保持 **≥ 70%**。
