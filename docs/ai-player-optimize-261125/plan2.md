# AI 玩家二期执行计划（plan2）

本计划对应重构后的 [二期改进方案（design2）](design2.md)。**Track A（硬文本端：去补丁化、去单一剧本偏置、多气泡人设升级）由 AI 完成落盘；Track B（代码端：提示词投影文本消歧、多气泡协议投递与方案 2A 调度唤醒）交由开发者按序实施。**

---

## 1. Track A（硬文本端 — 由 AI 执行）

### Batch A2-1：通用底层心法重写（`common.md` / `alignments/*.md` / `output.md` / `repair.md`）
- [ ] `packages/llm/content/player/common.md`：移除暗流涌动角色举例与星号解释补丁，确立“以本局 `scriptRoles` 字面描述为唯一规则依据 + 比对整体解释力动态推演 + 四层事实分离”的简洁底层框架。
- [ ] `packages/llm/content/player/alignments/{good,evil}.md`：移除特定剧本角色点名与死板经验口诀，提炼跨剧本通用的信息交换、处决权衡、掩护退路、伪装自洽与团队分合心法。
- [ ] `packages/llm/content/player/output.md` & `repair.md`：移除“每轮必做自检”“必填主备双世界模板”等机械束缚，保留清晰的枚举映射与活页认知更新引导，同步 `1..maxBubbles` 多气泡 `say` 数组与可选 `mentions` 契约说明。

### Batch A2-2：全剧本通用任务提示重写（`tasks/*.md` + `manifest.json`）
- [ ] `packages/llm/content/player/tasks/speech.md`：移除生硬的“三层必回命令”与“禁词黑名单”，改为“感知场上活话头 + 带着明确博弈意图交锋/周旋/留白沉默 + 自然分泡呼吸”，涵盖 `prosecute` 与 `defense` 庭审交锋。
- [ ] `packages/llm/content/player/tasks/{nominate,vote,choose-players,ability,choose-role}.md`：清除暗流涌动专属角色举例，改为面向任意剧本能力机制、特殊胜负条件与轮次票权价值的弹性决策指引。
- [ ] 递增 `packages/llm/content/player/manifest.json` 的 `contentVersion`。

### Batch A2-3：7 张人设卡多气泡与去剧本偏置打磨（`personas/*.json` + `manifest.json`）
- [ ] 保持 7 张强原型人设卡的 9 字段结构（含 `maxBubbles: 1 | 2 | 3` 与 `rewrites[].say: string[]`），将全部 `rewrites` 示范替换为**不绑定特定剧本角色机制**的通用圆桌交锋场景，杜绝跨剧本角色暗示。
- [ ] 递增 `packages/content/manifest.json` 的 `version`。

---

## 2. Track B（代码端 — 交付给开发者的实施清单）

### Task B2-0：角色能力文本消歧（`每个夜晚*` → 自然中文）
- **涉及文件**：`packages/llm/src/player/prompts.ts` 及对应单测。
- **改动说明**：在公开能力描述填入 AI 玩家提示词前，对投影副本增加一层转换：`"每个夜晚*"` 替换为 `"在每个除了首夜的其他夜晚"`，`"在夜晚*"` 替换为 `"在除了首夜的其他夜晚"`。保留 `packages/content/src/role-catalogue.ts`、`ROLE_CATALOGUE_VERSION` 和调用方原始角色卡不变，提示词正文无需添加符号解释。

### Task B2-1：9 字段 `PersonaCard` + 多气泡 `SpeechAnswer` 契约 + 完整连贯投递
- **涉及文件**：`packages/content/src/card-assets.ts`、`packages/llm/src/player/{types,chat,contract,prompts}.ts`、`apps/server/src/application/ai-player/runtime/{room-ai-speech-queue,room-ai-delivery}.ts` 及对应单测。
- **改动要点**：
  1. `card-assets.ts` 解析并冻结 `{ id, name, maxBubbles, summary, traits, style, stress, rewrites, avoid }`；
  2. `PlayerSpeechTrigger` 增加 `'prosecute'`；`SpeechAnswer` 升级为 `{ readonly say: readonly string[]; readonly mentions?: readonly number[] } | { readonly silent: true }`，`contract.ts` 按 `card.maxBubbles` 约束 `say` 的 `maxItems`；
  3. 队列投递：第 1 泡获接受即提交 `update`，只要仍在合法发言窗口内，后续气泡按 `500–900ms` 间隔**完整发完**，不因真人打字或插话截断尾泡。

### Task B2-2：公聊节奏提速、`silent` 零冷却顺延与提名庭审双拍
- **涉及文件**：`apps/server/src/application/ai-player/config/timing.json`、`speech-timing.ts`、`room-ai-delivery.ts`。
- **改动要点**：收紧 `ambientGapMs`（`4–8s`）与 `speechDelaysMs`（`0.5–2.2s`）；`silent` 不扣配额不进冷却立即顺延；移除 `!senderMember.ai` 封锁并加 `aiChainDepth`（上限 `3–4`）；`debate` 阶段先排 AI 提名者 `prosecute` 再排被提名者 `defense`。

### Task B2-3：方案 2A 唤醒路由器（硬锚点 + 无锚点冷热双路并发唤醒）
- **涉及文件**：新增 `apps/server/src/application/ai-player/runtime/speech-wake-router.ts`（含隔离单测）并接入 `room-ai-delivery.ts`。
- **改动要点**：真人连发 `1.5–2.0s` 防抖聚合；仅提取座号、在座昵称、静态角色词三类客观硬锚点（及 AI `mentions`）；命中硬锚点时豁免同席冷却按 `P0 > P1 > P2` 排队唤醒；无硬锚点时并发唤醒 **1 名近期活跃 AI 席（豁免冷却）+ 1 名最久未发言轮转 AI 席**。

---

## 3. 联调验收门禁

```powershell
pnpm content:check
pnpm typecheck
pnpm test
```

在《暗流涌动》《暗月初升》《梦殒春宵》不同剧本下分别跑抽样对局，确认无跨剧本角色串台、发言来回接话顺畅、人设分泡鲜明且战术动作灵活自然。
