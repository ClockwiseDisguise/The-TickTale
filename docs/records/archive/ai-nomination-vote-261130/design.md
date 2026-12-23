# AI 提名与投票请求优化设计方案（design）

## 1. 背景与现状根因

当前 AI 玩家在白天的**提名（`nomination`）**与**投票（`vote`）**阶段消耗了大量 LLM 请求次数与输出 Token，且伴随着高比例的格式修复重试（`repair`）、超时作废与无效空转。

### 1.1 本地实测数据（`.data/ticktale`）

抽取本地最新两局全 AI 对局（模型均为 `deepseek-flash`）的 `llm_request_records` 统计如下：

| 对局 | 任务 | 物理请求 | 实际生效 | `skip` | `repair` 重试 | 超时/作废 | Input Tokens | Output Tokens | 平均耗时 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `503cec8e`（8 人，至 D2） | `public-chat` | 34 | 7 | 0 | 9 | 7 | 176,242 | 36,959 | 18.5s |
| `503cec8e`（8 人，至 D2） | **`nomination`** | **19** | **0** | **12** | **4** | **2** | **118,940** | **24,304** | **15.3s** |
| `f063e2cb`（至终局） | `public-chat` | 19 | 6 | 0 | 6 | 2 | 127,641 | 49,971 | 13.8s |
| `f063e2cb`（至终局） | **`nomination`** | **16** | **0** | **2** | **8** | **3** | **93,177** | **31,848** | **12.3s** |

进一步拆解请求明细发现三个关键事实：

1. **Prompt Cache 命中率高（约 75%）**：例如 `in: 6844, cached: 5248`。`system` 前缀缓存有效，因此优化必须**保持 `system` 前缀稳定**，降本重点在**减少请求次数、压低 `outputTokens`、消除 `repair` 与作废**。
2. **思考模式 + 重写笔记导致决策任务极重**：
   - `nomination` 的 `initial` 请求平均输出 **1,500–2,600 output tokens**，耗时 **12–27 秒**（D2 有 2 个座位直接 30s 超时作废）。
   - 同局中 `repair` 因自动关闭了 `thinking`（`provider.ts`），仅输出 **288–376 tokens**，耗时 **2.7–3.7 秒**——成本与耗时相差 **5–7 倍**。
   - 模型在只返回 `{"kind":"skip"}` 时仍会整段重写 `update.memory.notebook`，正文引号/换行未转义频发 `JSON 语法错误`，造成 `21%–50%` 的 `repair` 额外请求。
3. **两局 `nomWithPush` 均为 0**：所有被询问提名的 AI 在聊天阶段都未填写 `strategy.push.target`，且全员倾向保守 `skip`。

### 1.2 代码级放大器定位

1. **提名全员并发抢跑 + 每多一次提名全员重问**
   - `apps/server/src/application/ai-player/runtime/room-ai-actions.ts`（`planPlayerActions`）：进入 `dayStage === 'nominations'` 后，为所有存活且当天未提名过的 AI 同步生成任务，且任务键为 `'nominate-' + game.dayNumber + '-' + game.nominations.length`。
   - 一旦发生一次提名并回到提名阶段，`nominations.length` 递增，所有剩余存活 AI 都会生成新 key 再次全员重问。
   - 多席并发生成期间，只要任一 AI 抢先提名或公聊引起 `revision` 变化，`room-ai-players.ts` 的 `checkDraft()` 会直接 `abort` 其他飞行中的请求，导致已发出的请求作废，并可能触发 `!forced` 的 `generation = 2` 重试。
2. **投票无资格照样调模型 + 公聊频繁触发二次 `review`**
   - `room-ai-actions.ts`：只要 `index >= vote.cursor`，即便 `canRaise === false`（已死无死亡票或管家未解锁），仍会发起 LLM 请求以获取唯一合法答案 `{ raised: false, useDeadVote: false }`。
   - `room-ai-players.ts`（`offer`）：投票期间只要 `publicCursor()` 变动（公聊出现任意新消息），已投过 `initial` 的 AI 即触发一次 `review` 请求，容易将单次投票放大至接近 `2 × AI人数`。
   - 提名者本人与被提名者本人同样每次都要单独调模型确认显而易见的立场。
3. **预算未覆盖且单次调用沿用重配置**
   - `room-ai-budget.ts` 中 `isOptional()` 仅覆盖 `ai-private-chat` 与非必发 `public-chat`，`nomination` 与 `vote` 不受可选并发与日额度限制。
   - `packages/llm/src/player/provider.ts` 对 `vote` / `nominate` 沿用与发言一致的 `thinking` 与 `maxTokens`（4096 / 8192）配置。

---

## 2. 设计原则与安全边界

1. **严格保持认知隔离（默认不跨席合并上下文）**：每个 AI 座位仅基于自身授权事实（`self`、`information`、`actions`、`log`、`memory`、`strategy`）做决策，不引入跨座位私密信息泄露风险。
2. **保护 Prompt Cache 前缀稳定性**：`buildFixedPrompt` 生成的 `system` 消息结构保持不变，确保 `vote` / `nominate` 继续复用同席位公聊阶段建立的前缀缓存。
3. **规则合法性底线不松动**：所有本地短路产生的操作仍通过 `BoundSeatActions` 与房间 `guard` 校验；对存在特殊战术价值的少数角色（如圣徒、自刀/自投场景）保留显式豁免口子。
4. **兼顾节奏与活跃度**：削减无效提名请求的同时，避免把 AI 压成“全天零提名”的冷场状态，确保场上在有明显推进意图或临近截止时仍能产生有效提名。

---

## 3. 核心改造设计

### 3.1 决策任务轻量化（`nomination` & `vote` 通用）

**目标文件**：
- `packages/llm/src/player/provider.ts`
- `packages/llm/src/player/contract.ts`
- `packages/llm/src/player/prompts.ts`
- `packages/content/prompts/player/*`（任务指令文案）

1. **强制关闭 `vote` / `nomination` 的思考模式并收紧 `maxTokens`**
   - 在 `provider.ts` 解析 `attemptThinking` 时，当 `task.kind === 'vote' || task.kind === 'nominate'` 且凭据支持控制思考开关（`credential.capabilities?.thinking`），默认使用 `'disabled'`（或按任务配置的低推理档位），不再走长链推理。
   - 为 `vote` / `nominate` 设置独立的默认 `maxTokens` 上限（如 `512`），替代当前的 `4096 / 8192`。
   - 预期效果：单次决策延迟由 15–27s 降至 2–4s，几乎消除 30s 超时作废，`outputTokens` 下降 70%–85%。
2. **禁止/精简决策任务的 `memory.notebook` 覆写**
   - 在 `vote` 与 `nominate` 的任务契约及指令中，明确要求**不要重写 `memory.notebook`**（`update` 允许为空对象 `{}`，仅在决策改变推进目标或情绪时更新极简 `strategy` / `persona.mood` 字段；或在决策契约中直接移除 `memory` 更新项）。
   - 预期效果：消除几百字无意义笔记复读，直接根治“长文本引号/换行未转义导致 `JSON 语法错误 -> repair`”的高重试率。
3. **裁剪 `user` 消息中的发言风格冗余字段**
   - `vote` 与 `nominate` 不需要自然语言润色，`buildPlayerMessages` 可在保持 `system` 不变的前提下，省略 `persona.rewrites`、`persona.avoid`、`persona.style` 等纯话术字段，进一步降低非缓存部分的输入长度。

---

### 3.2 提名（`nomination`）调度改造

**目标文件**：
- `apps/server/src/application/ai-player/runtime/room-ai-actions.ts`
- `apps/server/src/application/ai-player/runtime/room-ai-players.ts`
- `apps/server/src/application/ai-player/config/timing.json`（及 `player-timing.ts`）

1. **房间级串行单并发调度（彻底消除并发抢跑作废）**
   - 在 `room-ai-players.ts` 引入房间级 `nominationLock`（同一时刻全房最多只有 **1 名 AI** 在执行 `nominate` 模型调用）。
   - 若该 AI 返回 `nominate` 并成功提交 → 房间进入辩护/投票，其他 AI 不再发起提名请求。
   - 若该 AI 返回 `skip` → 释放锁，按优先级队列决定是否轮询下一位。
2. **按动机优先级筛选 + 单轮限额**
   - 进入 `nominations` 窗口时，不再无差别询问全部存活 AI，而是按优先级排序候选队列，每轮提名窗口最多连续询问 `K` 名 AI（建议默认 `K = min(3, 存活AI数)`）：
     1. **P0**：`strategy.push?.target` 非空且该目标今天尚未被提名；
     2. **P1**：当天公聊中被点名质疑、或属于强处决诉求角色（如送葬者等）且尚未 `skip` 过的存活 AI；
     3. **P2**：其余尚未在本轮/当天 `skip` 过的存活 AI（随机打散顺序，避免永远固定先问 1 号）。
   - **冷场兜底**：若当前白天尚未发生任何提名、且距离提名阶段结束不足一定阈值（如剩余时间 < 30s），可放宽一次额外询问名额，避免全场无人推进。
3. **修复 `nominations.length` 导致的全员重问**
   - 将提名机会的去重键从 `'nominate-' + dayNumber + '-' + nominations.length` 改为**按天 + 席位状态去重**（如 `'nominate-' + dayNumber` 配合冷却标记）：
     - 若某 AI 当天已主动 `skip`，默认当天不再重复询问；
     - 仅当该 AI 的 `strategy.push.target` 后续发生更新，或上一轮处决后其推进目标仍存活且触发新一轮冷却结束时，才重新获得资格。
4. **收紧 `checkDraft` 对飞行中提名的中断**
   - 仅当**阶段离开 `nominations` / 已有新提名挂起 / 自身已失去提名资格 / 超过截止时间**时才 `abort` 飞行中的 `nominate` 请求，不再因为公聊新增一条普通消息（`revision` 变化）就掐断正在生成的请求。

---

### 3.3 投票（`vote`）调度与规则短路改造

**目标文件**：
- `apps/server/src/application/ai-player/runtime/room-ai-actions.ts`
- `apps/server/src/application/ai-player/runtime/room-ai-players.ts`

1. **规则层前置短路（0 LLM 请求，直接本地 `runEffect` 提交）**
   - **无举手资格**：`canRaise === false`（已死且 `deadVoteAvailable === false`，或管家 `butlerVote.unlocked === false`）→ 直接提交 `{ raised: false, useDeadVote: false }`，不调用 LLM。
   - **提名者本人**：`vote.nominator === self.seat` 且 `canRaise === true` → 默认直接举手 `{ raised: true, useDeadVote: !own.alive }`，无需再次询问模型。
   - **被提名者本人**：`vote.nominee === self.seat` → 默认直接不举手 `{ raised: false, useDeadVote: false }`（可保留白名单例外：如极少数明确有求死动机的策略或残局特殊角色才放行给模型）。
   - **前期死亡票启发式过滤（可配置开关）**：已死且仅剩唯一死亡票（`!own.alive && deadVoteAvailable`）时，若场上存活人数 ≥ 5、且被提名者不是自己的 `strategy.push?.target`、且当前并非决定处决的临界票，默认保留死亡票直接不举手；进入残局（存活 ≤ 4）或目标命中 `push` 时再交由模型决策。
2. **收紧投票 `review` 触发条件（消除公聊引发的二次翻倍）**
   - 移除“只要 `publicCursor()` 变动就触发 `review`”的宽泛条件。
   - 仅在以下明确改变决策依据的事件发生，且当前尚未轮到自己过光标（`index > vote.cursor`）时，才允许最多 1 次 `review`：
     - **投票资格变化**：`canRaise` 从 `false` 变为 `true`（如管家主人刚举手解锁）；
     - **辩护发言刚落定**：被提名者刚刚完成辩护（若 `initial` 发生在辩护之前）。
   - 更优做法：若系统保证了**辩护结束后再进入 `vote` 阶段**，则常规情况下仅保留“资格变化”触发 `review`，普通公聊不再触发二次请求。
3. **禁止公聊 `revision` 变化掐断飞行中的投票请求**
   - 同提名一样，`checkDraft` 仅在投票已结束、投票暂停（`paused(game)`）、自身已过光标或资格变化时中断飞行中的 `vote` 请求，避免请求发出去后被闲聊打断白白浪费。

---

### 3.4 进阶可选方案（后续迭代评估）

以下两项涉及契约扩展或架构取舍，建议在 3.1–3.3 落地验证后再决定是否推进：

1. **提名 + 控告发言合并（一回合双动作）**
   - 现状：提名成功 = 1 次 `nominate` 请求 + 1 次 `prosecute` 公聊请求。
   - 方案：扩展 `nominate` 返回契约，当模型选择 `nominate` 时顺带输出 `speech`（控告气泡），命中后直接投递至控告环节，省掉紧接着的 `prosecute` 请求，且提名理由与控告发言完全一致。
2. **公聊/提名 Prompt 联动微调**
   - 针对实测中“两天 0 提名、0 人填 `strategy.push`”的现象，在公聊提示词中明确引导 AI 在形成怀疑对象时更新 `strategy.push.target`，使 3.2 的 P0 意向筛选真正发挥作用。
3. **（不推荐默认启用）多 AI 批量投票**
   - 将同一次投票的多个 AI 合并为单次 LLM 请求，理论上可把 `N` 次请求压成 `1` 次；但需要在同一上下文塞入多个座位的私密信息摘要，存在跨座位信息泄露风险，违背严格认知隔离原则。仅适合对成本极端敏感且可接受弱隔离的特定模式。

---

## 4. 预期收益估算

以 **8 人全 AI 局（7~8 名 AI）、每天 2 次有效提名** 为基准对比：

| 指标 | 优化前（现状估算） | 优化后（3.1 + 3.2 + 3.3） | 降幅 |
|---|---|---|---|
| 提名物理请求 / 天 | `10–20+` 次（含重问、抢跑作废、repair） | **`2–4` 次**（串行 + 限额 + 去重） | **-75% ~ -85%** |
| 投票物理请求 / 每次提名 | `8–14` 次（含无资格、本人、review） | **`3–5` 次**（短路 + 无闲聊 review） | **-55% ~ -65%** |
| 单次决策 Output Tokens | `1,500–2,600`（开 thinking + 写笔记） | **`60–200`**（关 thinking + 极简 JSON） | **-85% ~ -92%** |
| 决策 `repair` 比例 | `21%–50%` | **`< 3%`** | **大幅消除** |
| 单次决策耗时 | `12–27s`（偶发 30s 超时） | **`2–4s`** | **-80%+** |

---

## 5. 实施顺序与验证指标

### 建议分两期落地
- **一期（纯调度与轻量化，零协议破坏）**：
  1. `provider.ts` 对 `vote` / `nominate` 关 `thinking` + 独立 `maxTokens`；
  2. `contract.ts` / `prompts.ts` 决策任务禁止覆写 `memory.notebook` 并精简纯话术人设字段；
  3. `room-ai-players.ts` + `room-ai-actions.ts` 落地提名串行锁、限额与去重、投票规则短路、收紧 `review` 与 `checkDraft`。
- **二期（体验与协议联动）**：
  1. 结合实测微调公聊/提名 prompt，提升 `strategy.push` 填写率与有效提名率；
  2. 视收益决定是否合并 `nominate` + `prosecute`。

### 验收观测指标（基于 `llm_request_records`）
1. 单局 `nomination` + `vote` 请求数占整局请求比例显著下降（目标单天合计 ≤ 12 次）；
2. `nomination` / `vote` 的 `repair` 率 < 5%、`cancelled`/`expired` 作废率 < 5%；
3. `nomination` / `vote` 平均 `outputTokens` < 250、平均耗时 < 5s、`cachedInputTokens` 命中率维持在 65% 以上；
4. 全 AI 局白天仍能正常产生有效提名与处决，不出现大面积冷场。
