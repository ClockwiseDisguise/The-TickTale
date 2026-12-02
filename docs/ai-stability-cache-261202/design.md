# AI 对局稳定性与整局缓存二期优化设计

- **日期**：2026-12-02
- **状态**：已定稿（模块 A / B / C（方案 1 + C2 + C3） / D2-D4 全部确认；模块 E1 经实测评估后明确暂缓）。
- **关联文档**：[ai-prompt-cache-261202/design.md](../ai-prompt-cache-261202/design.md)、[plan.md](./plan.md)

---

## 1. 背景与数据基线（房间 `1202` vs 上一局 `123`）

在房间 `1202`（纯官方 `deepseek` API，`deepseek-flash`，已启用方案 A 第一版提示词重排）中，对比未重排的上一局 `123`：

| 指标 | 上一局 `123`（旧布局） | 最新局 `1202`（方案 A 初版） | 变化 |
| --- | ---: | ---: | ---: |
| 整局缓存命中率 | 35.0% | **48.6%** | **+13.6%** |
| 逻辑请求最终成功率 | 73.2% | **82.5%** | **+9.3%** |
| `storyteller` 命中率 | 8.8% | **49.7%** | +40.9% |
| `nomination` 命中率 | 49.9% | **56.1%**（峰值 71.0%） | +6.2% |
| `vote` 命中率 | 33.3% | **55.3%** | +22.0% |
| `ai-private-chat` 命中率 | 33.2% | **50.1%** | +16.9% |
| `public-chat` 命中率 | 33.1% | **45.6%** | +12.5% |
| `ability` 命中率 | 31.6% | **40.6%**（峰值 63.7%） | +9.0% |

**经验总结**：
1. 跨玩家共享 `system` + `publicLog` 的思路已验证有效：D1/D2 多名玩家连续发言、提名、投票时，稳定共享 4,352–5,120 token 前缀，把整体命中率拉高近 14 个百分点。
2. 但整局命中率在 **~49%** 遇到明显天花板，且 D2/D3 在保留重推理（`thinking: enabled` + `reasoning_effort: low`）时，提示词长度随天数涨到 18K–25K 字符、p90 耗时升至 32.7s–35.9s，仍易触发超时与窗口过期。

---

## 2. 已确定的优化方案（Confirmed）

### 2.1 模块 A：聊天 `recovery` 软收敛 + 关闭聊天 `repair`

**动机**：历史对局中 67% 的 `repair` 仅由 `say` 超出 `maxBubbles = 1` 触发；聊天本为可选发言，打第 2 轮 `repair` 不仅浪费 token、拉长窗口占用把后续 AI 挤成 `expired`，且因 `repair` 不带前文回答经常复读失败。

**设计细节**：
1. **`packages/llm/src/player/recovery.ts`（`recoverAnswer` 聊天分支）**：
   - **气泡超限合并**：当 `Array.isArray(say)` 且 `say.length > maxBubbles` 时，保留前 `maxBubbles - 1` 条，将剩余气泡用空格（或必要时的句末标点）合并进第 `maxBubbles` 条；记入 `fixes.add('answer.say.merged')`。
   - **单条超长软截断**：合并或单条输出超过 `maxSpeechCodePoints`（300 字）时，优先在 300 字内最后一个中文/英文句末标点（`。！？.!?；;`）处截断；若无合适标点则在 300 字边界硬截断，记入 `fixes.add('answer.say.truncated')`。
   - **空数组/非法类型仍抛错**：若 `say` 为空、非字符串数组或 JSON 结构彻底损坏，仍按失败处理。
2. **`packages/llm/src/player/provider.ts`**：
   - 对 `task.kind === 'speech'`，**取消格式/解析失败后的第 2 轮 `repair` 重试**（解析失败直接结束本次发言机会，让出窗口给其他玩家）。
   - `network` / `http` 错误且配置了备用凭据时的 `fallback` 逻辑不受影响（前提是剩余窗口时间满足下述准入门槛）。
   - 行动任务（`task.kind !== 'speech'`）保持 1 次 `repair` 能力不变。

### 2.2 模块 B：提名防复读 + 行动 `repair` 精准报错

**动机**：D2 多轮提名中，已上台座位已被移出 `candidates`，但关思考的轻量提名易受 `strategy.note` 惯性影响重复输出该座位；旧报错仅提示“选择不在允许的候选中”，导致 `repair` 复读同一非法座位再次失败。

**设计细节**：
1. **提示词显式排除**：
   - 在 `packages/llm/src/player/prompts.ts`（`buildPlayerMessages`）中，针对 `task.kind === 'nominate'`，根据全桌座位与 `task.candidates` 计算 `ineligibleSeats`（或由上下文传入今日已上台座位列表），在 `task` 中明确标注不可再提名的座位。
   - 同步在 `packages/llm/content/player/action/tasks/nomination.md` 增加明确约束：不可提名已上台/不在 `candidates` 中的座位，即便计划笔记写着推该座位，也必须改选 `candidates` 中其他座位或输出 `{"kind":"skip"}`。
2. **`packages/llm/src/player/decision.ts` 精准校验诊断**：
   - `nominate` 校验失败时，错误消息显式包含非法座位与合法候选列表，例如：`targetSeat 8 不在允许的候选 [1,2,3,4,5,6,7] 中，请改选候选之一或输出 skip`。
   - 其他行动任务（`choosePlayers` / `chooseRole` / `ability`）同理，确保 `repair` 拿到的 `校验错误` 具备直接可执行的修正指令。

### 2.3 模块 D：保留聊天重推理（D2）前提下的时限对齐与窗口准入

1. **决策前提**：保留聊天任务的思考能力（`thinking: enabled` + `reasoning_effort: low`），以维持高水准的盘逻辑与发言质量（重推理路线 D2）。
2. **修复 `ability` 30s vs 45s 时限倒挂（D-2）**：
   - 现状：引擎默认 `actionTurnDeadlineMs = 30_000`，小于开启思考时的单次超时 `MIN_TIMEOUT_MS_WITH_THINKING = 45_000`，导致夜间/日间能力请求频频在 `29,990ms–30,000ms` 被外部强制掐断。
   - 方案：在服务端构建 AI 玩家行动截止时间时，若有效凭据启用了思考模式，将行动截止时间至少对齐到 `thinkingTimeoutMs + 5_000`（如 50s，同时受环境变量显式配置覆盖），消除内部超时与外部截止倒挂。
3. **发言窗口剩余时间准入门槛（D-3）**：
   - 现状：D2/D3 排在窗口后段的公聊请求，发出时距离 `deadlineAt` 往往只剩 2–14 秒，发出去注定被 `expired` 掐断，白耗 token。
   - 方案：在 `packages/llm/src/player/provider.ts` 发起实际 HTTP 请求前（`invoke` 入口及准备阶段后），对 `task.kind === 'speech'` 检查剩余时间 `deadlineAt - now()`：
     - 启用思考时若剩余 `< 12_000ms`（可配置），直接跳过本次发言机会（不发 HTTP 请求）；
     - 未启用思考时若剩余 `< 4_000ms`，直接跳过本次发言机会。

---

## 3. 模块 C（定稿）：基于真实对局模拟的整局前缀缓存二期优化（方案 1：全局 4 放 3 前 + C2 + C3）

逐字节剖析 `1202` 的 49 条玩家请求，并用两局纯官方 DS 对局的真实请求序列（`123` D0–D3 155 次调用、`1202` D0–D2 60 次调用，按 64-token 块对齐 + 5 分钟 TTL）跑了全流程前缀匹配模拟，对比 4 种布局：

| 方案 | `123` 模拟命中率 | `123` 未命中字符降幅 | `1202` 模拟命中率 | `1202` 未命中字符降幅 |
| --- | ---: | ---: | ---: | ---: |
| **基线（`1202` 现状）** | 59.70% | — | 53.35% | — |
| **方案 0（完整 `publicLog` 在 4 前）** | 67.56% | -26.9% | 62.76% | -27.9% |
| **方案 1（全局 4 放 3 前，定稿）** | **75.89%** | **-45.7%** | **73.78%** | **-49.3%** |
| **方案 2（拆分 `pastPublicLog → 4 → todayPublicLog`）** | 75.25% | -44.2% | 73.11% | -47.9% |

**选定方案 1 的核心依据**：
1. 聊天占整局绝大部分请求；把纯静态的第 4 层（聊天 `output + speech.guide` ~3,600 字 / 行动 `output + actionCommonRules` ~1,230 字）放在完整 `publicLog` 之前，**从 D0 到 D4 永远不被新发言或跨天击穿**；
2. 方案 2 虽能跨聊天/行动共享往日日志，但每天跨天时 `pastPublicLog` 变长会整块击穿后面的 3,600 字第 4 层，整体反而不如方案 1；
3. 行动阶段（提名 → 投票 → 夜间能力）成批连续发生，行动分支仅需首笔请求预热一次 `publicLog`，随后连续 8–15 次行动全部共享缓存；且保持单一完整 `publicLog` 无需拆分。

### 3.1 定稿提示词序列化顺序（严格按活跃度单调递增）

1. **`system`（🟢 整局静止，8 人 × 6 类任务共享）**：
   `规则与认知边界`（`common.md`）→ `本局公开剧本`（`scriptRoleIds` + `scriptRoles`）→ **`输出 JSON 契约骨架`**（见 3.3）
2. **`user` Layer 1（🟢 整局静止，8 人 × 6 类任务共享）**：
   `standardSetup`
3. **`user` Layer 2（🟢 整局静止，按聊天 vs 行动两大类分叉，整局零失效）**：
   - **聊天大类**（`public-chat` / `ai-private-chat` / `human-private-chat` 100% 字节一致）：`output`（`speech.output`）→ **`taskGuide`**（`speech.guide`，从原末尾 `task.instruction` 前移）
   - **行动大类**（`nomination` / `vote` / `ability` / `choose*` 100% 字节一致）：`output`（`action.output`）→ `actionCommonRules`
4. **`user` Layer 3（🔵 只追加，同任务大类 8 人共享，跨天连续增量命中）**：
   `publicLog`（完整公开历史，不拆 `past`/`today`）
5. **`user` Layer 4（🟢 仅行动子类型说明，同子任务如 8 人投票全共享）**：
   `taskGuide`（仅行动任务，即 `action.tasks[task.kind]`）
6. **`user` Layer 5（🟡 单玩家静态层）**：
   `alignmentGuide` → `persona` → `roleStrategies`（聊天）或 `roleAction`（行动）
7. **`user` Layer 6（🔵/🔴 单玩家动态层，压在最末尾）**：
   `privateLog` → `information` → `actions` → `self` → `memory` → `strategy` → `mood` → `myPastStatements`（仅聊天）→ `task`（纯动态参数，移除已前移的 `instruction`，提名含 `ineligibleSeats`）→ `contract`（极简动态约束，见 3.3）→ `repair`（仅行动任务重试时置于最末）

### 3.2 C2：前移 `task.instruction`
- 聊天类的 `speech.guide`（~1,700 字）3 种聊天完全一致，前移至 Layer 2（紧跟 `speech.output`），彻底告别末尾 0% 命中；
- 行动类的 `action.tasks[task.kind]`（~300–800 字）从 `task` 拆出置于 `publicLog` 之后的 Layer 4，避免不同行动子类型（如提名→投票）提前分叉打断 `publicLog` 共享。

### 3.3 C3：上提并去重 `contract` 静态骨架，末尾仅保留动态约束（详细设计）

#### 1. `output` 与 `contract` 的本质区别与现状冗余

| 维度 | `output`（`speech/output.md`、`action/output.md`） | `contract`（`packages/llm/src/player/contract.ts` `buildTurnContract`） |
| --- | --- | --- |
| **定位** | 写给模型看的**中文语义与填表指南**（字段含义、选用时机、防幻觉纪律、表达风格） | 代码动态生成的 **JSON Schema 2020-12 硬语法规范**（字段名、类型、枚举、`additionalProperties: false`、正则、动态候选） |
| **变更频率** | 整局完全不变（仅区分 `speech` / `action` 两套） | 每次调用重新生成，排在 `user` 最末尾（0% 缓存命中） |
| **字符体量** | 发言 2,274 字 / 行动 527 字 | 每次 **1,925–2,728 字符**（约 950–1,350 tokens） |
| **API 传输方式** | 纯提示词文本 | **同样只是纯提示词文本**（序列化在 `user` JSON 内，API 实际仅传 `response_format: { type: 'json_object' }`，并非原生 structured output schema） |

**逐字段冗余审计**：
1. `update` 整棵子树（约 1,400–1,600 字符）：
   - `speech/output.md` 已经逐项列出了 `memory.notebook`、`strategy.stance`（`push`/`watch`/`defend`）、`strategy.disclose`（`full`/`half`/`fake`/`others-only`）、`strategy.push`、`strategy.bluff`（`why` 7 枚举、`stage` 4 枚举、`reading`、`exit.how` 3 枚举）、`strategy.note`、`persona.mood`（`kind` 5 枚举、`intensity` 1–3）的全部字段名与枚举值。
   - 末尾 `contract` 又用完整的 JSON Schema 语法把同一套结构、枚举与大量 `"type":"object","additionalProperties":false` 原样重复打印一遍。
2. `$defs`（约 300–400 字符）：
   - `$defs.roleId` 重复列出全部 22 个公开剧本角色 ID（与 `system` 中的 `scriptRoleIds` 100% 重复）；
   - `$defs.seat` 重复列出全桌座位号（与 `self.table` 100% 重复）。
3. `answer` 中的静态噪声（约 300–400 字符）：
   - 发言正则 `^(?!\s)(?![\s\S]*\s$)[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+$`、`"minLength":1,"maxLength":300` 等在每次发言调用中完全不变。

**真正每回合动态变化的部分（仅 ~150–250 字符）**：
- `update.memory` 是否允许（`speech` 允许，`action` 禁止）
- `update.strategy.bluff` 的当前 `priorBluffRole`（若已有伪装，延续同角色可局部更新；新建/换角色须填齐 `roleId`、`why`、`stage`）
- `answer` 的本回合合法形态与动态取值范围：
  - `speech`：`maxBubbles`、是否允许 `mentions`（公聊允许 1–2 个在场座位，私聊不允许）
  - `nominate`：`candidates` 列表、是否允许 `skip`
  - `vote`：`canRaise`、`useDeadVote`（由 `isDead` 决定）
  - `choosePlayers`：`candidates`、`min`、`max`、`allowedCounts`
  - `chooseRole`：`candidates`（或剧本角色）
  - `chooseAlignment`：`candidates`
  - `ability`：`options` ID 列表、是否允许 `skip`
  - `confirm`：固定 `{"kind":"confirm"}`

#### 2. 拆分方案：静态契约上提至 `system` + 末尾保留极简动态 `contract`

1. **上提至 `system`（Layer 1，全桌 8 人 × 6 类任务 100% 共享缓存）**：
   - 在 `buildFixedPrompt` 的 `system` 末尾增加一段紧凑的 `## 输出 JSON 契约骨架`（约 600–800 字符，一次性声明）：
     - 顶层必填键：`{"update": {...}, "answer": {...}}`，禁止额外键；
     - `update` 完整合法键、类型与枚举值（`memory.notebook` 仅发言允许；`strategy` 各键与枚举；`bluff` 新建/换角色需 `roleId/why/stage`，延续当前 `priorBluffRole` 可局部更新；`persona.mood` 仅允许 `kind`/`intensity`）；
     - 座位号均取自本局座位，角色 ID 均取自 `scriptRoleIds`；
     - 发言 `say` 为单行非空白字符串数组（单条 ≤ 300 字，无前后空白或控制字符）。
   - 同时精简 `speech/output.md` 中纯枚举罗列的重复行，让 `output.md` 聚焦“**语义与写作策略**”，`system` 契约骨架聚焦“**字段结构与硬规则**”，两者职责清晰不重复。

2. **末尾 `contract` 改为极简动态回合约束（~120–250 字符，取代原 2,728 字符 JSON Schema）**：
   - 示例 — 公聊（`public-chat`）：
     ```json
     {
       "allowMemory": true,
       "priorBluffRole": "washerwoman",
       "answer": {
         "oneOf": [
           { "say": "1..2 条短句", "mentions": "可选 1..2 个在场座位" },
           { "silent": true }
         ]
       }
     }
     ```
   - 示例 — 提名（`nominate`）：
     ```json
     {
       "allowMemory": false,
       "priorBluffRole": null,
       "answer": {
         "oneOf": [
           { "kind": "nominate", "targetSeat": [1, 3, 4, 5, 6, 7, 8] },
           { "kind": "skip" }
         ]
       }
     }
     ```
   - 示例 — 投票（`vote`）：
     ```json
     {
       "allowMemory": false,
       "priorBluffRole": null,
       "answer": {
         "oneOf": [
           { "kind": "vote", "raised": true, "useDeadVote": false },
           { "kind": "vote", "raised": false, "useDeadVote": false }
         ]
       }
     }
     ```

3. **运行时校验与兼容性保证**：
   - 服务端 `parseTurnOutput`（`packages/llm/src/player/contract.ts`）及 `recovery.ts` 的运行时校验逻辑 **100% 保持严格不变**；
   - 原 `buildTurnContract` 如被单测或离线工具引用，可保留导出或提供新函数 `buildDynamicTurnContract` 供 `buildPlayerMessages` 使用，确保迁移平滑、可回归测试。

4. **量化预期收益**：
   - 每次调用减少 **~2,000–2,400 字符**（~1,000–1,200 tokens）的末尾未缓存冗余；
   - 配合方案 1 顺序与 C2，整局官方 DeepSeek 缓存命中率预计从 **48.6% 提升至 70%–80%**，且对 D3/D4 提示词总长直接无损瘦身 ~10%–12%。

---

## 4. 模块 E1（评估结论：暂缓有损摘要）

基于 4 天完整 8 人对局（`84b93737`）的实测字节占比评估：

| 天数 | 总提示词字符 | `log` 总字符 | `log` 占比 | 其中 D1 占比 |
| --- | ---: | ---: | ---: | ---: |
| D1 | 19,068 | 2,939 | 15.4% | 2,866（15.0%） |
| D2 | 20,698 | 4,289 | 20.7% | 3,255（15.7%） |
| D3 | 21,866 | 5,323 | 24.3% | 3,255（14.9%） |
| D4 | 22,788 | 5,916 | 26.0% | **3,255（14.3%）** |

**暂缓理由**：
1. **高阶推理保真优先**：血染钟楼的核心抓点高度依赖跨天原话措辞变化（如 D1 含糊、D2 改口具体化），有损摘要会抹平此类细节，与 D2 重推理路线相冲突。
2. **缓存叠加下体积收益有限**：打满 4 天整段 D1 仅 ~3,255 字符（~1,600 token，14%），且在模块 C 方案 1 下 D2–D4 几乎 100% 命中前缀缓存；跨天改写旧天日志反而会打破跨天前缀连续性，触发冷启动重算。
3. **无损瘦身优先**：模块 C3 消除 `contract` 与 `output` 重复即可无损省出 ~2,000–2,500 字符，收益大于压缩旧天日志且零信息损失。

**未来触发阈值（保留扩展口）**：仅当未来出现 12–15 人 6 天以上超长局、`publicLog` 超过 15K 字符逼近模型输入预算时，再启用“硬事件原文 + 极早期水话折叠”作为保底阀。

### 重推理安全垫补充（D-4）
- 在保留 D2 重推理的前提下，可将聊天开启思考的默认单次超时安全垫设为 **55–60s**（仍受 `TICKTALE_PLAYER_THINKING_TIMEOUT_MS` 环境变量覆盖），避免 D3 长尾思考刚好撞在 45s 边界。
