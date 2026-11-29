# AI 发言调度与节奏优化执行计划（plan）

本计划对应设计文档 [AI 发言调度与节奏优化设计方案（design.md）](design.md)。

整体按 **协议层 → 调度内核 → 运行时动态装配 → 前端开局设置（可选联动） → 测试与验收** 分为 5 个阶段，确保每一步都可独立验证、回归风险可控。

---

## Phase 1：`Setup` 协议与房间准备态支持 `aiSpeech`

> **目标**：打通 `room.setAiSpeech` 与 `setup.aiSpeech` 的协议校验、房间持久化与快照透传，保持对历史房间数据的向后兼容。

### Task P1-1：扩展 `@ticktale/protocol` 准备期协议
- **涉及文件**：
  - `packages/protocol/src/dto/preparation.ts`
  - `packages/protocol/src/rest/rooms.ts`
  - `packages/protocol/src/envelope.ts`
  - `packages/protocol/src/index.ts`（如有需要导出新类型）
- **实施要点**：
  1. 定义并导出 `aiSpeechPresetSchema`（`'brisk' | 'balanced' | 'relaxed'`）、`aiSpeechGapRangeSchema`（`minSeconds / maxSeconds`，范围 `[0.5, 30]`）与 `aiSpeechConfigSchema`；
  2. 将 `aiSpeech: aiSpeechConfigSchema` 加入 `setupSchema`（自动同步至 `configurationSchema`）；
  3. 在 `preparationRequestSchemas` 与 `envelope.ts` 同步注册 `'room.setAiSpeech'` 的请求/响应契约。

### Task P1-2：接入 `@ticktale/room` 与服务端应用路由
- **涉及文件**：
  - `packages/room/src/room-manager.ts` 及房间准备态/快照构建相关文件
  - `packages/communication/src/`（若准备期命令有类型分发）
  - `apps/server/src/application/create-application.ts`
- **实施要点**：
  1. 新建房间默认初始化 `aiSpeech: { preset: 'balanced' }`；旧存档或快照缺失该字段时自动回退默认值；
  2. 实现 `setAiSpeech(roomId, actorId, config)`，沿用 `setDeliveryDelay` 的权限与状态守卫（仅 `lobby` 阶段、房主可修改），修改后递增房间版本并广播；
  3. 在 `create-application.ts` 注册 `room.setAiSpeech` 路由处理。

---

## Phase 2：唤醒路由、轮转放宽与节奏/暂停重构

> **目标**：修复 AI 正文点名漏唤醒、彻底取消真人打字暂停、修正呼吸窗口计数、增加失败短退避与回执超时兜底。

### Task P2-1：AI 发言合并正文显式点名与 `mentions`
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/speech-wake-router.ts`
- **实施要点**：
  1. 修改 `planSpeechWake`：当 `input.ai === true` 时，合并 `input.mentions` 与 `anchors(input.text, roster).seats`（`mentions` 优先，按正文顺序追加去重，过滤不在场座号与自身）；
  2. 保留 `scheduleWakes` 中现有防霸麦规则，且命中锚点全部被过滤时不降级冷轮转（保持放弃本次接力）；
  3. 调整 `createSpeechWakeRouter` 默认防抖参数（`debounceMs = 1200`，`maxTypingDelayMs = 3000`），并移除 `flush` 中因 `typing === true` 延长等待的分支。

### Task P2-2：移除打字暂停、修正呼吸与单 AI 轮转、加回执兜底
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts`
  - `apps/server/src/application/ai-player/runtime/room-ai-delivery.ts`
  - `apps/server/src/application/ai-player/runtime/speech-timing.ts`
- **实施要点**：
  1. **移除打字暂停**：清理 `room-ai-speech-queue.ts` 中 `typingQuiet` 对 `paused()` 的阻塞，清理 `room-ai-delivery.ts` 中 `scheduleOpening` / `schedulePublic` / `collectWakes` 对 `queue.publicTyping()` 的阻塞检查；
  2. **修正呼吸机制**：`chainDepth` 仅在 `group.counted && !group.opening && event.lastSeq > newestHumanSeq` 时递增，达到 `timing.breatheChainLimit` 后使用 `timing.breatheGapMs` 设置 `breatheUntil`；
  3. **短退避与顺麦衔接**：
     - 自主公聊 `failed` / `silent` 使用 `timing.retryAmbientGapMs`（2–3.5s）设置 `nextAmbientAt`；
     - 首日 `openingQueue` 清空时设置短衔接窗口（`2.5–4s`）过渡到自由讨论；
  4. **单 AI 轮转兜底**：`chooseSpeaker` 在 `candidates.length === 1` 时不再因 `recentPublicTurns.at(-1)` 过滤掉唯一候选；
  5. **首泡延迟参数化**：`room-ai-speech-queue.ts` 改为读取 `timing.speechDelaysMs[trigger]`；
  6. **回执 `unknown` 超时兜底**：为长期无法确认回执的 `committing` 作业增加超时上限（如 30s），超时后安全释放 `publishing` 频道占用并触发告警回调。

---

## Phase 3：配置模型扩展与按 AI 人数动态预算装配

> **目标**：把三档舒缓节奏预设、动态预算公式和自定义范围钳位封装为纯函数，接入单局运行时。

### Task P3-1：升级 `timing.json` 与 `player-timing.ts`
- **涉及文件**：
  - `apps/server/src/application/ai-player/config/timing.json`
  - `apps/server/src/application/ai-player/runtime/player-timing.ts`
- **实施要点**：
  1. 更新 `timing.json` 为新的标准档（`balanced`）默认值，补充 `breatheGapMs`、`breatheChainLimit`、`retryAmbientGapMs`、`speechDelaysMs` 字段（移除或废弃 `typingPauseMs`）；
  2. 在 `player-timing.ts` 新增：
     - `AI_SPEECH_PRESETS`（`brisk` / `balanced` / `relaxed` 三档参数表）；
     - `resolveRoomPlayerTiming(baseTiming, aiSpeech, aiCount, explicitOverrides?)` 纯函数：
       - 先套用 `aiSpeech.preset` 节奏参数；
       - 再按 `aiCount` 计算动态预算与讨论额度（`ambientTurnsPerDay`、`optionalRequestsPerDay`、`optionalTokensPerDay`、`optionalConcurrentRequests`、`maxConcurrentRequests`、`directConversationsPerDay`、`directRequestsPerConversation = 3`）；
       - 若存在 `aiSpeech.publicGap` / `aiSpeech.ambientGap`，换算为毫秒并做安全钳位；
       - 最后保留宿主显式 `explicitOverrides` 优先级（确保测试注入可精准控制）。

### Task P3-2：接入 `room-ai-runtime.ts`
- **涉及文件**：
  - `apps/server/src/application/ai-player/runtime/room-ai-runtime.ts`
- **实施要点**：
  1. 在 `start()` 启动单局 AI 时，获取房间 `setup.aiSpeech` 与在座 AI 数量 `bots.length`；
  2. 调用 `resolveRoomPlayerTiming` 生成本局专属 `roomTiming`；
  3. 将 `roomTiming` 分别传入 `createRoomAiBudget(roomTiming)` 与 `createRoomAiPlayers({ ..., timing: roomTiming })`；
  4. 确认 `roomPlayerBundle` 如引用了 `timing` 内的非动态字段不受影响。

---

## Phase 4：前端开局配置面板联动（按需执行）

> **目标**：让房主在开局准备界面可直接切换 AI 发言节奏档位，并按需微调公聊间隔与冷场间隔。

### Task P4-1：房主准备设置 UI
- **涉及文件**：
  - `apps/web/src/features/game/adapter/createRemoteAdapter.ts`
  - `apps/web/src/` 下房间准备设置表单组件
- **实施要点**：
  1. 在远程适配器 `createRemoteAdapter.ts` 中新增 `setAiSpeech` 调用；
  2. 在准备设置 UI 增加“AI 发言节奏”分段选择器：紧凑 / 标准（默认）/ 舒缓；
  3. 增加可展开的高级设置：公聊间隔（最小/最大秒数）、冷场兜底间隔（最小/最大秒数），带前端范围校验并回显 `setup.aiSpeech`。

---

## Phase 5：测试补全与验收门槛

### Task P5-1：单元测试与集成测试更新
- **涉及文件**：
  - `packages/protocol/test/unified.test.ts`：`aiSpeechConfigSchema` 与 `room.setAiSpeech` 合法/越界/反序校验；
  - `packages/room/test/preparation-sync.test.ts` & `apps/server/test/rooms/initial-preparation.test.ts`：`setAiSpeech` 权限、大厅状态校验、默认值与旧快照回退；
  - `apps/web/test/game/remote-adapter.test.ts`（如实施 Phase 4）：`setAiSpeech` 适配器转发测试；
  - `apps/server/test/ai-player/**`：
    1. `speech-wake-router`：AI 正文含座号/中文座号/`@座号`/昵称时与 `mentions` 合并去重；保留防霸麦且全部被过滤时放弃接力；
    2. `room-ai-delivery` / `room-ai-speech-queue`：真人打字不再阻塞公聊与顺麦；呼吸窗口仅计纯 AI 发言；失败/沉默走短退避；单 AI 轮转不死锁；回执长期 `unknown` 超时释放频道锁；
    3. `player-timing` / `room-ai-budget`：三档预设解析、自定义区间钳位、按 1 / 6 / 10 名 AI 动态缩放预算与额度。

### 验收门槛
1. `pnpm typecheck` 与 `pnpm test` 全量通过（含 `protocol`、`room`、`server` 及如改动前端后的 `web` 测试）；
2. 人工/模拟 6～10 人白天对局观察：
   - AI 正文点名其他 AI 时能稳定触发接话，且不出现双人无限互点霸麦；
   - 真人持续在输入框打字时，AI 公聊与首日顺麦保持流畅不卡死；
   - 完整白天（含长自由讨论）不会因 50 次可选请求或 18 组额度提前彻底静音；
   - 切换 `brisk / balanced / relaxed` 及自定义间隔范围后，实际发言间隔与预期一致。
