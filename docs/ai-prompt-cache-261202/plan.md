# AI 提示词前缀缓存优化执行计划（方案 A）

- **对应设计**：[design.md](./design.md)
- **日期**：2026-12-02

---

## 阶段一：玩家日志拆分与四层前缀重排

### 1.1 拆分公共/私有日志投影
- **文件**：`packages/llm/src/player/history.ts`
- **改动**：
  - 定义清晰判定函数 `isPublicPlayerLogEntry(row: PlayerLogEntry): boolean`：
    - `row.kind === 'public' || row.kind === 'death'` → 公共
    - `row.kind === 'chat' && row.channel !== 'evil' && row.to === undefined` → 公共
    - 其余（`channel === 'evil'` 或 `to !== undefined`）→ 私有
  - 新增 `splitPlayerLog(records: readonly PlayerLogEntry[])`（或 `groupPlayerPublicLog` / `groupPlayerPrivateLog`），分别返回按 `day` / `phase` 分组的 `publicLog` 与 `privateLog`。
  - 保持 `extractOwnStatements` 与 `groupPlayerHistory` 行为不变；更新 `PlayerPromptHistory` 类型定义（或按需兼容导出）。

### 1.2 重排 `buildFixedPrompt` 与 `buildPlayerMessages`
- **文件**：`packages/llm/src/player/prompts.ts`
- **改动**：
  - `buildFixedPrompt`：
    - `system` 只保留全桌共享内容：`## 规则与认知边界`（`prompts.shared.common`）+ `## 本局公开剧本`（`{ scriptRoleIds, scriptRoles }`）。
    - 将 `alignmentGuide`（`prompts.shared.alignments[perceivedAlignment ?? 'unknown']`）存入 `FixedPrompt` 返回对象，供 `user` 中段使用。
  - `buildPlayerMessages`：
    - 严格按以下顶层键顺序序列化 `user` JSON：
      1. **Layer 2（全桌共享）**：`standardSetup`、`publicLog`
      2. **Layer 3（单玩家静态）**：`alignmentGuide`、`persona`、`output`、`roleStrategies`（或 `actionGuide`）
      3. **Layer 4（单玩家动态）**：`privateLog`、`information`、`actions`、`self`、`memory`、`strategy`、`mood`、`myPastStatements`（仅 speech）、`contract`、`task`、`repair`（仅重试时出现且置于最末）
    - 说明：将 `contract` 放在 `task` 之前、`repair` 作为顶层最后字段，确保 `initial` 与 `repair` 仅最后百余字符不同，最大化 `repair` 缓存命中。

### 1.3 同步玩家提示词文案中的字段说明
- **文件**：`packages/llm/content/player/` 下引用 `log` 的 Markdown 文件（重点核查 `shared/common.md`、`speech/guide.md`、`action/common-rules.md` 等）
- **改动**：
  - 将原先对 `log` 字段的引用更新为 `publicLog`（全桌公开事件与公聊）与 `privateLog`（本席私聊与邪恶频道），保证文案与实际 JSON 字段 100% 一致。

---

## 阶段二：说书人提示词前缀稳定性对齐

- **文件**：`packages/llm/src/storyteller/prompts/prompt.ts`、`packages/llm/src/storyteller/prompts/system.ts`
- **改动**：
  - 核查 `compactContextForPrompt` 输出的顶层字段顺序，将相对稳定的上下文与只追加历史（`script`、`setup`、`history` 等）排在易变字段（`players`、`day`、`phase`、`ongoingChoices` 等）之前。
  - 保持 `MAX_STORYTELLER_PROMPT_CHARS` 预算与截断逻辑不变。

---

## 阶段三：单元测试与前缀不变量保护

### 3.1 新增前缀缓存不变量测试
- **文件**：`packages/llm/test/player-prompts.test.ts`、`packages/llm/test/context-history.test.ts`
- **新增断言**：
  1. **跨玩家共享前缀断言**：同一局面下，善良玩家（如 `librarian`）与邪恶玩家（如 `imp`）生成的 `messages[0].content` **完全逐字节相等**；且 `messages[1].content` 截至 `publicLog` 结束位置的前缀 **完全逐字节相等**（不受各自 `privateLog`、`information`、`actions`、`role` 影响）。
  2. **Append-Only 前缀稳定性断言**：向 `log` 末尾追加一条新公聊后，新旧 `messages[1].content` 在 `publicLog` 之前及旧公开条目部分的公共前缀保持不变。
  3. **`repair` 极高前缀重合断言**：同一回合 `initial` 与 `repair` 两条请求的 `messages[1].content` 除最末尾 `repair` 字段外完全一致。
  4. **私聊/邪恶频道隔离断言**：`privateLog` 仅包含 `direct` / `evil` 聊天，绝不泄露进 `publicLog`。

### 3.2 同步现有测试与质量夹具
- **文件**：
  - `packages/llm/test/player-prompts.test.ts`
  - `packages/llm/test/llm-player.test.ts`
  - `packages/llm/test/prompts.test.ts`
  - `apps/server/test/support/room-ai-quality-fixture.ts`（如依赖 `log` 类型）
- **验证命令**：
  - `pnpm typecheck`
  - `pnpm --filter @ticktale/llm exec vitest run --exclude test/quality-sampling.test.ts`
  - `pnpm --filter @ticktale/server test`（或定向执行 AI 玩家/说书人相关测试）

---

## 阶段四：离线前缀模拟 + 实机官方 DeepSeek 缓存命中率对比

### 4.1 离线前缀重合率模拟（零成本）
- 用脚本读取历史对局 `7cb545bc` 的真实请求序列，按新布局重组后统计理论最长公共前缀占比（单玩家连续 + 跨玩家池化），验证理论可命中前缀从 ~31% 跃升至 **75%–85%+**。

### 4.2 官方 DeepSeek API 实机验证
- 跑一局完整测试（或本地无头多轮回放），从 `llm_request_records` 统计：
  - 整局 `cachedInputTokens / inputTokens`（目标 **≥ 70%**，相比基线 35.0% 翻倍以上）；
  - 分任务命中率（`public-chat`、`vote`、`nomination`、`ai-private-chat`、`ability`）；
  - `parseStatus` 成功率无回归。

---

## 验收标准

1. `pnpm typecheck` 全工作区通过；`@ticktale/llm` 与相关服务端测试全部通过。
2. 跨善/恶玩家 `system` 100% 字节一致、`user` 截至 `publicLog` 100% 字节一致、`repair` 除末尾外 100% 字节一致，均有自动化单元测试锁死。
3. 实测官方 DeepSeek 对局整体缓存命中率由 35.0% 显著提升至 **70%+**，且无解析率或对局质量退化。
