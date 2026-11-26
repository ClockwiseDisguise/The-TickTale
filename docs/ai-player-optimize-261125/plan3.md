# AI 玩家三期执行计划（plan3：双泡上限 × 多气泡投递修复 × 节奏降速 × 防互咬死磕）

本计划对应 [三期调优方案（design3）](design3.md)。**Track A（硬文本与 7 张人设卡收紧至 `maxBubbles <= 2`）与 Track B（代码端双泡上限校验、多气泡队列修复与调度降速）均已落地；代码执行与验证记录见第 4 节。**

---

## 1. Track A（硬文本端 — 已由 AI 完成）

- [x] `packages/llm/content/player/common.md`：补充“前期着眼全桌拼图、单一疑点试出态度即记账翻篇”的全局推演视野。
- [x] `packages/llm/content/player/output.md`：对齐单次气泡上限至多 `2` 泡（前后两层意思拆为 `2` 条 5–35 字短泡，简短一句发 `1` 泡）；收紧 `mentions` 使用边界。
- [x] `packages/llm/content/player/tasks/speech.md`：加入“一合即收、无新事实不来回顶牛（转问沉默席或直接 `silent`）”引导，对齐至多 `2` 泡的短句切分说明。
- [x] `packages/llm/content/player/manifest.json`：保持 `protocolVersion: "player-turn-v4"`，递增 `contentVersion` 至 `player-2026-11-26.1`。
- [x] `packages/content/personas/*.json`（全部 7 张）+ `packages/content/manifest.json`（递增至 `content-2026-11-26.2`）：将 `haughty-miss`、`pink-elf`、`timid-canary` 的 `maxBubbles` 从 `3` 下调至 **`2`**（现全员 `maxBubbles` 均为 `1` 或 `2`），全部 `rewrites[].say` 压缩为 `1–2` 条短泡，并补入各角色专属的“不恋战收手、转看全桌沉默位”特质与示范。

---

## 2. Track B（代码端 — 交付给开发者的精确修改清单）

### Task B3-1：收紧单次气泡上限至 `2` 并修复双泡投递队列
- **涉及文件**：
  - `packages/content/src/card-assets.ts`（及相关单测 `card-assets.test.ts`）
  - `packages/llm/src/player/chat.ts`（及相关单测 `player-chat.test.ts`、`player-contract.test.ts`）
  - `apps/server/src/application/ai-player/config/timing.json`、`runtime/player-timing.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
- **实施步骤**：
  1. **收紧气泡上限为 `2`**：将 `card-assets.ts` 中 `PersonaCard['maxBubbles']` 与 `readPersona` 校验从 `1 | 2 | 3` 改为 **`1 | 2`**；将 `packages/llm/src/player/chat.ts` 中 `maxSpeechBubbles` 从 `3` 改为 **`2`**，同步更新对应单测用例。
  2. **动态泡间打字延迟**：在 `timing.json` 与 `PlayerTiming` 新增 `"bubbleGapMs": [1300, 2200]`、`"bubbleCharMs": 45`、`"bubbleMaxDelayMs": 4200`；将 `room-ai-speech-queue.ts` 第 164 行硬编码的 `[500, 900]` 替换为按第 2 泡字数计算的延迟 `Math.min(timing.bubbleMaxDelayMs, sampleSpeechTime(timing.bubbleGapMs, random) + [...nextText].length * timing.bubbleCharMs)`。
  3. **延后同席锁释放至尾泡结束**：修改 `room-ai-speech-queue.ts` 的 `observe` 与 `endBurst`——第 1 泡收到回执时先记录 `job.first = receipt`；等到全部气泡发完（或因阶段离开合法窗口结束尾泡）进入 `endBurst(job)` 时，再统一释放同席协调器并调用 `complete(job, 'accepted', job.first)`，使 `publicReadyAt`、`cooldown` 和 `deferAmbient()` 均从**最后一泡落地时刻**起算。
  4. **归并尾泡 `observeChat` 回执**：修改 `room-ai-delivery.ts` 第 240 行 `observeChat`，通过 `const baseId = event.receipt.operationId.split('.')[0]!` 匹配 `publicTurns.get(baseId) ?? lateGroups.get(baseId)`，使第 2 泡到达时刷新 `group.observed` 为最新一泡的 `seq` 与 `at`。

### Task B3-2：堵死 AI 互点冷却穿透与双人乒乓死循环
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/speech-wake-router.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
- **实施步骤**：
  1. 在 `speech-wake-router.ts` 第 91 行：将 `bypassCooldown` 默认值改为 **`!input.ai`**（仅真人发话触发的唤醒豁免同席冷却；AI 发话触发的唤醒严格遵守 `publicCooldownMs`）。
  2. 在 `room-ai-delivery.ts`：记录当前阶段最近一次 AI 唤醒对 `[fromSeat, toSeat]`，若 `B` 刚被 `A` 唤醒后立刻反向指向 `A`，抑制 `B -> A` 的直接回弹唤醒；同时将第 355 行公聊唤醒的 `task.trigger` 从 `'reply'` 改为 `'proactive'`（仅 `direct` 私聊回复使用 `'reply'`）。

### Task B3-3：回调公聊全局节奏参数
- **涉及文件**：
  - `apps/server/src/application/ai-player/config/timing.json`
  - `apps/server/src/application/ai-player/runtime/speech-timing.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
- **实施步骤**：
  1. 更新 `timing.json`：`publicGapMs: [3200, 5500]`、`publicCooldownMs: [16000, 26000]`、`ambientGapMs: [12000, 20000]`、`ambientTurnsPerDay: 8`；
  2. 更新 `speech-timing.ts`：`opening: [1500, 3200]`、`proactive: [1800, 3800]`、`prosecute: [1000, 2200]`、`defense: [1000, 2200]`、`reply: [900, 2000]`；
  3. 更新 `room-ai-delivery.ts` 第 99 行：将连续 AI 接力阈值 `++chainDepth >= 3` 收紧为 **`++chainDepth >= 2`**。

---

## 3. 回归与体感验收标准

1. `pnpm content:check`、`pnpm typecheck`、`pnpm test` 全部通过；
2. 单次发言气泡数严格不超过 `2` 泡，双泡角色的第 1、2 泡之间有自然的 `1.8s–3.3s` 逐句打字停顿，说完后全场有 `3.2–5.5s` 以上的阅读缓冲；
3. 开场任意两席最多一问一答一个来回即自然散开到其他未发言席位，并在两席交锋后进入 `12–20s` 的安静留白期，不再出现消息瀑布与两人死磕循环。

---

## 4. 代码执行与验证记录（2026-11-26）

- [x] **B3-1**：人设、解析器与契约统一为最多 2 泡；尾泡按字数等待；整组结束后统一提交状态、释放同席锁并起算冷却。尾泡订阅按最终序号归并，快照暂缺时保留原始观察时间与授权收件人，恢复后只路由一次。
- [x] **B3-2**：AI 点名遵守同席冷却，真人点名与庭审保留豁免；公聊唤醒使用 `proactive`，私聊回复保留 `reply`。反向唤醒抑制按对应完成组与消息序号处理，迟到消息不会清除较新的配对或呼吸窗口。
- [x] **B3-3**：全部节奏参数按本计划调整，连续 2 组 AI 发言后进入呼吸窗口。

验证使用仅包含本次三期改动的独立快照，避免并行角色开发影响结果：`pnpm content:check`、`pnpm typecheck` 通过；全部包的完整测试脚本共 **3340 项通过、1 项可选 Redis 集成测试跳过**。包测试按依赖顺序串行执行；Web 曾遇到既有对象 URL 延迟回调与测试清理时序异常，使用 `--fileParallelism=false` 完整复跑 801 项通过，未修改 Web 代码。各任务与整体审查均已通过。

未进行真人或真实模型对局联调，第 3 节的体感条目留待现场验收。公开能力原文继续保留 `夜晚*`，仍由填入提示词前的投影层展开。
