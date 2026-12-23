# AI 行动卡与说书人裁决体系执行计划（plan）

本计划对应设计文档 [AI 行动卡与说书人裁决体系架构设计（design.md）](design.md)。

整体按 **目录重构与资产加载底座 → 玩家行动轨与安全兜底 → 说书人独立裁决体系 → 一期 TB 卡片编写 → 测试与一期验收 → 二期 BMR/SnV 全量补齐** 分为 6 个阶段。所有改造保持 Prompt Cache 前缀稳定、严格认知隔离与向后兼容。

---

## Phase 1：目录重构与资产加载底座

> **目标**：把 `packages/llm/content/` 重构为 `player/(shared|speech|action)` + `storyteller/` 并列目录，并在 `packages/content/` 扩展 `role-actions` 与 `storyteller-roles` 的 manifest 校验与加载器。

### Task P1-1：重构 `packages/llm/content/player/` 双轨目录与加载器
- **涉及文件**：
  - `packages/llm/content/player/manifest.json`
  - `packages/llm/content/player/shared/{common.md, repair.md, alignments/{good,evil,unknown}.md}`
  - `packages/llm/content/player/speech/{output.md, guide.md}`
  - `packages/llm/content/player/action/{output.md, common-rules.md, nominate.md, vote.md, choose-players.md, choose-role.md, choose-alignment.md, ability.md, confirm.md}`
  - `packages/llm/src/player/content.ts`
  - `packages/llm/src/player/prompts.ts`
- **实施要点**：
  1. 拆分原 `common.md` / `output.md` / `tasks/*`：
     - `shared/common.md` 仅保留跨任务共享的规则、三本硬账、中英分离底线（把纯发言话术移入 `speech/`）；
     - `speech/output.md` + `speech/guide.md` 承接原发言态 `output.md` 与 `tasks/speech.md`；
     - `action/output.md` + `action/common-rules.md` 承接行动态极简输出规范（不重写整段 `notebook`）与行动通用红线（队友禁误伤、生死核对、防自查/自杀）；
     - `action/*.md` 承接各行动任务通用框架；
  2. 更新 `player/manifest.json` 路径映射与 `contentVersion`，更新 `loadPlayerPromptText()` 返回分轨结构（`shared` / `speech` / `action`），维持严格路径防越权校验与 `digest` 哈希计算；
  3. 同步更新 `PlayerPromptText` 类型定义，保证所有引用点编译通过。

### Task P1-2：建立 `packages/llm/content/storyteller/` 独立目录与加载器
- **涉及文件**：
  - `packages/llm/content/storyteller/manifest.json`
  - `packages/llm/content/storyteller/{system.md, repair.md}`
  - `packages/llm/content/storyteller/scenarios/{bluffs.md, fake-info.md, registration.md, choose-player.md, madness.md, special-info.md}`
  - `packages/llm/src/storyteller/content.ts`（新增）
  - `packages/llm/src/storyteller/prompts/system.ts`
  - `packages/llm/package.json`（确认打包/导出包含 `content/storyteller`）
- **实施要点**：
  1. 将 `system.ts` 中硬编码的 `STORYTELLER_SYSTEM_PROMPT` 迁入 `packages/llm/content/storyteller/system.md`（保持语义完整、静态稳定以复用缓存）；
  2. 编写 6 张场景裁决指引卡（`scenarios/*.md`），覆盖恶魔三伪装、醉毒假信息、间谍/陌客登记、任意选人、疯狂判定、博学者/艺术家高自由度信息；
  3. 仿照 `packages/llm/src/player/content.ts` 实现 `loadStorytellerPromptText()`，校验 `manifest.json` 并产出只读快照与 `digest`；
  4. `system.ts` 保留导出兼容（默认回退或同步读取 `system.md`），避免破坏既有单测。

### Task P1-3：扩展 `packages/content/` 支持 `role-actions/` 与 `storyteller-roles/`
- **涉及文件**：
  - `packages/content/manifest.json`
  - `packages/content/src/assets.mjs` & `packages/content/src/assets.d.mts`
  - `packages/content/src/card-assets.ts`
  - `packages/content/src/role-actions.ts`（新增）
  - `packages/content/src/storyteller-roles.ts`（新增）
  - `packages/content/package.json`（导出 `./role-actions` 与 `./storyteller-roles`）
- **实施要点**：
  1. 在 `packages/content/manifest.json` 中新增 `roleActions: string[]` 与 `storytellerRoles: string[]` 索引字段；
  2. 扩展 `card-assets.ts` 的 `loadContentCards()`：
     - 校验 `roleActions` 与 `storytellerRoles` 中每个 ID 格式合法、无重复、均存在于注册角色集且对应 `.md` 文件非空；
     - 允许两者为注册角色的子集（被动角色无需强行建卡）；
     - 将两类新卡片内容哈希统一纳入 `digest`，使卡片变更自动反映在 `llm_request_records.content_digest`；
  3. 新增 `loadRoleActions()` 与 `loadStorytellerRoles()`，返回标准 `CardSnapshot<string>`；
  4. 同步更新 `apps/server/src/application/ai-player/runtime/player-content.ts` 的 `loadRoomPlayerContent()`，将 `roleActions` 纳入 `PlayerContent` 快照。

---

## Phase 2：玩家行动轨改造与安全兜底

> **目标**：让玩家角色行动在上下文、契约、推理策略与失败兜底四个环节全部脱离“发言壳子”，从根源消灭恶魔刀爪牙、占卜师查自己和写笔记崩 JSON 问题。

### Task P2-1：实现结构化候选标注 `candidateHints`（严格认知隔离）
- **涉及文件**：
  - `packages/llm/src/player/prompts.ts`
  - `packages/llm/src/player/types.ts`
  - `packages/llm/src/player/history.ts`（如复用历史解析辅助）
- **实施要点**：
  1. 新增纯函数 `buildActionCandidateHints(context: PlayerContext, task: PlayerActionTask): ActionCandidateHint[]`：
     - 从 `context.self.table` 提取每个候选座位的 `alive` 与 `isSelf`；
     - 仅从 `context.information`（本席已收到的正式信息，如首夜认爪牙/认恶魔条目）提取 `knownTeammate: 'demon' | 'minion'`，**绝不越权读取任何外部魔典数据**；
     - 从 `context.actions` 提取本席此前对该座位发动能力的夜次列表 `priorTargetDays`；
  2. 对 `choosePlayers` 以及包含目标座位的 `ability` 任务，将 `candidateHints` 附加到 `user` JSON 的 `task` 对象中。

### Task P2-2：实现玩家 `speech` / `action` 输入载荷分流与契约收敛
- **涉及文件**：
  - `packages/llm/src/player/prompts.ts`
  - `packages/llm/src/player/contract.ts`
  - `packages/llm/src/player/provider.ts`
- **实施要点**：
  1. **保护 `system` 前缀**：`buildFixedPrompt` 只拼装 `shared/common.md`、`shared/alignments/*.md` 与 `scriptRoles`，保证同一席位跨任务共享前缀缓存；
  2. **`user` 载荷分轨拼装**（`buildPlayerMessages`）：
     - `speech` 轨：注入 `speech/output.md`、`speech/guide.md`、完整 `persona`、`myPastStatements` 与 `roleStrategies`（`own` + `bluff`）；
     - `action` 轨：注入 `action/output.md`、`action/common-rules.md`、对应 `action/<kind>.md`、当前认知角色的 `roleActions.cards[self.role]`（如有）、`candidateHints`，并**裁剪** `persona.maxBubbles` / `style` / `rewrites` / `avoid` 等纯话术字段；
  3. **契约收敛**（`contract.ts`）：
     - `patchSchema` 对行动任务（`vote` / `nominate` / `choosePlayers` / `chooseRole` / `chooseAlignment` / `ability`）移除 `memory` 键，防止模型整段重写 `notebook` 引发 JSON 语法错误；保留轻量 `strategy`（含 `note` / `push`）与 `persona.mood`，且允许 `update: {}`；
  4. **推理分级**（`provider.ts`）：
     - `vote` / `nominate`：默认关闭 `thinking`、`maxTokens = 512`（与 `ai-nomination-vote-261130` 方案一致）；
     - `choosePlayers` / `chooseRole` / `chooseAlignment` / `ability`：保留凭据配置的适度推理能力，不强制关闭 `thinking`。

### Task P2-3：升级 `defaultAnswer` 为安全启发式兜底 `safeDefaultAnswer`
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-actions.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-players.ts`
- **实施要点**：
  1. 扩展 `defaultAnswer(task, context?)`（或新增 `safeDefaultAnswer`），接收当前席位角色、已知队友集合、`self.seat`、存活座位集、上夜已选目标集与 `random` 函数；
  2. 按角色行动语义分类过滤候选：
     - **邪恶击杀/投毒**：优先剔除 `self.seat`、`knownTeammates`、已死亡座位；若过滤后人数不足 `min` 再逐级放宽（先放宽死人，最后才放宽队友/自身）；
     - **好人查验**：优先剔除 `self.seat`、已死亡座位、上夜刚选过的座位；
     - **保护/辅助**：优先剔除 `self.seat`（若在候选内）、已死亡座位、上夜重复目标；
     - **可选白天技能（`allowSkip === true`）**：返回 `undefined`（放弃出手，不盲选）；
  3. 剩余合格候选中采用随机抽取（不再固定取 `slice(0, min)` 导致 1 号位永远背锅）；
  4. 在 `room-ai-players.ts` 的 `runDefault` 中传入本席 `facts()` 派生出的安全上下文。

---

## Phase 3：说书人独立裁决体系改造

> **目标**：给说书人提供结构化的“局势天平摘要”、按题型与角色动态挂载的导演准则，并消除无序候选的首位偏置。

### Task P3-1：注入 `balanceSummary`（局势天平摘要）
- **涉及文件**：
  - `packages/llm/src/storyteller/prompts/context.ts`
- **实施要点**：
  1. 在 `StorytellerPromptContext` 新增 `balanceSummary?: StorytellerBalanceSummary` 字段；
  2. 在 `buildStorytellerContext` 中基于 `snapshot.players` 与 `snapshot.journal` 纯函数派生：
     - `aliveTotal`、`aliveGood`、`aliveEvil`、`demonAlive`、`deadVotesRemaining`、`day`、`executedCount`、`finalThreeApproaching`（`aliveTotal <= 4`）；
  3. 在 `projectPromptContext` 白名单中透出 `balanceSummary`（且置于 `fitContext` 永不裁剪区）。

### Task P3-2：动态挂载场景卡与角色导演卡 + 无序候选打散
- **涉及文件**：
  - `packages/llm/src/storyteller/prompts/prompt.ts`
  - `packages/llm/src/storyteller/prompts/projection.ts`
  - `packages/llm/src/storyteller/provider.ts`
  - `apps/server/src/application/storyteller/room-llm-storyteller.ts`
- **实施要点**：
  1. **场景卡路由函数** `resolveStorytellerScenario(question)`：精确映射 `bluffs` / `fake-info` / `registration` / `choose-player` / `madness` / `special-info` 六类场景；
  2. **角色导演卡挂载**：在 `room-llm-storyteller.ts` 启动/构建上下文时加载 `loadStorytellerRoles()`，按 `question.roleId`（及 `registrationQuery.abilityRole`）匹配对应 `storyteller-roles/<id>.md`；
  3. **拼装至 `user` 消息**：在 `renderQuestionBlock` 中新增 `【裁决指引】` 区块，拼入命中的场景卡 + 角色导演卡；`system` 消息严格保持为静态 `storyteller/system.md`；
  4. **无序候选确定性打散**：在 `projection.ts` 中对 `choosePlayer.candidates`、`chooseRole.candidates`、`bluffs.roles` 基于 `sha256(gameId + day + roleId + prompt)` 做确定性洗牌，消除首位偏置且保证测试与重放可复现；
  5. **Trace 追踪**：将 `storyteller` 提示词的 `promptDigest` 与角色导演卡 `contentDigest` 透传给 `onTrace`，便于后台按版本对比效果。

---

## Phase 4：一期 TB 角色行动卡与说书人导演卡编写

> **目标**：先以暗流涌动（TB）全套跑通闭环验证，每张卡严格遵循字数与结构规范。

### Task P4-1：编写 TB 玩家行动卡（7 张）
- **涉及文件**：`packages/content/role-actions/`
  - `imp.md`（小恶魔：禁刀队友/死人、无爪牙禁自杀、目标优先级、自杀传位窗口）
  - `poisoner.md`（投毒者：禁毒恶魔/队友、优先持续信息位与关键自证位、配合白天假叙事）
  - `fortuneteller.md`（占卜师：禁查自己、一疑一净配对、复查排宿敌）
  - `monk.md`（僧侣：预判恶魔刀口、优先护暴露持续神职、避开死人）
  - `ravenkeeper.md`（守鸦人：死后查验优先锁最可疑恶魔候选或关键对跳焦点，禁查已死/自己）
  - `slayer.md`（猎手：零信息不盲开枪、结合存活风险与强恶魔线索果断出手）
  - `butler.md`（管家：选高可信度或投票立场清晰的好人作主人，避开已死或极高疑点座位）
- **规范校验**：每张卡 150–250 字，严格包含 `【硬红线】`、`【目标优先级】`、`【时机与特例】`、`【昼夜联动】` 4 段。

### Task P4-2：编写 TB 说书人导演卡（6 张）
- **涉及文件**：`packages/content/storyteller-roles/`
  - `imp.md`（小恶魔自刀传位人选：优先好人面高、存活空间大的爪牙，避免传给必死位或直接送局）
  - `fortuneteller.md`（红鲱鱼落点：选易活到中后期且有互动空间的善良位，避开首夜即自证/极易早死位）
  - `drunk.md`（酒鬼落点与假信息：合理、自洽、不一眼露馅，不连续极端碾压）
  - `recluse.md`（陌客登记：随 `balanceSummary` 调节天平，好人大优时制造迷雾，邪恶大优时留突破口）
  - `spy.md`（间谍登记与魔典：兼顾间谍潜伏价值与好人可反推线索）
  - `mayor.md`（镇长替死：避免直接白送邪恶胜利或瞬间铁锁恶魔，维持决赛日悬念）
- **规范校验**：每张卡 120–200 字，包含 `【裁决目标】`、`【局势天平策略】`、`【典型反例禁忌】` 3 段。

---

## Phase 5：测试补全与一期验收

### Task P5-1：单元测试与集成测试补全
- **涉及文件**：
  - `packages/content/test/card-assets.test.ts` & `cards.test.ts`：
    - 校验 `manifest.json` 新增的 `roleActions` / `storytellerRoles` 加载、非法 ID 拒绝、空文件拒绝、重复 ID 拒绝及 `digest` 变动；
  - `packages/llm/test/player-prompts.test.ts` & `player-contract.test.ts`：
    - 验证同一席位 `speech` 与 `action` 的 `system` 消息字节级一致（保缓存）；
    - 验证 `action` 轨裁剪纯话术字段、正确挂载 `role-actions/<role>.md` 与 `candidateHints`（含 `isSelf`、`knownTeammate`、`priorTargetDays`），且不越权读取未知角色；
    - 验证行动任务 `contract` 禁止 `update.memory`、`update: {}` 合法通过；
  - `packages/llm/test/prompts.test.ts` & `llm-storyteller.test.ts`：
    - 验证 `storyteller` 从 `content/storyteller/` 加载 `system.md` 与 6 张 `scenarios/*.md`，按题型准确路由挂载；
    - 验证 `balanceSummary` 计算准确且不被 `fitContext` 裁剪；
    - 验证无序候选确定性打散与可复现性；
  - `apps/server/test/ai-player/room-ai-actions.test.ts` & `room-ai-players.test.ts`：
    - 验证 `safeDefaultAnswer` 在恶魔/投毒者失败回退时绝不选自身、已知爪牙队友或死者；占卜师失败回退时绝不查自己；可选白天技能失败回退返回 `undefined`；
  - `apps/server/test/storyteller/room-llm-storyteller.test.ts`：
    - 验证按 `question.roleId` 挂载对应 `storyteller-roles/<id>.md` 并透传 `promptDigest`/`contentDigest`。

### Task P5-2：一期验收门槛
1. `pnpm typecheck` 与 `packages/content`、`packages/llm`、`apps/server` 测试全量通过；
2. 本地跑 2–3 局 TB 全 AI 对局，核查 `llm_request_records`：
   - 恶魔无故刀爪牙、投毒者毒恶魔/队友、占卜师查自己发生率 **0%**；
   - 玩家 `ability` / `choosePlayers` 的 `repair` 与解析失败率 **< 5%**；
   - 同席位跨发言/行动的 `cachedInputTokens / inputTokens` 维持 **≥ 65%**；
   - 说书人三伪装、红鲱鱼、醉毒假信息与登记裁决合情合理，无明显首位偏置。

---

## Phase 6：二期全量补齐（BMR & SnV）与策略卡收敛

> **目标**：在一期 TB 实测验证框架效果后，横向铺开剩余两个剧本并清理旧文案冗余。

1. **补齐 BMR 卡片**：
   - `role-actions/` 16 张：`zombuul`, `pukka`, `shabaloth`, `po`, `godfather`, `devilsadvocate`, `assassin`, `sailor`, `chambermaid`, `exorcist`, `innkeeper`, `gambler`, `gossip`, `courtier`, `professor`, `moonchild`；
   - `storyteller-roles/` 6 张：`lunatic`, `pacifist`, `tinker`, `sailor`, `innkeeper`, `goon`。
2. **补齐 SnV 卡片**：
   - `role-actions/` 17 张：`fanggu`, `vigormortis`, `no-dashii`, `vortox`, `witch`, `cerenovus`, `pithag`, `dreamer`, `snakecharmer`, `philosopher`, `savant`, `artist`, `juggler`, `sage`, `seamstress`, `barber`, `klutz`；
   - `storyteller-roles/` 6 张：`savant`, `artist`, `cerenovus`, `mutant`, `pithag`, `barber`。
3. **收敛 `role-strategies/` 冗余**：逐步清理现有 `role-strategies/*.md` 中与 `role-actions/*.md` 重复的夜间选人细则，让前者专注白天博弈、藏牌与披皮，彻底消除两处口径冲突。
