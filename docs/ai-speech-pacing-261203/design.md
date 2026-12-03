# AI 白天发言节奏、私聊限频与过期修复设计

- **日期**：2026-12-03
- **关联计划**：[plan.md](./plan.md)
- **目标**：解决 D2 / D3 白天公聊发言次数明显下降、开场冷场、私聊抢占公聊并发槽以及多唤醒排队连续 `expired` 的问题，使 D2 / D3 的公聊密度与体感流畅度接近 D1。

---

## 1. 现状根因（基于 `1203` 与 `1203-3` 实测日志 + 调度代码审计）

实测两局官方 DeepSeek 对局（缓存命中率已达 67.8%–74.1%）显示，D2 / D3 公聊明显变稀薄由 **4 个代码级机制叠加导致**：

1. **只有 D1 有双路预取，D2 / D3 退化为严格单路串行**：
   - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`（`updateOpening` 第 564 行）限定仅 `dayNumber === 1` 启用 `openingQueue`（支持 `publicTurns.size < 2` 双路预取，D1 前 22 秒即可流水线刷出 7 条公聊）。
   - D2 / D3 走 `if (publicTurns.size) return;`（第 625 行），严格 1 路串行；叠加单次耗时 15–45s 与冷却间隔，300 秒固定讨论期内物理上限被压到 9–15 条。
2. **AI 间私聊先于公聊占槽，且开场无节流直接饿死公聊**：
   - `schedulePublic` 第 624 行在公聊唤醒之前先调用 `scheduleWhisper`，且与公聊共用 `optionalConcurrentRequests`。
   - `timing.json` 中 `directConversationsPerDay = 3`、`directRequestsPerConversation = 3`（单日最多 9 次 AI 间私聊），且无开场延迟与会话间隔；在 `1203` D3 开局 97 秒内，AI 连续接力 7 次 `ai-private-chat`，直接占满并发槽导致公聊 97 秒 0 发言。
3. **多唤醒排队沿用旧 `event.at` 导致连续 `expired`（`1203-3` D2 浪费 38.5% 窗口）**：
   - `scheduleWakes`（第 546–548 行）向 `schedule` 传入 `observedAt: event.at`，导致 `deadlineAt = event.at + optionalTurnDeadlineMs (60s)`。
   - 一条公聊点名 2–3 位玩家时，第 1 位耗时 20–30s，第 2、3 位出队时距离 `event.at` 已过去 35–48s，**实际只剩 12–25s 推理时间**，频繁在跑了 13–20s 后被强行 `expired` 掐断（如 `1203-3` D2 `22:23:52–22:24:57` 连续 4 次公聊全部 `expired`，白耗 100 秒串行窗口）。

---

## 2. 核心设计方案

### 2.1 公聊优先与专属并发槽保护（防止私聊饿死公聊）

1. **调度顺序反转（`room-ai-delivery.ts` `schedulePublic`）**：
   - 将 `scheduleWakes(entries)` 及自由公聊调度移至 `scheduleWhisper(...)` **之前**，保证同一 tick 内公聊永远优先拿槽。
2. **公聊专属并发槽保留（`room-ai-budget.ts` + `room-ai-delivery.ts`）**：
   - 在 `createRoomAiBudget` 中区分公聊可选槽与 AI 间私聊可选槽（或为公聊预留至少 `1` 个保底并发槽）：
     - `ai-private-chat` 仅允许在 **剩余可选槽 ≥ 2**（即拿完之后仍为公聊保留至少 1 槽）且 **当前在途 AI 间私聊数 < `directMaxConcurrent`（默认 1）** 时准入；
     - 人类私聊（`human-private-chat`）不受此限制，保持及时响应。

### 2.2 降低 AI 间私聊频次并增加时间节流

1. **下调单日私聊预算（`apps/server/src/application/ai-player/config/timing.json`）**：
   - `directConversationsPerDay`：`3 → 1`（或最多 `2`，默认建议 `1`，每局每天最多 1 组 AI 间私聊，把 token 与注意力集中到公聊）；
   - `directRequestsPerConversation`：`3 → 2`（一问一答共 2 条，避免冗长私聊接力）；
   - 单日 AI 间私聊峰值从 **9 次** 降至 **2 次**（下降 78%）。
2. **新增私聊时间门槛（`room-ai-delivery.ts` `scheduleWhisper`）**：
   - **白天开场保护期**：新一天进入白天 `chat` 阶段的前 `directStartDelayMs`（默认 `45_000ms`）内不主动发起 AI 间私聊，优先让全桌公聊完成昨夜死讯盘点与首轮信息同步；
   - **私聊会话间隔**：相邻两次 AI 间私聊开场至少间隔 `directOpenGapMs`（默认 `60_000ms`）；
   - **公聊活跃优先**：当前存在待处理公聊唤醒（`batches.length > 0`）或公聊仍在开场队列时，不主动开启新 AI 私聊。

### 2.3 D2+ 天亮开场轻度双路预取（消除 D2/D3 开场冷场）

1. **扩展 `openingQueue` 至所有白天（`dayNumber >= 1`）**：
   - **D1**：保持现有全员开场轮（所有 AI 座位依次入队，双路预取 `publicTurns.size < 2`，按队头顺序发布）。
   - **D2+**：天亮进入 `dayStage === 'chat'` 时，构建一个**精简开场队列**（上限 `2–3` 席）：
     - 优先纳入「今日昨夜新死亡的 AI 座位」（交代遗言与昨夜信息）；
     - 再按顺位/信息角色优先补足至最多 `3` 位存活 AI 座位；
     - 复用现有 `scheduleOpening` 的**双路预取（最多 2 路并发生成、严格按 `openingQueue[0]` 顺序发布、人类发言可立即插队暂停）**机制。
   - **效果**：D2/D3 天亮后前 20–30 秒就能连贯产出 2–3 条高质量开场盘点，不再干等单路串行；精简开场队列结束后自然切入正常的唤醒/自由公聊循环。
2. **保持缓存友好**：
   - 双路预取期间 2 位 AI 并发请求共享完全相同的 `system + standardSetup + Layer 2 + publicLog` 前缀，不破坏刚达成的 74% 缓存命中率。

### 2.4 修复多唤醒排队的 `observedAt` 过期机制（消灭连续 `expired`）

1. **拆分“唤醒新鲜度检查”与“推理截止时间”**：
   - **入队/出队新鲜度检查**（`scheduleWakes`）：保留对 `event.at` 的时效校验——如果一条 AI 触发的唤醒已经积压超过 `wakeStaleMs`（建议 `40_000ms`，人类唤醒放宽至 `60_000ms`），说明场上话题已经翻篇，**直接丢弃该过期唤醒，不再启动模型请求**；
   - **推理截止时间**（`schedule`）：一旦唤醒通过新鲜度检查并获准启动，本次请求的推理超时从**实际调度时刻 `now()`** 起算：
     ```ts
     const deadlineAt = Math.min(now() + timing.optionalTurnDeadlineMs, game.phaseDeadline ?? votingEndsAt ?? Infinity);
     ```
     （仅在需要表达“距离触发太久不值得再说”时由上面的 `wakeStaleMs` 在调度前直接拦截，而不是放进去只给 13 秒残血时间然后跑一半掐死）。
2. **限制单条 AI 消息的最大唤醒人数**：
   - `planWakes` 中，一条 AI 公聊若一口气提到 4–5 个座位，第 3–5 个人排到队时早已过时；对 `event.ai === true` 的消息，单批唤醒上限收紧为 **最多 2 人**（人类消息保持不受限），从源头避免 `batches` 积压。

---

## 3. 预期效果

| 指标 | 改造前（`1203` / `1203-3`） | 改造后预期 |
| --- | --- | --- |
| D2 300s 讨论期成功公聊数 | 9–16 条（`1203-3` 有 38.5% 失败/过期） | **18–24 条**，且天亮前 30s 连续开场不冷场 |
| D3 公聊被私聊饿死时长 | 曾出现 97 秒 0 公聊 | **0 秒**（公聊专属保底槽 + 私聊延迟开场） |
| 单日 AI 间私聊次数 | 5–7 次（上限 9 次） | **≤ 2 次**（1 组一问一答） |
| 多唤醒连续 `expired` | D2 连续 4 次 13–34s `expired` | **基本清零**（过时唤醒直接丢弃，获准者拿满预算） |
| 整局缓存命中率 | 74.1% | 维持 **≥ 70%**（无回归） |

---

## 4. 兼容性与配置说明

- 所有新增时序参数（`directStartDelayMs`、`directOpenGapMs`、`directMaxConcurrent`、`wakeStaleMs`、`laterDayOpeningSeats`）在 `player-timing.ts` 中均作为带默认值的可选配置项，保证既有测试与自定义 `timing.json` 向后兼容。
- 人类玩家体验只增不减：人类 `@` / 发言唤醒优先级、人类私聊（`human-private-chat`）实时响应均不受 AI 私聊限频影响。
