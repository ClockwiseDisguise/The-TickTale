# AI 玩家四期执行计划（plan4：去戏精化 × 硬账逻辑推进 × 激活邪恶发言）

本计划对应 [四期改进方案（design4）](design4.md)。**Track A（全套提示词与 7 张现代桌游人设卡）与 Track B（未发声席位优先轮转、伪装可选资料、角色锚点唤醒与时限调整）均已实现，代码与文案验证记录见第 4 节。**

---

## 1. Track A（硬文本与人设端 — 已由 AI 完成）

- [x] `packages/llm/content/player/common.md`：落地全剧本通用的“三本硬账”（`standardSetup` 阵容配比账、`scriptRoles` 生死与能力时序账、证词互斥与干扰分支账），确立“清晰逻辑与实质意图绝对优先于语气修饰”。
- [x] `packages/llm/content/player/alignments/good.md`：强化好人交叉核对硬账、用提名与处决检验对跳/矛盾、避免无意义空转。
- [x] `packages/llm/content/player/alignments/evil.md`：引导邪恶及早在内部建立 `strategy.bluff` 伪装底本（`planned`），但不强求首日立刻公开裸跳——按所选善良身份的正常节奏决定先藏牌还是亮牌，同时在公聊像正常好人一样自然开口盘账带方向，避免全程闭麦隐身。
- [x] `packages/llm/content/player/output.md`：将 `update` 强化为“开口前的硬账推演草稿”（先在 `memory` 记录矛盾依据、在 `strategy.note` 明确本轮要解决的冲突与推进目标，再生成 `answer`），明确邪恶 `bluff` 字段的简洁填法，压低人设修饰比重。
- [x] `packages/llm/content/player/tasks/speech.md`、`nominate.md`、`vote.md`：废除端水和稀泥式发言，要求公聊每次开口必落地实质干货（报线索或给合理藏牌定位 / 拆具体矛盾 / 点名排坑或给今日上台处决人选），僵局时导向“上票处决平账”，并引导未发言的邪恶玩家即便暂不跳身份也自然开口参与盘逻辑。
- [x] `packages/llm/content/player/manifest.json`：保持 `protocolVersion: "player-turn-v4"`，递增 `contentVersion` 至 `player-2026-11-26.3`。
- [x] `packages/content/personas/*.json`（全部 7 张）+ `packages/content/manifest.json`（递增至 `content-2026-11-26.5`）：全面洗掉半文言、傲娇腔、卖萌黑话、哭腔结巴与茶艺套话，重塑为 7 种清晰好读的现代桌游玩家风格，并将全部 28 条 `rewrites` 替换为高信息密度的抓矛盾与推轮次示范。

---

## 2. Track B（代码端 — 交付给开发者的精确修改清单）

### Task B4-1：优先调度本白天尚未实际公聊发声的席位
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`（及 `room-ai-delivery.test.ts`）
- **实施步骤**：
  1. 在 `createRoomAiDelivery` 中新增 `spokenToday = new Set<string>()`，随 `day !== ambientDay` 重置为空，并在 `onComplete` 收到公聊 `event.kind === 'speech-ready'` 时执行 `spokenToday.add(event.playerId)`。
  2. 修改 `chooseSpeaker(candidates)`：若 `candidates` 中存在 `!spokenToday.has(entry.seat.actor.id)` 的席位，优先在这些“今日尚未实际开口”的候选中按 `lastAttempt` 最早者随机决胜；仅当候选席今日均已发过声时，才在全体候选中按 `lastAttempt` 轮转。确保开局 `silent` 一次的邪恶席位不会整天掉队。

### Task B4-2：放宽新建 `strategy.bluff` 的 `exit` 必填门槛并放宽可选回合超时
- **涉及文件**：
  - `packages/llm/src/player/state.ts`、`packages/llm/src/player/contract.ts`（及 `player-state.test.ts`、`player-contract.test.ts`）
  - `packages/llm/content/player/output.md`、`packages/llm/content/player/repair.md`（若放宽契约后可同步简化说明）
  - `apps/server/src/application/ai-player/config/timing.json`
- **实施步骤**：
  1. 在 `state.ts` 的 `requireCompleteBluff` 与 `contract.ts` 的 `patchSchema` 中，将新建或更换 `bluff.roleId` 时的必填字段精简为 `['roleId', 'why', 'stage']`，使 `exit` 与 `reading` 成为可选字段（好人挡刀假跳可按需填写 `exit`，邪恶整局伪装无需强填退水词），避免邪恶首轮建 `bluff` 因漏填 `exit` 触发校验失败重试。
  2. 将 `timing.json` 中的 `"optionalTurnDeadlineMs"` 从 `20000` 调整为 `28000`，避免深度推演或偶发 `repair` 重试因卡在 20 秒边界被静默丢弃。

### Task B4-3：为 AI 公聊发言补齐角色词硬锚点（`P1 role`）唤醒
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/speech-wake-router.ts`（及 `speech-wake-router.test.ts`）
- **实施步骤**：
  1. 修改 `planSpeechWake` 第 86–88 行：当 `input.ai === true` 时，保持 `seats` 仅取 `input.mentions`，同时将 `roles` 改为 `anchors(input.text, roster).roles`（`bypassCooldown` 仍保持 `!input.ai` 即 `false`），使公聊中围绕具体角色的推理质疑与对跳能正常唤醒持有或伪装该角色的席位回应。

---

## 3. 验收标准

1. `pnpm --filter @ticktale/server content:check`、`pnpm typecheck`、`pnpm test` 全部通过；
2. 实测对局中，邪恶阵营首日即积极落定伪装身份开口参与盘账与带节奏，不再整场闭麦；
3. 公聊文本清爽直白、一眼可读，每轮发言均包含具体的信息核对、配比/生死/证词矛盾拆解或明确的提名处决推进建议，不再出现戏精口癖刷屏与和稀泥废话。

---

## 4. 执行与验证记录（2026-11-26）

- [x] **B4-1**：只在本白天公聊组实际完成发言时记录已发声席位，沉默、失败、私聊、邪恶群聊和旧日迟到回执不计入；优先在今日未发声候选中按尝试顺序轮转，跨日清空集合。严格遵循未发声席优先：若只剩一个未发声候选，其持续沉默时仍保留优先级，生成受既有请求配额约束。
- [x] **B4-2**：新建或换伪装只必填 `roleId`、`why`、`stage`；`reading`、`exit` 及预案字段可选。输入中的 `reading: null` 和 `exit: null` 按省略处理，同角色保留旧资料，换角色不继承旧资料。同步下一轮上下文快照、Schema、修复说明与类型；模拟传输验证最简伪装一次通过并能进入下一轮。可选回合时限设为 `28000` 毫秒，保留截止前 1 毫秒与恰到截止的边界测试。
- [x] **B4-3**：AI 公聊正文可产生角色词 P1，唤醒持有或伪装该角色的席位；座位 P0 仍仅来自结构化 `mentions`，AI 冷却豁免为 `false`，保留反向唤醒、阶段与受众检查。
- [x] **Track A 校正**：7 张卡、稳定 ID、气泡上限与 28 条改写示范均保留；修正把自报身份当作排除事实、把身份线索当作可靠读数的推理跳步。发送给模型的卡面字符串共 5959 → 3370 个 Unicode 码点，减少 **43.45%**。

初次代码验收在基于 `861fb9c`、仅包含四期变更的独立快照中完成，内容版本为 `content-2026-11-26.5` / `player-2026-11-26.3`，协议保持 `player-turn-v4`。共享工作区中的并行角色开发与其清单条目另行保留。

`pnpm content:check`、全仓 `pnpm typecheck` 通过；全部 10 个包的完整测试脚本按依赖顺序分组运行，共 **3757 项通过，1 项可选 Redis 集成测试跳过**。Web 最终复跑使用 `--maxWorkers=2 --minWorkers=1`，811 项通过；其类型检查另行通过。全量验收中暴露的既有导出测试未 mock/等待对象 URL 回收问题已在测试夹具内修正，并经红绿测试及独立审查，未修改 UI 业务代码。各代码任务及整体审查均通过。

未运行真人或真实模型对局，第 3 节第 2、3 项仍待现场联调验收。公开能力原文继续保留夜晚星号约定，由填入提示词前的投影层展开。

## 5. 分批交付与主线集成（2026-11-26）

主线在四期开发期间加入梦殒春宵实现。本次交付基于 `897f5e8` 重新构建集成快照，保留全部角色实现、打法卡和清单元数据；人设更新的实际发布版本递增为 **`content-2026-11-26.7`**，提示词版本保持 **`player-2026-11-26.3`**。

合并前核验补齐了已登记的本地角色别名：使用既有 `publicRoleNameAliases`，使“镜像双子”“诺 - 达鲺”与目录名称一样触发 P1。真人和 AI、真实角色和伪装角色路径均有回归，AI 座位仍只取结构化 `mentions`，冷却与反向唤醒保护保持有效。

提交分为五批：伪装契约与推理提示、人设卡与内容版本、公聊调度与回合时限、归档导出测试清理、设计与验收文档。35 个变更文件均属于四期实现及其验收，其他未提交的 UI 改动单独保留。

该集成快照再次通过 `pnpm content:check`、全仓类型检查与全部包的完整测试脚本：**3978 项通过、1 项可选 Redis 集成测试跳过**；其中 Web 848 项、服务器 564 项。测试使用独立锁定依赖，Web 工作进程限制为 2。真实模型对局和真人体感仍待现场验收。
