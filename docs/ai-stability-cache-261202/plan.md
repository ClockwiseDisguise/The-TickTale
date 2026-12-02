# AI 对局稳定性与整局缓存二期优化执行计划

- **对应设计**：[design.md](./design.md)
- **日期**：2026-12-02

---

## 阶段一：模块 A — 聊天 `recovery` 软收敛 + 关闭聊天 `repair`

### 1.1 聊天 `say` 超限自动合并与超长标点软截断
- **文件**：`packages/llm/src/player/recovery.ts`
- **改动**：
  - 在 `recoverAnswer` 的 `task.kind === 'speech'` 分支中，对已清洗的字符串数组 `say`：
    - 若 `say.length > scope.maxBubbles`：保留前 `maxBubbles - 1` 条，将后续气泡按空格（或必要句末标点）合并进第 `maxBubbles` 条，并记录 `fixes.add('answer.say.merged')`。
    - 若任意一条长度超过 `maxSpeechCodePoints`（300 字）：在 300 码点内优先回退到最后一个句末标点（`。！？.!?；;`）截断，否则硬截断至 300 码点，并记录 `fixes.add('answer.say.truncated')`。
  - 保持空数组、非字符串项、同时提供 `say` 与 `silent` 等结构性错误继续抛出异常。

### 1.2 关闭聊天任务的 `repair` 重试
- **文件**：`packages/llm/src/player/provider.ts`
- **改动**：
  - 在 `invoke` 主循环中，当 `task.kind === 'speech'` 遇到解析/校验失败或 `invalid-response` 时，不再进入第 2 轮 `repair`，直接结束本次发言机会并抛出 `failed`（由外层静默让出窗口）。
  - 保留行动任务（`task.kind !== 'speech'`）的 1 次 `repair` 能力；保留 `network` / `http` 错误在存在备用凭据且剩余时间足够时的 `fallback`。

### 1.3 单元测试
- **文件**：`packages/llm/test/player-recovery.test.ts`、`packages/llm/test/llm-player.test.ts`
- **覆盖**：`maxBubbles=1` 时 2 条气泡自动合并采纳、超 300 字标点软截断、聊天解析失败不发第 2 次 `repair` 请求、行动解析失败仍触发 `repair`。

---

## 阶段二：模块 B — 提名防复读 + 行动 `repair` 精准报错

### 2.1 提名提示词显式排除不可提名座位
- **文件**：
  - `packages/llm/src/player/prompts.ts`
  - `packages/llm/content/player/action/tasks/nomination.md`
- **改动**：
  - 在 `buildPlayerMessages` 构造 `task.kind === 'nominate'` 的提示词任务对象时，基于全桌座位集合与 `task.candidates` 差集计算 `ineligibleSeats`（并在非空时附带于 `task`）。
  - 在 `nomination.md` 中明确补充：禁止提名 `ineligibleSeats`（今日已上台或不可提名座位），即便 `strategy.note` 计划推该座位也必须改选 `candidates` 中其他座位或输出 `{"kind":"skip"}`。

### 2.2 行动校验报错带上具体非法值与合法候选
- **文件**：`packages/llm/src/player/decision.ts`
- **改动**：
  - `nominate` 候选不合法时，报错改为明确列出非法 `targetSeat` 与允许的 `candidates`（及 `skip` 提示）；
  - 同步检查 `choosePlayers`、`chooseRole`、`ability` 等分支，确保 `repair` 拿到的 `校验错误` 具备可直接修正的具体信息。

### 2.3 单元测试
- **文件**：`packages/llm/test/player-decision.test.ts`、`packages/llm/test/player-prompts.test.ts`、`packages/llm/test/llm-player.test.ts`
- **覆盖**：`ineligibleSeats` 生成断言、非法提名错误文本包含具体非法座位与合法候选列表、`repair` 提示词透传该错误。

---

## 阶段三：模块 C — 整局前缀缓存二期优化（方案 1：全局 4 放 3 前 + C2 + C3）

### 3.1 重排 `user` 顶层顺序并前移 `taskGuide`
- **文件**：`packages/llm/src/player/prompts.ts`
- **改动**：
  - 严格按 [design.md](./design.md#L99-L115) 确定的方案 1 顺序序列化 `user` JSON：
    1. **Layer 1（全桌 8 人 × 6 类任务共享）**：`standardSetup`
    2. **Layer 2（按聊天 vs 行动两大类共享，整局静止）**：
       - 聊天大类：`output`（`speech.output`）、`taskGuide`（`speech.guide`）
       - 行动大类：`output`（`action.output`）、`actionCommonRules`
    3. **Layer 3（完整公开历史，同大类 8 人共享、跨天零失效）**：`publicLog`
    4. **Layer 4（仅行动子类型说明）**：`taskGuide`（仅行动，`action.tasks[task.kind]`）
    5. **Layer 5（单玩家静态层）**：`alignmentGuide`、`persona`、`roleStrategies`（聊天）或 `roleAction`（行动）
    6. **Layer 6（单玩家动态层）**：`privateLog`、`information`、`actions`、`self`、`memory`、`strategy`、`mood`、`myPastStatements`（仅聊天）、`task`（移除已前移的 `instruction`，提名含 `ineligibleSeats`）、`contract`（精简动态约束，见 3.2）、`repair`（仅行动重试时置末）

### 3.2 C3：`contract` 静态骨架上提与去重
- **文件**：
  - `packages/llm/src/player/contract.ts`
  - `packages/llm/src/player/prompts.ts`
  - `packages/llm/content/player/speech/output.md`（精简与 `system` 契约骨架重复的纯枚举罗列）
  - `packages/llm/content/player/shared/common.md`（必要时微调字段说明）
- **改动**：
  - 在 `buildFixedPrompt` 的 `system` 末尾追加紧凑的 `## 输出 JSON 契约骨架`（统一声明 `update` 合法键、枚举、单行 `say` 规则与 `scriptRoleIds` 引用）；
  - 新增极简动态回合契约生成（~150–250 字符，仅输出本回合 `allowMemory` / `priorBluffRole` / `answer` 动态合法取值），取代原 2,130–2,728 字符的完整 JSON Schema；
  - `parseTurnOutput` 运行时严格校验逻辑保持 100% 不变。

### 3.3 单元测试与前缀不变量锁死
- **文件**：`packages/llm/test/player-prompts.test.ts`、`packages/llm/test/player-contract.test.ts`、`apps/server/test/support/room-ai-quality-fixture.ts`
- **新增核心断言**：
  1. **全桌 `system` 共享断言**：同一时刻不同阵营、不同任务类型生成的 `messages[0]` 100% 字节一致。
  2. **同大类跨玩家共享断言**：同一时刻，A 玩家的 `public-chat` 与 B 玩家的 `ai-private-chat`（以及 A 玩家的 `nomination` 与 B 玩家的 `vote`）生成的 `messages[1]` 截至 `publicLog` 结束位置 100% 字节一致。
  3. **静态层不被当天发言/跨天打断断言**：向 `publicLog` 追加新发言或跨天后，`messages[1]` 中截至 Layer 2（`output` + `speech.guide` / `actionCommonRules`）结束位置的前缀 100% 字节不变。
  4. **体量瘦身断言**：典型发言请求的动态契约与总字符数较基线显著下降（~2,000+ 字符）。
  5. **全套 `contract` / `recovery` 解析测试零回归**。

---

## 阶段四：模块 D — 时限对齐（D-2）、窗口准入门槛（D-3）与安全垫（D-4）

### 4.1 修复 `ability` 30s vs 45s 时限倒挂 + 重推理安全垫
- **文件**：
  - `packages/llm/src/client/chat-completion.ts`（或 `packages/llm/src/player/provider.ts`）
  - `apps/server/src/application/ai-player/runtime/player-timing.ts`（及 `apps/server/src/server.ts` / `room-player-model.ts`）
- **改动**：
  - 当玩家凭据启用思考模式时，默认玩家思考超时安全垫提升至 **55–60s**（若环境变量 `TICKTALE_PLAYER_THINKING_TIMEOUT_MS` 显式配置则尊重配置）；
  - 引擎侧 `actionTurnDeadlineMs` 在未显式覆盖且思考开启时，至少对齐至 `thinkingTimeoutMs + 5_000`（消除 30s 外部截止掐死 45s+ 思考请求的倒挂）。

### 4.2 发言窗口剩余时间准入门槛
- **文件**：`packages/llm/src/player/provider.ts`
- **改动**：
  - 在发 HTTP 请求前（`invoke` 准备完成并确定 `effectiveThinking` 后），对 `task.kind === 'speech'` 校验 `deadlineAt - now()`：
    - `effectiveThinking === 'enabled'` 且剩余 `< 12_000ms` → 直接放弃本次发言，不发 HTTP 请求；
    - `effectiveThinking !== 'enabled'` 且剩余 `< 4_000ms` → 直接放弃本次发言，不发 HTTP 请求。

### 4.3 单元测试
- **文件**：`packages/llm/test/llm-player.test.ts`、`apps/server/test/` 相关 AI 玩家时序测试
- **覆盖**：剩余时间低于门槛时 0 次 `fetch` 调用；开启思考时 `actionTurnDeadlineMs` 不早于思考单次超时。

---

## 阶段五：全量验证与实机对比验收

1. **静态检查与单元测试**：
   - `pnpm typecheck`
   - `pnpm --filter @ticktale/llm exec vitest run --exclude test/quality-sampling.test.ts`
   - `pnpm --filter @ticktale/server test`
   - `pnpm --filter @ticktale/web typecheck`
2. **官方 DeepSeek 实机整局对比验收**（对比基线 `1202`）：
   - 整局缓存命中率：**48.6% → ≥ 70%**；
   - 聊天 `repair` 次数：**归零**；
   - `nomination` 候选非法重复失败：**归零**；
   - `ability` 30s 倒挂超时与 `< 10s` 发言窗口无效 `expired`：**基本清零**；
   - D2/D3 逻辑请求最终成功率显著提升，且重推理发言质量无退化。
