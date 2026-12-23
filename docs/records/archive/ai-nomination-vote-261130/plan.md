# AI 提名与投票请求优化执行计划（plan）

本计划对应设计文档 [AI 提名与投票请求优化设计方案（design.md）](design.md)。

整体按 **LLM 决策轻量化 → 提名串行调度与去重 → 投票规则短路与 review 收紧 → 配置参数化 → 测试与验收** 分为 5 个阶段（另附二期可选扩展），确保每一步可独立提交、独立验证，且零协议破坏、保持严格认知隔离与 Prompt Cache 命中率。

---

## Phase 1：决策任务（`nomination` / `vote`）轻量化

> **目标**：把单次提名/投票的输出 Token 与耗时压低 70%–85%，并根治重写 `memory.notebook` 导致的 JSON 语法错误和 `repair` 重试。

### Task P1-1：决策任务关闭 `thinking` 与独立 `maxTokens`
- **涉及文件**：
  - `packages/llm/src/player/provider.ts`
- **实施要点**：
  1. 新增轻量决策判断函数 `isLightweightDecisionTask(task: PlayerTask)`，覆盖 `task.kind === 'vote' || task.kind === 'nominate'`；
  2. 新增常量 `DEFAULT_PLAYER_DECISION_MAX_TOKENS = 512`（可根据实测微调，确保大于紧凑 JSON 输出但远低于 4096/8192）；
  3. 在 `invoke()` 计算 `attemptThinking` 时：若为轻量决策任务且凭据支持控制思考开关（`credential.capabilities?.thinking`），强制置为 `'disabled'`（仅在显式 `options.thinking` 未强制覆盖或按任务策略关闭时生效）；
  4. 计算 `maxTokens` 时：轻量决策任务优先使用 `Math.min(explicitMaxTokens ?? credential.maxTokens ?? DEFAULT_PLAYER_DECISION_MAX_TOKENS, DEFAULT_PLAYER_DECISION_MAX_TOKENS)`（或独立上限）；
  5. 确认 `deadline` 与 `attemptTimeoutMs` 随 `attemptThinking === 'disabled'` 自动走非思考超时（`30_000ms`），避免沿用思考档拉长卡顿。

### Task P1-2：精简决策任务契约与 `user` 消息载荷（保持 `system` 前缀不变）
- **涉及文件**：
  - `packages/llm/src/player/contract.ts`
  - `packages/llm/src/player/prompts.ts`
  - `packages/llm/src/player/content.ts`（及其加载的 `nominate` / `vote` 任务提示文本）
- **实施要点**：
  1. **保护 Prompt Cache**：不修改 `buildFixedPrompt` 生成的 `system` 消息结构，确保与公聊/私聊共享同一份系统前缀缓存；
  2. **禁止决策任务覆写 `memory.notebook`**：
     - 在 `contract.ts` 的 `patchSchema(state, roleIds, { allowMemory })` 中，当 `task.kind === 'vote' || task.kind === 'nominate'` 时移除 `memory` 字段（仅保留 `strategy`、`persona`，且 `update` 允许返回 `{}`）；
     - 同步检查 `parseTurnOutput` / `parseStatePatch`：确保当 `update` 为 `{}` 时正常通过且不会清空已有 `memory.notebook`；若模型在 `vote`/`nominate` 仍违规输出 `update.memory`，由契约校验明确拒绝或提示“决策任务无需更新 memory”；
  3. **裁剪 `user` 中的纯话术人设字段**：
     - 在 `prompts.ts` 的 `buildPlayerMessages` 中，当 `task.kind === 'vote' || task.kind === 'nominate'` 时，`persona` 仅保留决策可能用到的精简摘要（如 `summary`、`traits`、`stress`），省略 `maxBubbles`、`style`、`rewrites`、`avoid` 等纯发言润色字段；
  4. **更新任务提示词**：
     - 在 `nominate` 与 `vote` 的任务指令中明确补充：“仅做行动决策，直接返回极简 JSON，`update` 可为空对象 `{}`，不要重写或复述 `notebook`。”

---

## Phase 2：提名（`nomination`）串行调度、限额与去重

> **目标**：消除“一进提名全员并发抢跑作废”与“每多一次提名全员重问”，将每天提名物理请求从 10–20+ 次压至 2–4 次。

### Task P2-1：修复提名任务键膨胀与同日 `skip` 去重
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-actions.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-players.ts`
- **实施要点**：
  1. 在 `room-ai-actions.ts` 中将提名计划的 `key` 从 `'nominate-' + game.dayNumber + '-' + game.nominations.length` 调整为按天稳定键 `'nominate-' + game.dayNumber`（候选列表 `candidates` 仍按当前未提名座位实时生成）；
  2. 在 `room-ai-players.ts` 的 `Opportunity`（或座位级提名追踪状态）中记录：
     - `lastSkippedDay?: number`：当天是否已主动返回 `skip`；
     - `lastSkippedPushTarget?: number | null`：上次 `skip` 时该座位的 `strategy.push?.target`；
     - `lastSkippedAt?: number`：上次 `skip` 的时间戳；
  3. 重新获得提名询问资格的条件（满足任一即可解锁）：
     - 当天尚未询问过；
     - 该座位在后续公聊/私聊中更新了 `strategy.push?.target`（且新目标在当前 `candidates` 内）；
     - 触发“冷场兜底”（见 Task P2-2）。

### Task P2-2：房间级串行单并发锁 + 动机优先级队列 + 单轮限额
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-players.ts`
- **实施要点**：
  1. **房间级串行锁**：在 `createRoomAiPlayers` 维护 `activeNomination?: { seat: number; abort: AbortController; roundKey: string }`，保证同一时刻全房最多只有 **1 名 AI** 在执行 `nominate` 模型请求；
  2. **按轮次计数限额**：以 `roundKey = JSON.stringify([game.dayNumber, game.nominations.length])` 标识当前提名窗口，维护 `nominationAsksThisRound`；每轮最多连续询问 `timing.nominationMaxAsksPerRound` 名 AI（默认 `min(3, 存活AI数)`）；
  3. **候选排序优先级**：当 `activeNomination` 为空且 `nominationAsksThisRound < 上限` 时，从当前有合法 `nominate` 计划且未处于 `skip` 冷却的 AI 中按以下优先级挑选 1 名：
     - **P0**：`seat.turns.read().state.strategy.push?.target` 非空且在 `plan.task.candidates` 中；
     - **P1**：当天公聊中被点名/质疑过、或持有强处决诉求角色（如 `undertaker` 等）且当天尚未提名过；
     - **P2**：其余存活且未冷却的 AI（同优先级内随机打散，避免永远先问低座号）；
  4. **冷场兜底机制**：若 `game.nominations.length === 0`（当天尚未产生任何提名）且 `game.phaseDeadline - now() <= timing.nominationFallbackWindowMs`（默认 `30_000ms`），允许额外放行 1 次兜底询问（可从当天 `skip` 过的存活 AI 中选 1 名），防止全天零提名冷场；
  5. **收紧 `checkDraft` 对飞行中提名的中断**：
     - 飞行中的 `nominate` 请求不再因 `revision !== seat.revision()`（公聊新增普通消息）而 `abort`；
     - 仅在 `now() >= deadlineAt`、`!match()`（阶段切离 `nominations`、已有新提名挂起、自身已死亡或已提名）时才中断；
     - 相应地，`runPlan` 的 `valid()` 与 `write()` 对 `nominate` 不再强绑定 `game.journalHead === snapshot.game.journalHead`（只需保证 `match(game)` 与 `canPublish()` 成立，防止因公聊日志推进而白白拒绝已生成的合法提名）。

---

## Phase 3：投票（`vote`）规则短路与 `review` 收紧

> **目标**：消除无资格投票调用、本人显性投票调用与公聊触发的二次 `review`，将每次投票的物理请求削减 55%–65%。

### Task P3-1：投票规则层前置短路（0 LLM 请求）
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-actions.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-players.ts`
- **实施要点**：
  1. 新增纯函数 `shortcutVoteAnswer(snapshot, plan, playerState): PlayerActionAnswer | undefined`（放于 `room-ai-actions.ts`，便于单独单测）：
     - **规则 1（无举手资格）**：`plan.task.canRaise === false` → 直接返回 `{ kind: 'vote', raised: false, useDeadVote: false }`；
     - **规则 2（提名者本人）**：`plan.task.nominator === self.seat && plan.task.canRaise === true` → 直接返回 `{ kind: 'vote', raised: true, useDeadVote: plan.task.isDead }`；
     - **规则 3（被提名者本人）**：`plan.task.nominee === self.seat` → 默认返回 `{ kind: 'vote', raised: false, useDeadVote: false }`（若后续需要为特定求死角色如残局自刀留例外，可通过显式 role 白名单绕过）；
     - **规则 4（前期死亡票启发式过滤）**：当 `plan.task.isDead && plan.task.deadVoteAvailable && timing.voteShortCircuitEarlyDeadVote` 为真时，若当前场上存活人数 ≥ `timing.voteEarlyDeadVoteMinAlive`（默认 `5`），且 `plan.task.nominee !== playerState.strategy.push?.target`，默认返回 `{ kind: 'vote', raised: false, useDeadVote: false }`；
  2. 在 `room-ai-players.ts` 的 `offer()` 处理 `vote` 计划时：
     - 先调用 `shortcutVoteAnswer`；
     - 若命中短路答案，直接走本地 `runEffect` 提交（同 `runDefault` 的写入与回执路径），**不消耗 LLM 请求、不占用模型并发槽**；
     - 写入被接受后标记 `state.acceptedVote = true`；若后续投票资格从 `false` 变为 `true`（例如管家主人举手解锁），允许清除短路态重新走正常决策流程。

### Task P3-2：收紧投票 `review` 触发条件与 `checkDraft` 中断
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-players.ts`
- **实施要点**：
  1. **收紧 `review` 触发**：
     - 在 `offer()` 的 `vote` 分支中，移除 `state.cursor !== cursor`（任意公聊推进）自动触发 `review` 的逻辑；
     - 仅当 `state.qualification !== qualification`（投票资格发生实质变化，如管家解锁 `canRaise: false -> true`）时，才允许触发最多 1 次 `review`；
     - 注：确认辩护发言是在进入 `vote` 之前完成；若房间配置允许在 `vote` 阶段内补充被提名者辩护，再额外仅跟踪“被提名者发出的新公聊”作为唯一可选 `review` 触发源，忽略其余座位的普通闲聊；
  2. **禁止闲聊 `revision` 变化掐断飞行中的投票请求**：
     - `checkDraft()` 对 `vote` 仅检查 `now() >= deadlineAt || !match()`（投票结束、暂停、已过自身光标或资格变化），不再因 `revision !== seat.revision()` 中断正在生成的投票请求；
     - `runPlan` 的 `valid()` 与 `write()` 对 `vote` 同样以 `match(game) && canPublish()` 为准，不因公聊 `journalHead` 推进而拒绝已生成的合法投票写入。

---

## Phase 4：配置参数化与运行时装配

> **目标**：把新增的提名/投票调度阈值纳入 `timing.json` 与 `PlayerTiming` 体系，支持单测覆写与线上调优，不硬编码魔数。

### Task P4-1：扩展 `timing.json` 与 `player-timing.ts`
- **涉及文件**：
  - `apps/server/src/application/ai-player/config/timing.json`
  - `apps/server/src/application/ai-player/runtime/player-timing.ts`
- **实施要点**：
  1. 在 `timing.json` 与 `parsePlayerTiming` 中新增可选/默认配置字段（保持向后兼容与严格整数/布尔校验）：
     - `nominationMaxAsksPerRound`: 默认 `3`（单轮提名窗口最多串行询问的 AI 数）；
     - `nominationFallbackWindowMs`: 默认 `30000`（当天 0 提名时临近截止的兜底窗口）；
     - `voteShortCircuitEarlyDeadVote`: 默认 `true`（前期死亡票启发式短路开关）；
     - `voteEarlyDeadVoteMinAlive`: 默认 `5`（触发前期死亡票短路的最低存活人数）；
  2. 在 `resolveRoomPlayerTiming` 中允许 `explicitOverrides` 精准覆盖上述字段，方便单元测试与压测注入；
  3. 确认 `roomPlayerBundle` 的 `playerBundleSha256` 自动包含新增配置项，便于回溯对比不同参数版本的实测数据。

---

## Phase 5：测试补全与实测验收

### Task P5-1：单元测试与集成测试更新
- **涉及文件**：
  - `packages/llm/test/llm-player.test.ts`：
    - 验证 `vote` / `nominate` 在支持 thinking 的凭据上默认发送 `thinking: 'disabled'` 与受限 `maxTokens`；
    - 验证 `speech` / `ability` 等非轻量决策任务保持原有 `thinking` 与 `maxTokens` 行为不受影响。
  - `packages/llm/test/player-contract.test.ts` & `packages/llm/test/player-prompts.test.ts`：
    - 验证 `vote` / `nominate` 的 JSON Schema 不包含 `update.memory`、`update: {}` 合法通过；
    - 验证 `system` 前缀与 `speech` 保持字节级一致（保护 Prompt Cache），同时 `user.persona` 裁剪了纯话术字段。
  - `apps/server/test/ai-player/room-ai-actions.test.ts`：
    - 验证 `nominate` 任务键按天稳定，不再随 `nominations.length` 膨胀；
    - 验证 `shortcutVoteAnswer` 覆盖全部 4 条规则（无资格、提名者、被提名者、前期死亡票 vs 残局死亡票 vs 命中 `push` 目标）。
  - `apps/server/test/ai-player/room-ai-players.test.ts`：
    - 验证提名房间级串行锁：多 AI 同在 `nominations` 阶段时同一时刻仅 1 个调用 `decide`；首位提名成功后其余 AI 0 调用；首位 `skip` 后轮到次优候选且不超过 `nominationMaxAsksPerRound`；
    - 验证 `skip` 冷却去重与 `strategy.push` 更新后重新解锁、以及冷场兜底；
    - 验证飞行中的 `nominate` / `vote` 不会因普通公聊导致 `revision` 变化而被 `abort`；
    - 验证投票规则短路直接走 `actions.execute` 而不调用 `decide`，以及管家解锁（`canRaise: false -> true`）后能正常触发模型决策；
    - 验证普通公聊推进 `publicCursor` 不再触发投票 `review`。
  - `apps/server/test/ai-player/player-config.test.ts`：
    - 验证 `timing.json` 新增字段的解析、默认值与边界校验。

### Task P5-2：验收门槛与实测对比
1. 运行 `pnpm typecheck` 与定向/全量单测（`packages/llm`、`apps/server`）全部通过；
2. 本地跑 1–2 局 7–8 人全 AI 对局，通过 `llm_request_records` 核对以下指标：
   - 单天 `nomination` + `vote` 物理请求总数 ≤ 12 次（对照优化前 35–45 次）；
   - `nomination` / `vote` 的 `repair` 率 < 5%、`cancelled`/`expired` 作废率 < 5%；
   - `nomination` / `vote` 平均 `outputTokens` < 250、平均耗时 < 5s；
   - `cachedInputTokens / inputTokens` 命中率维持 ≥ 65%；
   - 白天能正常产生有效提名与投票结算，不出现冷场卡死或管家等角色投票异常。

---

## Phase 6（二期可选扩展，按一期实测决定）

1. **公聊/提名 Prompt 联动微调**：若一期实测发现 AI 仍很少填写 `strategy.push.target` 或首日普遍过分保守，单独微调公聊与提名提示词（`packages/llm/src/player/content.ts` 及策略卡），提升 P0 意向筛选的命中率。
2. **提名 + 控告发言合并**：扩展 `nominate` 答案契约，决定提名时顺带返回控告发言气泡，省去紧随其后的 `prosecute` 公聊请求。
