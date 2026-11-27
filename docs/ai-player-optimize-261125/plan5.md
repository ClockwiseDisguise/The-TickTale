# AI 玩家五期执行计划（plan5：滑窗人次防霸麦 × 取消消息废稿 × 放宽配额 × 首日顺麦与亡者破题）

本计划对应 [五期调度改进方案（design5）](design5.md)。**Track A（死亡信息博弈与首日顺麦破冰提示词）已由 AI 直接落盘校验通过（`player-2026-11-27.3`）；Track B（代码端 4 个子任务）已按下列清单实施并通过专项审查。**

---

## 1. Track A（硬文本端 — 已由 AI 完成）

- [x] `packages/llm/content/player/common.md`：将第 2 本硬账升级为“生死脉络与刀向动机账”，强调深挖死因与反常存活，并提醒夜死不等于铁好人（排查自刀传位、陪死或死后能力）。
- [x] `packages/llm/content/player/alignments/good.md` & `evil.md`：补齐亡者主动发言策略（好人死后交底/半藏/假跳护队友，邪恶死后扮被灭口好人坐实假线索或搅局留悬念）。
- [x] `packages/llm/content/player/tasks/speech.md`：强化亡者主动发声与全桌围绕死亡推演；明确首日 `opening` 顺次破冰时简短交代初始台面姿态、次日起围绕昨夜死亡破题。
- [x] `packages/llm/content/player/manifest.json`：递增 `contentVersion` 至 `player-2026-11-27.3`。

---

## 2. Track B（代码端 — 交付给开发者的精确修改清单）

### Task B5-1：废除 `publicCooldownMs` 秒表冷却，改用“近 4 条公聊滑窗人次”防霸麦
- **涉及文件**：
  - `apps/server/src/application/ai-player/config/timing.json`、`runtime/player-timing.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts`、`runtime/speech-types.ts`、`runtime/speech-wake-router.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
  - `apps/server/test/ai-player/player-config.test.ts`、`room-ai-speech-queue.test.ts`、`room-ai-delivery.test.ts`
- **实施步骤**：
  1. 从 `timing.json` 与 `parsePlayerTiming` 中移除 `publicCooldownMs`；在 `room-ai-speech-queue.ts` 中移除公聊对个人 `cooldown` 的写入与 `canSend` 拦截（仅保留私聊 `directCooldownMs` 与公聊全场 `publicReadyAt`），同步清理不再需要的 `bypassCooldown` 字段。
  2. 在 `room-ai-delivery.ts` 中移除三期的单向封死 `lastAiWakePair / excludedSeat`，改为维护最近 `4` 条公聊发言账号滑窗 `recentPublicSpeakers: string[]`（真人公聊与 AI 公聊完成落地时均推入，最多保留 4 条，随白天切换清空）：
     - **真人唤醒（`!event.ai`）与庭审控辩**：不作滑窗过滤（仅避免无新事件连发）；
     - **AI 触发的硬锚点唤醒（`seat / role / relation`）**：在 `scheduleWakes` 中过滤掉连庄者（`recentPublicSpeakers.at(-1) === playerId`）以及滑窗内已满 `2` 次者（`count >= 2`），允许 `A → B → A` 零秒表干等打完一回合后自动换第 3 人；
     - **无锚点 `cold` 唤醒与 `chooseSpeaker` 轮转**：在排除连庄者的基础上，优先选择滑窗内 `count === 0` 的席位。

### Task B5-2：取消因新聊天到达作废在途草稿（修复毛病 B）
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts`
  - `apps/server/src/application/ai-player/runtime/speech-types.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
  - `apps/server/test/ai-player/room-ai-speech-queue.test.ts`、`room-ai-delivery.test.ts`
- **实施步骤**：
  1. 在 `room-ai-speech-queue.ts` 中移除 `job.revision` 字段及 `valid(job)` 第 96 行的 `job.revision !== job.request.revision()` 取消分支（仅保留 `job.controller.signal.aborted`、`now() >= job.request.deadlineAt` 与 `job.request.valid()` 阶段有效性校验），同步清理 `SpeechRequest` 中的 `revision`。
  2. 在 `room-ai-delivery.ts` 第 204–210 行首泡 `write` 守卫中，将 `eligibleGame(current) && current?.journalHead === expectedHead` 改为 `eligibleGame(current)`，确保双路并发唤醒及生成期间收到的私聊/插话不会误杀已生成的同阶段草稿。

### Task B5-3：放宽接力上限、休息窗、每日额度与提名期窗口（放宽限制 C）
- **涉及文件**：
  - `apps/server/src/application/ai-player/config/timing.json`、`runtime/player-timing.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
  - `apps/server/test/ai-player/player-config.test.ts`
- **实施步骤**：
  1. 在 `timing.json` 与 `parsePlayerTiming` 新增 `"openingGapMs": [1800, 3000]`（在 `room-ai-speech-queue.ts` 当 `job.request.task.trigger === 'opening'` 时使用 `timing.openingGapMs` 计算 `publicReadyAt`）；
  2. 更新 `timing.json` 其余参数：`publicGapMs: [2600, 4500]`、`ambientGapMs: [6500, 11000]`、`ambientTurnsPerDay: 18`、`directConversationsPerDay: 3`、`optionalRequestsPerDay: 50`、`optionalTokensPerDay: 280000`；
  3. 在 `room-ai-delivery.ts` 将 `++chainDepth >= 2` 放宽为 `++chainDepth >= 4`；并将公聊自发调度的可用窗口扩展至包含 `nominations` 阶段（无挂起提名/投票且当日未完成处决时）。

### Task B5-4：实现首日弹性顺麦破冰与次日新死者优先破题
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
  - `apps/server/test/ai-player/room-ai-delivery.test.ts`
- **实施步骤**：
  1. 在 `RoomSpeechSeat` 接口补充 `diedToday?(): boolean`（`RoomActionSeat` 已实现，直接透传）。
  2. **首日顺麦（`day === 1`）**：当 `ambientDay` 切入第 1 天时，从全桌座位随机选定起始座号，按顺时针生成 AI 席位的 `openingQueue: string[]`（真人座位自动跳过）。当 `openingQueue.length > 0` 且处于 `dayStage === 'chat'` 时：
     - 保持 `scheduleCourt` 与真人触发的 `scheduleWakes`（`!event.ai`）最优先（若某 AI 在响应真人公聊时已发出 `speech-ready`，将其从 `openingQueue` 移除）；
     - 顺麦作业使用 `trigger: 'opening'`、`counted: false`（不扣 `ambientTurnsPerDay`、不累加 `chainDepth`、不调用 `deferAmbient()`、不触发 AI 间 `router.observe`），并允许提前 1 个顺位预入队生成（`publicTurns.size < 2` 时即可调度下一顺位 AI，由 `RoomSpeechQueue` 的 `publicChannel` 锁与 `openingGapMs` 保证串行相隔 `1.8–3.0s` 发出）；
     - `openingQueue` 清空或离开 `chat` 阶段后，自动恢复常规唤醒与自由讨论。
  3. **次日起亡者优先破题（`day >= 2`）**：在 `chooseSpeaker` 中，若未发言池 `unspoken` 内存在 `entry.seat.diedToday?.() === true` 的新死亡席位，最优先从中选取，且新死者的当日首次自发发言使用 `trigger: 'opening'`。

---

## 3. 验收标准

1. `pnpm --filter @ticktale/server content:check`、`pnpm typecheck`、`pnpm test` 全部通过；
2. 焦点席位被他人反驳或追问时无需等待个人冷却秒表，正常换人间隔后即可接话闭环（`A → B → A`），满一回合后自动将麦转交其他席位，既无死等也无二人转；
3. 第 1 天开场顺时针轻快完成一轮 AI 初表态（约 25 秒内，不卡等真人），第 2 天起优先由昨夜新死亡玩家开口破题，双路并发回复与在途草稿不再因新消息误杀。

## 4. 实施状态（2026-11-27）

- [x] B5-1：移除公聊个人秒表，按近四次公聊人次限制 AI 连庄及霸麦。
- [x] B5-2：同阶段新消息不再废弃发言草稿，保留阶段、权限和内部状态提交守卫。
- [x] B5-3：更新间隔与配额，四组接力后留白，并开放空闲提名等待期公聊。
- [x] B5-4：首日随机起点顺时针破冰，提前准备一席并保序发布；次日起新死者优先破题。

实施细节以 [design5 的实施口径](design5.md#实施口径) 为准。基础调度与首日顺麦均完成独立规格、质量审查；真人插话跨截止时间、短暂快照中断、提名期声明审核等边界已补充回归。真实模型整圈耗时仍需实测，顺麦节奏不承诺固定完成秒数。

完整验证结果见 [五期调度验证记录](../records/validation/ai-players/plan5-20261127.md)。
