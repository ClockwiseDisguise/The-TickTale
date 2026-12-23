# AI 提示词前缀缓存优化设计（方案 A：跨玩家共享公共静态 + 公共日志）

- **日期**：2026-12-02
- **目标**：将官方 DeepSeek API（及所有支持 Prefix Caching 的 OpenAI 兼容端点）的对局级输入缓存命中率，从当前 **~35%** 提升至 **70%–85%+**，显著降低 Token 成本与首字延迟（TTFT）。
- **范围**：`@ticktale/llm` 玩家提示词拼装（主力，占对局总输入 ~98%）与说书人提示词拼装（补充），不改变领域规则、状态契约与外部协议。

---

## 1. 现状诊断（基于实测对局 `7cb545bc`）

实测最近一局使用官方 `deepseek` API（`deepseek-flash`）的 100 条已上报用量请求：

| 维度 | 总输入 Token | 缓存命中 Token | 命中率 |
| --- | ---: | ---: | ---: |
| 整局合计 | 794,474 | 278,144 | **35.0%** |
| `public-chat`（40 次） | 347,508 | 114,944 | 33.1% |
| `vote`（24 次） | 175,869 | 58,624 | 33.3% |
| `ai-private-chat`（15 次） | 126,823 | 42,112 | 33.2% |
| `nomination`（14 次） | 104,570 | 52,224 | 49.9% |
| `ability`（5 次） | 29,556 | 9,344 | 31.6% |
| `storyteller`（2 次） | 10,148 | 896 | 8.8% |

逐请求字符级前缀比对定位到 **4 个根因**：

### 根因 1（核心）：`user` 消息中“动态字段在前、大块静态内容在后”
在 `packages/llm/src/player/prompts.ts`（`buildPlayerMessages`）中，当前 `user` JSON 字段顺序为：
1. `standardSetup`（49 字符，不变）
2. `information`（~150 字符，每夜变化）
3. `actions`（~300–550 字符，每次行动/投票变化）
4. `log`（~5,100 字符，每条公聊/私聊都在末尾追加）
5. `self` / `memory` / `strategy` / `mood`（~1,000 字符，每轮变化）
6. **整局不变或准静态的大块文本**：`persona`、`output`、`roleStrategies` / `actionGuide`、`task.instruction`、`contract`（合计 **5,000–7,000 字符**）

由于 DeepSeek Context Caching 为**严格前缀匹配（64-token 分块）**，只要 `information` / `actions` / `log` 在 `user` 第 200–500 字符处发生变化，**后续整个 `user` 消息全部缓存失效**。结果是每次请求几乎只命中 `system`（~2,560 token，占总输入 ~31%），`user` 命中率接近 0%。

### 根因 2：`system` 内部顺序阻断善/恶阵营共享
`buildFixedPrompt` 当前拼装顺序为：
`规则与认知边界` → **`阵营目标与策略（good / evil 分叉）`** → `本局公开剧本（22 张角色卡，全员一致）`。
把阵营说明插在中间，导致邪恶阵营与善良阵营无法共享后面的公开剧本角色卡缓存。

### 根因 3：公共日志与私有日志混排，无法“1 人预热、8 人共享”
白天密集公聊、提名、投票阶段，全桌 8 名 AI 看到的公开事件与公聊完全一致。但目前 `log` 混入了私聊/邪恶频道，且排在每人独有的 `information` 与 `actions` 之后，导致 8 名玩家无法共享同一段 5,000+ 字符的公共日志前缀，同一段白天记录被重复计费 8 次。

### 根因 4：说书人提示词动态字段偏前
说书人 `system` 仅 1,786 字符（896 token），而 `user` 的 `【游戏上下文】` 中易变状态与静态信息混排，且 `【裁决指引】` 位于最易变的 `【当前决策】` 之后，削弱了连续裁决时的前缀复用。

---

## 2. 方案 A 核心架构设计

核心原则：**按“共享范围从大到小、变更频率从低到高”严格分层；将只追加（Append-Only）历史置于一切易变状态之前。**

### 2.1 玩家提示词四层前缀结构

```mermaid
flowchart LR
  L1["Layer 1: 全桌公共静态\n(system)\n8人 + 跨局共享"] --> L2["Layer 2: 全桌公共只追加日志\n(user 前缀)\n8人共享 + 增量命中"]
  L2 --> L3["Layer 3: 单玩家静态指令\n(user 中段)\n同玩家跨轮复用"]
  L3 --> L4["Layer 4: 单玩家动态上下文与任务\n(user 末尾)\n仅末尾重算"]
```

具体字段归属与顺序如下：

#### Layer 1：`system` 消息（全桌 8 人 100% 字节一致）
将 `buildFixedPrompt` 中的 `system` 调整为**纯全桌共享**内容，移除随玩家分叉的 `alignments`：
1. `## 规则与认知边界`（`prompts.shared.common`）
2. `## 本局公开剧本`（`JSON.stringify({ scriptRoleIds, scriptRoles })`）
3. （可选轻量项）`standardSetup`：按本局座位数固定，全桌 8 人完全一致，可放进 `user` 最首字段或 `system` 末尾（放入 `user` 第一项且固定不变也可保持 `FixedPrompt` 接口签名最小变动，或放入 `system` 彻底稳定）。本设计将 `standardSetup` 放在 `user` 第 1 个字段，保证与既有 `FixedPrompt` 签名高度兼容。

> **收益**：8 名玩家（无论善恶）乃至同剧本不同房间 100% 共享整个 `system` 缓存。

#### Layer 2：`user` 消息前缀 — 全桌公共只追加层（8 人共享）
在 `user` JSON 的最前面放置**对全桌 8 名玩家完全一致**且**只向末尾追加**的数据：
1. `standardSetup`：本局标准人数配比（整局不变）。
2. `publicLog`：仅包含**公开可见**日志项（`kind === 'public' | 'death'`，以及 `kind === 'chat'` 且 `channel !== 'evil'`、`to === undefined` 的公聊），通过 `groupPlayerPublicLog(log)` 按天/阶段分组。

**关键保证（字节级跨玩家一致）**：
- `publicLog` 中**不得**包含任何玩家私有字段（不依赖 `self.seat`、`role`、`memory`）。
- 同一时刻全桌 8 名玩家拿到的 `publicLog` 序列化文本完全一致。
- 当新来一条公聊时，仅在 `publicLog` 数组最末尾追加，前面已经发生的所有天/阶段历史字节完全不变。

> **收益**：
> - 白天投票（连续 8 人）、提名（连续多人）、同一窗口并发公聊时：**第 1 名玩家预热缓存，其余 7 名玩家直接命中 `Layer 1 + Layer 2`**（对 D2–D4 对局可占总输入的 55%–65%！）。
> - 当 `publicLog` 新增一条发言时，前序几千 token 仍命中前缀缓存，仅新增条目之后重算。

#### Layer 3：`user` 消息中段 — 单玩家静态/慢变层（同玩家跨轮复用）
紧跟在 `publicLog` 之后，放置该玩家在整局（或同类型任务下）基本不变的内容：
1. `alignmentGuide`：`prompts.shared.alignments[perceivedAlignment ?? 'unknown']`（从原 `system` 迁入此处，使善/恶分叉延后到公共日志之后）。
2. `persona`：人格卡（`speech` 为完整卡，`action` 为 `{ summary, traits }`；同任务类型下整局不变）。
3. `output`：`speech.output` 或 `action.output`（同任务类型下整局不变）。
4. `roleStrategies`（`speech`）或 `actionGuide`（`action`，含 `commonRules` + `roleAction`）（整局不变或仅在换伪装时变）。
5. `taskInstruction`：将 `instruction` 从 `task` 中稳定前移，或保留在 `task` 前的固定字段（为尽量减少提示词语义改动，保留在 `taskGuide` 或 `guidance` 中，并在 `common.md` / 说明中与原语义一致）。

> **权衡说明**：
> - 当 `publicLog` 未变化时（例如：一轮提名/投票、同一玩家连续触发 `initial → repair`、夜间连续能力），Layer 1 + Layer 2 + Layer 3 全部命中（预计 **80%–90%+**）。
> - 当 `publicLog` 增长时，Layer 1 + Layer 2 的历史前缀仍完全命中；虽然 Layer 3 位于 `publicLog` 之后会随新公聊重算一次，但一旦该轮进入密集多玩家并发（8 人轮流公聊/投票），Layer 2 的**跨 8 人共享收益**远大于单玩家跨公聊的 Layer 3 收益（8 人 × 5,000 字 vs 1 人 × 2,000 字）。

#### Layer 4：`user` 消息末尾 — 单玩家高频动态层
将所有每轮/每夜变化的私有状态集中到 `user` 最末尾：
1. `privateLog`：仅包含私聊（`to !== undefined`）和邪恶阵营频道（`channel === 'evil'`），按天/阶段分组；为空时可保留 `[]` 或省略（建议保留 `privateLog` 结构统一，避免空/非空切换引发模型困惑）。
2. `information`：玩家私有夜晚信息（按天/阶段分组）。
3. `actions`：玩家历史行动/投票记录（按天/阶段分组）。
4. `self`：本席当前状态、存活与座位表。
5. `memory`：笔记本。
6. `strategy`：当前策略与伪装计划。
7. `mood`：当前情绪。
8. `myPastStatements`（仅 `speech`）：本席过往发言摘要。
9. `task`：当前任务参数（候选人、发言通道、可选 `candidateHints`、可选 `repair`）。
10. `contract`：当前回合 JSON Schema（放最末，因为其内含动态 `candidates` 与 `priorRole` 约束，且 `repair` 仅在最后追加/修改，不会打断前面任何一层）。

> **额外细节（`repair` 命中率保护）**：
> `repair` 发生在 `initial` 几秒之后，此时 `publicLog`、`privateLog`、`self`、`memory`、`strategy` 全部未变。将 `repair` 字段放在 `task` 末尾（位于 `contract` 之前或把 `contract` 放 `task` 之前、`repair` 放最末），可让 `repair` 请求命中 **90%+** 前缀缓存！因此建议将 `contract` 放在 `task` 之前，或将 `repair` 单独作为 `user` JSON 的**最后一个顶层字段**，这样 `initial` 与 `repair` 除最后 200 字符外 **100% 字节一致**。

### 2.2 `prompts/shared/common.md` 字段名对齐
由于原 `log` 拆分为 `publicLog` 与 `privateLog`，需同步检查并更新 `packages/llm/content/player/` 中引用 `log` 字段名的文案（如 `common.md` / `speech/guide.md` 等），明确告知模型：
- `publicLog` 为全桌公开事件与公聊记录；
- `privateLog` 为仅本席可见的私聊与邪恶频道记录。

### 2.3 说书人提示词前缀对齐（顺手优化）
检查 `packages/llm/src/storyteller/prompts/prompt.ts`：
1. 保持 `【游戏上下文】` 在 `user` 最前，并确保 `compactContextForPrompt` 输出字段顺序固定为：**静态/只追加字段在前**（如 `script` / `setup` / `history`），**易变字段在后**（如 `players` / `ongoingChoices` / `day` / `phase`）。
2. 将 `【输出】`（固定不变的格式规则）并入 `STORYTELLER_SYSTEM_PROMPT` 或稳定前缀；`【裁决指引】` 中的场景指引与角色指南保持确定性排序。
3. 保持总预算计算（`MAX_STORYTELLER_PROMPT_CHARS`）与 `repairReserve` 逻辑不变。

---

## 3. 预期效果估算

以实测对局 `7cb545bc`（单次平均 ~8,000 input tokens）为例：

| 请求类型 | 当前命中率 | 方案 A 预计命中率 | 主要来源 |
| --- | ---: | ---: | --- |
| `public-chat`（8 人并发/交替） | 33.1% | **65%–78%** | 全员共享 `system` + `publicLog` 前缀增量命中 |
| `vote`（同轮 8 人连续投票） | 33.3% | **80%–90%** | 8 人几乎 100% 共享 `system + publicLog` |
| `nomination`（连续多人提名） | 49.9% | **75%–85%** | 同轮 `publicLog` 不变，跨玩家共享 |
| `ai-private-chat` | 33.2% | **65%–75%** | `system + publicLog` 共享，同轮无新公聊时命中 Layer 3 |
| `ability`（夜间连续行动） | 31.6% | **70%–85%** | 夜间 `publicLog` 不变，跨玩家共享整段历史 |
| `repair`（重试请求） | ~35%–42% | **90%+** | `repair` 置于最末，前缀几乎 100% 字节一致 |
| **整局综合命中率** | **35.0%** | **72%–82%** | 预计缓存命中率翻倍以上，输入费用显著下降 |

---

## 4. 风险与注意事项

1. **提示词语义回归风险**：
   - 将 `log` 拆分为 `publicLog` + `privateLog` 后，模型不再在单一时间线里看到私聊与公聊的穿插顺序（不过两条日志均保留 `day` + `phase` 分组，且私聊本就独立于公聊频道）。
   - 需同步更新 `packages/llm/content/player/` 中对 `log` 的字段说明，避免文案引用不存在的字段名。
2. **质量/离线测试夹具兼容**：
   - `apps/server/test/support/room-ai-quality-fixture.ts` 中的 `QualityInput`、`packages/llm/test/player-prompts.test.ts`、`packages/llm/test/context-history.test.ts` 等测试可能直接解析 `messages[1].content` 并读取 `log` 或检查 `system` 中包含阵营文本，需在实施时同步适配。
3. **跨玩家字节一致性红线**：
   - `publicLog` 必须通过单元测试严格断言：同一时刻不同座位（含善/恶、死/活）生成的 `messages[0]` 与 `messages[1]` 中截至 `publicLog` 结束位置的**原始字符串前缀完全逐字节相等**，防止后续代码无意把私有字段混入前缀。
4. **缓存异步写入特性**：
   - DeepSeek 服务端缓存写入存在短暂异步延迟（数百毫秒到数秒），实测中首轮第 1 个请求仍是冷启动，收益主要体现在第 2 个请求起以及并发后的后续回合。
