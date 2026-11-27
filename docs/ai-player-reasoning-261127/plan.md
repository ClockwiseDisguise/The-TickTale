# AI 玩家深层推理重构分阶段执行计划（plan）

本计划对应 [深层推理重构设计规范（design.md）](design.md) 与 [黄金残局评测与自动优化器（benchmark-and-optimizer.md）](benchmark-and-optimizer.md)。

为确保稳扎稳打、每一步都有客观分数验证，全流程划分为 **3 个递进阶段**：**先用最小代价在离线靶场亲眼验证“双回路 + 白话推演单”的智商飞跃（Phase 0），再切换 `@ticktale/llm` 核心协议（Phase 1），最后接入服务端房间共享纪要与机械节拍调度（Phase 2）。**

---

## Phase 0：搭建黄金残局评测靶场与双回路原型对比（最优先破局步）

> **目标**：不动线上房间状态机，先用 24 道经典残局跑通“现行单层无思考基线” vs “慢思考白话推演单 + 快表达双回路原型”的同台打分对比，用实打实的残局推理输出验证效果与单次 Token 成本。

### Task P0-1：构建 24 道跨剧本黄金残局数据集
- **涉及路径**：`packages/llm/test/player-quality/reasoning-bench/`（新建：`train-cases.json` 16 题 + `holdout-cases.json` 8 题 + `types.ts`）
- **实施要点**：
  1. 覆盖 6 大维度（配比超编与暗酒鬼、多源交集锁凶与对跳、首夜时序防伪与 0 死/多死成因、特殊登记与中毒弹性、高危神职首日防机制自曝、邪恶顺水推舟与亡者演戏），横跨暗流涌动、黯月初升、梦殒春宵三套角色池；
  2. 每道题包含标准授权输入快照、标准决策集、禁漏机制词表及 3～4 条黄金逻辑得分点（Gold Keypoints）。

### Task P0-2：实现双层自动评分器与双回路原型运行器
- **涉及路径**：`packages/llm/test/player-quality/reasoning-bench/runner.ts`、`judge.ts`、`optimize.ts`
- **实施要点**：
  1. 实现 Rule Rubric（决策命中、防机制自曝、防公私聊串台、字数与双泡合规）+ LLM Judge Rubric 自动评分汇总输出；
  2. 实现双回路原型调用（Step 1 开启 `thinking` 生成带 `[公聊/私聊/推演]` 标记的纯文本 `workingSheet`；Step 2 关闭 `thinking` 结合 `myPastStatements` 与 `persona` 秒出 `answer`），与当前线上单层协议同场跑分对比；
  3. 提供离线自动优化命令，在 16 道训练集上自动迭代慢思考提示词并在 8 道留出集上验分。

---

## Phase 1：升级 `@ticktale/llm` 至 `player-turn-v5` 快慢双回路内核

> **目标**：将经 Phase 0 验证定型的“机械事实底座 + 白话推演单 + 快响应行动”正式固化为 `@ticktale/llm` 的唯一玩家协议。

### Task P1-1：重构认知状态与契约为 `PlayerCognitiveState`（去枚举表单化）
- **涉及文件**：
  - `packages/llm/src/player/types.ts`、`state.ts`、`contract.ts`
  - `packages/llm/content/player/`（新增 `think.md` / `public-digest.md`，精简 `output.md` 与任务提示词，递增至 `player-turn-v5`）
- **实施要点**：
  1. 将原 `memory（ownInfoTrust / suspicion / realRole / links）+ strategy（stance / disclose / bluff / push / note）` 统一收敛为极简 `PlayerCognitiveState`：`{ workingSheet: string, bluffRoleId: string | null, focusSeats: readonly number[], mood, sheetCursor: number }`；
  2. `LlmPlayer` 提供清晰职责入口：
     - `summarizePublicBoard?(input, call)`：生成房间级共享《公开盘面客观纪要》（`<= 400` 字纯文本）；
     - `think(context, call)`：开启 `thinking`（可配独立 `reasoner` 模型/温度），基于原始记录重算本席 `workingSheet`、`bluffRoleId` 与 `focusSeats`；
     - `speak(context, task, call)` / `decide(context, task, call)`：关闭 `thinking`（可配轻量高速 `actor` 模型），直接依据现成 `workingSheet` + `myPastStatements` + 增量对话秒出 `{ say, mentions? } | { silent: true }` 或 `{ reason, answer }`。

### Task P1-2：前缀缓存对齐拼装与机械事实摘录器
- **涉及文件**：
  - `packages/llm/src/player/prompts.ts`、`history.ts`
  - `packages/llm/src/client/chat-completion.ts`
- **实施要点**：
  1. 重排 `user` 消息顺序：将只追加不改动的历史块固定在最前，将动态 `self`、`publicTimeline`（公开生死/提名/票型表）、`myPastStatements`（本席历史原话纯机械过滤）与 `workingSheet` 置于尾部，最大化 Prefix Cache 命中率；
  2. 支持按调用级别显式传入 `thinking: 'enabled' | 'disabled'`（慢思考强制开启或遵循推理模型默认，快行动强制 `'disabled'`），并修正 `chat-completion.ts` 中输入 Token 预估系数（避免转义字符 1:1 虚高打穿预算）。

---

## Phase 2：接入服务端房间运行时与共享盘面纪要调度

> **目标**：在 `apps/server` 完成房间级 7 合 1 公开纪要缓存、席位按机械节拍异步刷新推演单，以及唤醒路由对接。

### Task B2-1：房间级 `PublicBoardDigest` 共享缓存与机械节拍器
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-runtime.ts`、`room-ai-delivery.ts`、`room-ai-players.ts`
  - `apps/server/src/application/ai-player/config/timing.json`、`player-timing.ts`
- **实施要点**：
  1. 在房间实例内维护单份公开视野纪要缓存 `{ text: string, atPublicSeq: number, day: number, inFlight?: Promise<void> }`，严格只喂入公开日志与公开聊天，在首日顺麦结束、公聊每满 `6` 条、切入提名阶段及次日天亮时触发单次异步更新；
  2. 为各 AI 席位接入机械脏标记（收到新 `information` / 新私聊 / 新 `publicDigest` / 关键决策前），在 `SeatTurns` 协调器内串行完成 `think` 状态提交后再放行后续 `speak / decide`，平时接话直接走 `1.5–3 秒` 快通道；
  3. 将 `speech-wake-router.ts` 的 P2 关注席位平滑切换为读取 `state.focusSeats`（替代原 `push.target` 与 `memory.links`），同步校准 `timing.json` 预算参数与管理后台双挡模型可选配置。

### Task B2-2：全仓测试迁移、文档归档与五席/八席端到端验收
- **涉及文件**：`packages/llm/test/**`、`apps/server/test/ai-player/**`、`docs/design/ai/**`
- **验收门槛**：
  1. `pnpm --filter @ticktale/server content:check`、`pnpm typecheck`、`pnpm test` 全绿；
  2. 24 道黄金残局盲测集总分较 `player-turn-v4` 单层基线取得代际提升，且机制自曝与公私聊串台硬否决项为 `0`；
  3. 实测 8 人完整对局：公聊响应流畅（`1.5–3s` 生成）、单局真实 Token 费用下降 `50%+`，好人与邪恶均展现出围绕配比、生死、交集与干扰分支的多步深层博弈。
