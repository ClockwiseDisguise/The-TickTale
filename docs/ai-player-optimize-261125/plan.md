# AI 玩家优化执行计划（硬文本端 × 代码端双轨分工）

本计划对应更新后的 [改进方案](design.md)，遵循以下核心原则：
1. **效果优先，解除旧字数枷锁**：所有系统规则、阵营指南、任务判据与 29 张角色打法卡不再受旧版短字数束缚，按高水准实战攻略标准编写。
2. **人设卡架构升级**：采用第二人称多维结构（`summary + traits + style + samples + avoid`），废除旧版诱发复读的 `{ when, say }` 触发键。
3. **分工明确**：**Track A（全部 51 个硬文本与清单资产文件）由 AI 一次性完成编写落地**；**Track B（代码端加载器适配 C0 与组装优化 C1–C4）交由其他开发者按接口契约接入**。

---

## 1. 双轨职责边界与衔接契约

| 维度 | Track A：硬文本端（本次由 AI 全部完成） | Track B：代码端（交由其他开发者完成） |
| --- | --- | --- |
| **负责文件** | `packages/llm/content/player/**`（14 份 `.md` + `manifest.json`）<br>`packages/content/personas/*.json`（7 份全新强原型人设卡，移除 4 份旧泛化卡）<br>`packages/content/role-strategies/*.md`（29 份按阵营拆分语义的策略卡）<br>`packages/content/manifest.json` | `packages/content/src/card-assets.ts`（C0：适配 8 字段新 `PersonaCard`）<br>`packages/llm/src/player/{prompts,contract,provider,types}.ts`（C0–C4）<br>`apps/server/src/application/ai-player/runtime/{player-content,room-ai-player-reference}.ts`（C2）<br>对应单测与 `docs/design/ai/prompt.md` |
| **精确衔接接口** | `personas/*.json` 严格输出 `{ id, name, summary, traits, style, stress, rewrites, avoid }` 八个键，清单为 `['cold-recorder', 'haughty-miss', 'lazy-slacker', 'old-letter', 'pink-elf', 'smiling-fox', 'timid-canary']`。 | 先落地 **Task B0** 更新 `card-assets.ts` 的 `readPersona` 与 `prompts.ts` 的 `persona` 投影，并同步测试中的卡片 ID 列表，即可直接加载 Track A 全部资产并通过全仓测试。 |

> [!IMPORTANT]
> 由于本次升级了 `packages/content/personas/*.json` 的字段架构并解除了旧的 `60/70/30` 字数限制，在 Track B 完成 **Task B0（更新 `card-assets.ts` 与 `prompts.ts` 人设读取）** 之前，旧版 `card-assets.ts` 的旧字段断言会报错——这是预期的架构切换衔接点。而 `packages/llm/content/player/**` 与 `packages/content/role-strategies/*.md` 本身无旧字数硬限，随时可加载。

---

## 2. Track A 执行步骤：硬文本全量编写（AI 本次执行）

### Step 1：同步方案与执行计划文档
- [x] 更新 `docs/ai-player-optimize-261125/design.md` 与 `docs/ai-player-optimize-261125/plan.md`，冻结新版 `PersonaCard` 接口定义与双轨任务清单。

### Step 2：重写核心系统提示与阵营契约文本（6 个文件）
- `packages/llm/content/player/common.md`：精简数据分组说明，补齐胜负条件、提名处决过半与改挂机制、亡者发言与唯一死亡票、盘世界方法论、事实四级分层、中英文与防破壁底线。
- `packages/llm/content/player/alignments/good.md`：早中残局三阶段打法、首日有效处决价值、持续位隐藏与抗刀位假跳/果断退水、公私聊分工。
- `packages/llm/content/player/alignments/evil.md`：开局核对恶魔伪装与队友错位立身份、按机制编造逐夜读数、主动构建替代恶魔世界、防抱团绑定与卖队友/自刀传位。
- `packages/llm/content/player/alignments/unknown.md`：未知认知阵营下的试探、核对与弹性留白。
- `packages/llm/content/player/output.md`：`memory -> strategy -> answer` 三步推理链、全枚举中文战术映射、内部笔记客观精炼要求（废除笔记练声）、新版 `persona` 骨肉分离与禁复读准则。
- `packages/llm/content/player/repair.md`：6 条高频结构校验失败精准自检项。

### Step 3：重写全部 8 个回合任务提示文本 + 提示清单（9 个文件）
- `packages/llm/content/player/tasks/speech.md`：沉默优先判据、`opening / proactive / defense / reply` × `public / direct` 场景化打法、反“AI 会议总结腔”与语义三要素清晰法则。
- `packages/llm/content/player/tasks/nominate.md`：空台 vs 改挂计算、善良防空过/验贞洁者/避圣徒、邪恶控台/跳过策略。
- `packages/llm/content/player/tasks/vote.md`：`threshold` 与 `ballots` 关键票判断、亡者唯一死亡票留存纪律、管家锁与圣徒禁投、邪恶分票、`canRaise` / `useDeadVote` 规则。
- `packages/llm/content/player/tasks/{choose-players,ability,choose-role,choose-alignment,confirm}.md`：各类型技能与选择任务的实战目标优先级指导。
- `packages/llm/content/player/manifest.json`：递增 `contentVersion`。

### Step 4：按新架构打造 7 张强原型人设卡并清理旧卡（7 个文件）
- 移除旧泛性格卡 `soft-hearted`、`sharp-tongued`、`schemer`、`stubborn`，创建并重写 `packages/content/personas/{pink-elf,haughty-miss,lazy-slacker,cold-recorder,timid-canary,smiling-fox,old-letter}.json`：
  - 统一采用 `{ id, name, summary, traits, style, stress, rewrites, avoid }` 八字段结构；
  - 内置词库隔离（非 `cold-recorder` 禁用通用复盘黑话）、4 组 `plain -> say` 对照改写示范与 `stress` 高压应激反应。

### Step 5：按阵营拆分语义重写全部 29 张角色策略卡 + 内容清单（30 个文件）
- 22 张善良角色卡（镇民 + 外来者）采用 `【本席真牌打法】+【常见误判防坑】+【假跳冒充此牌】`；
- 6 张邪恶角色卡（爪牙 + 恶魔）采用 `【本席真牌打法】+【暴露风险防坑】+【披皮选卡建议】`；
- `unknown.md` 采用 `【未知阶段应对】+【风险防坑】`；
- 更新 `packages/content/manifest.json` 的 `version` 与 7 张 `personas` 清单。

### Step 6：硬文本完整性与格式自检
- 运行脚本校验：
  1. `loadPlayerPromptText()` 正常加载全部 14 份提示文件并生成新 `promptDigest`；
  2. 全部 7 份 `personas/*.json` JSON 语法合法、无孤立残留旧文件、`rewrites[].say` 无硬编码座号；
  3. 全部 29 份 `role-strategies/*.md` 段落标题与阵营严格匹配、角色全覆盖。

---

## 3. Track B 执行步骤：代码端交付清单（供其他开发者执行）

代码端同学接手后，重点完成 **Task B0**（若 B1–B4 已提前合入，则仅需补齐 B0 即可全仓绿灯）：

### Task B0（必选，打通新版 8 字段 `PersonaCard` 与 7 卡清单）
1. 修改 `packages/content/src/card-assets.ts`：
   - 更新 `PersonaCard` 类型为：
     ```ts
     export interface PersonaRewrite {
       readonly plain: string;
       readonly say: string;
     }

     export interface PersonaCard {
       readonly id: string;
       readonly name: string;
       readonly summary: string;
       readonly traits: readonly string[];
       readonly style: readonly string[];
       readonly stress: string;
       readonly rewrites: readonly PersonaRewrite[];
       readonly avoid: readonly string[];
     }
     ```
   - 更新 `personaFields = ['id', 'name', 'summary', 'traits', 'style', 'stress', 'rewrites', 'avoid'] as const` 与 `readPersona`：校验 `summary`、`stress` 为非空字符串（如 `≤ 300` 码点），`traits`（2–5 条）、`style`（2–5 条）、`avoid`（2–4 条）为非空字符串数组，`rewrites`（2–6 条）每项仅含非空 `plain` 与 `say` 且 `!/\d+\s*号/.test(say)`，递归 `Object.freeze`。
2. 修改 `packages/llm/src/player/prompts.ts`：
   - **推荐方案**：在 `buildFixedPrompt` 入参增加 `personaId: string`（从 `context.persona.cardId` 传入，并在 `provider.ts` 缓存键保留），将人设卡渲染为第二人称 Markdown 拼入 `system`，`user.persona` 仅传 `{ mood: persona.mood }`；
   - **或最小改动方案**：保持 `buildFixedPrompt` 签名不变，在 `buildPlayerMessages` 中将 `user.persona` 投影为 `{ summary: card.summary, traits: card.traits, style: card.style, stress: card.stress, rewrites: card.rewrites, avoid: card.avoid, mood: persona.mood }`。
3. 同步更新测试 fixture 与卡片列表断言：
   - `packages/content/test/cards.test.ts`：更新期望的 `personas.cards` 键列表为 `['cold-recorder', 'haughty-miss', 'lazy-slacker', 'old-letter', 'pink-elf', 'smiling-fox', 'timid-canary']` 及字段断言；
   - `packages/content/test/card-assets.test.ts`：将测试中引用的 `personas/soft-hearted.json` 改为现存卡片（如 `personas/old-letter.json`），并同步新字段校验用例；
   - `apps/server/test/ai-player/player-content.test.ts`（字段名断言）；
   - `packages/llm/test/player-fixtures.ts`、`packages/llm/test/player-prompts.test.ts`、`packages/llm/test/llm-player.test.ts`。
4. 运行 `pnpm content:check`、`pnpm typecheck`、`pnpm test` 确认全仓通过。

### Task B1：`contract.ts` Schema 瘦身
- 按 [方案 C1](design.md#c1-瘦身-usercontract移除-28allof-膨胀并复用-defs) 抽取 `$defs`（`confidence`、`seat`、`seatKey`、`roleId`）并移除 `candidates.allOf` 28 项展开；更新 `player-contract.test.ts`。

### Task B2：`scriptRoles` 补回阵营类别 `category` 与标准配比
- 按 [方案 C2](design.md#c2-为-scriptroles-补回阵营类别-category-与标准人数配比) 在 `PublicRoleCard` 透传 `category` 并提供 5–15 人公开标准配比表；更新 `player-prompts.test.ts` 与 `apps/server/test/ai-player/player-content.test.ts`。

### Task B3：`system` 消息章节标题化
- 按 [方案 C3](design.md#c3-system-消息结构化分节) 为 `buildFixedPrompt` 各模块加上 Markdown 二级标题；更新 `player-prompts.test.ts`。

### Task B4：格式重试透传脱敏 `repairReason`
- 按 [方案 C4](design.md#c4-格式重试repair透传脱敏后的具体结构错误原因) 在 `provider.ts` 捕获 `JSON.parse` / `parseTurnOutput` 错误原因并传入 `buildPlayerMessages`；在 `llm-player.test.ts` 补齐单测。

---

## 4. 最终联调验收标准

1. **工程门禁**：`pnpm content:check`、`pnpm typecheck`、`pnpm test`、`pnpm build` 全部通过。
2. **五席真模型实测对比**：
   - 聊天记录中 **0 次照搬** `personas/*.json` 中的 `samples` 原句；
   - 6 张人设卡在公私聊中的句长、起收习惯、反问/递话姿态区分鲜明，且关键座号、读数与投票立场 100% 清晰可辨；
   - 邪恶方首日建立合理 `bluff` 并产出符合角色机制的假读数，善良挡刀位遇对跳可自然退水，亡者不再于首日随意浪费死亡票；
   - 单轮 `user` 未缓存字符数显著降低，二次格式修复成功率提升。
