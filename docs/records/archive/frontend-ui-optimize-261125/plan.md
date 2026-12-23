# 前端界面优化详尽执行计划（2026-11-26）

> **2026-11-27有效范围调整：** 用户已撤销本计划中所有通用UI改动（包括Toast恢复为计划前静默实现）。Phase 1、Phase 2的通用视觉与共享面板重构条目停止生效；Phase 3与Phase 4中手机专属界面继续保留，并将手机顶栏收紧为46px加安全区。必要的手机接口与后续独立日志/权限修复保留。下方原文及2026-11-26调整记录仅作历史存档；当前共享视觉以 `f5e48c8` 为基准，详见 [rollback-plan.md](rollback-plan.md)。

本执行计划严格对应 [《前端界面审美精修与移动端空间重构设计方案》](design.md)，按依赖关系拆解为 **4 个阶段（Phases）、共 14 个原子执行任务（Tasks）**。所有涉及的颜色、字号、间距、圆角、断点阈值、存储键名与动画时长均已提前锁定为精确数值，实施时可直接照表落地。

---

## 0. 全局锁定参数速查表（Single Source of Truth）

### 0.1 本地存储键与根属性契约
| 用途 | 存储位置與键名 | 允许值 | 默认值 | DOM 映射位置 |
| --- | --- | --- | --- | --- |
| 动效表现档位 | `localStorage['ticktale.motion-mode']` | `'subtle' \| 'dramatic'` | `'subtle'` | `<html data-motion="subtle\|dramatic">` |
| 座位默认列表阈值 | `apps/web/src/features/game/seats/seatView.ts` | `seatCount >= 13` | `null`（自动判断） | `.table-view--mobile-list` |

### 0.2 响应式断点唯一准则
| 断点区间 | 职责归属文件 | 布局模式 |
| --- | --- | --- |
| `min-width: 901px` | `styles/layouts/desktop/{auth,lobby,room,seats}.css` | 桌面双面板 `100dvh` 工作台（`1500px+` 宽屏放宽列比，`901–1150px` 紧凑双栏） |
| `max-width: 900px` | `styles/layouts/mobile/{auth,lobby,room,seats}.css` | 移动/窄屏 `100dvh` 单屏工作台 + 底部 5 栏导航（**清除文件内残留的 `1150px` 与重复 `540px` 死规则**） |
| `max-width: 600px` | 各 `mobile/*.css` 内单一收口块 + `styles/mobile.css` | 手机竖屏紧凑字号、单列剧本卡、大厅首屏横卡压缩 |
| `max-width: 359px` | 各 `mobile/*.css` 末尾最小保护块 | 座位网格降为 3 列、极端窄屏防溢出保护 |

---

## Phase 1：设计令牌收口、双档动效底座与通用组件精修（Tasks 1–4）

> **阶段目标**：不动页面大布局，先让全站色彩层次、边框光泽、统一字体行高节奏、平滑折叠组件、轻提示回执以及「克制灵动 / 戏剧沉浸」切换跑通。

### Task 1.1：重构 CSS 设计令牌与字体排版标尺
- **修改文件**：
  - `apps/web/src/styles/base.css`
  - `apps/web/src/styles/atmosphere.css`
  - `apps/web/src/features/game/game.css`
- **精确实施内容**：
  1. 在 `base.css` `:root` 中写入完整令牌：
     - 表面色：`--bg: #081726`、`--scene-top: #122f48`、`--scene-bottom: #05101b`、`--surface: #10263b`、`--surface-elevated: linear-gradient(180deg, rgba(21, 46, 70, 0.96), rgba(14, 32, 50, 0.98))`、`--surface-raised: #183852`、`--surface-hover: #204766`、`--surface-soft: #0a1a2b`、`--surface-recessed: rgba(6, 16, 28, 0.82)`、`--paper: #f7ebd4`、`--paper-gradient: linear-gradient(180deg, #faf0de 0%, #efe0c4 100%)`、`--token-surface: radial-gradient(circle at 35% 30%, #fffaf0 0%, #ead7b7 100%)`。
     - 边框色：`--line-subtle: rgba(142, 180, 206, 0.14)`、`--line: rgba(142, 180, 206, 0.22)`、`--line-strong: rgba(158, 194, 218, 0.34)`、`--line-gold-soft: rgba(236, 198, 122, 0.42)`、`--line-gold: #f0cd84`。
     - 强调与文字色：`--gold: #ecc272`、`--gold-bright: #ffe3a3`、`--accent: #ab3729`、`--accent-gradient: linear-gradient(180deg, #be4233 0%, #982e22 100%)`、`--accent-hover: linear-gradient(180deg, #cc4b3b 0%, #a83528 100%)`、`--danger-bg: linear-gradient(180deg, #7d2c32 0%, #632126 100%)`、`--text: #f7f1e5`、`--muted: #bfd0df`、`--subtle: #879fb5`、`--ink: #0d2638`、`--ink-muted: #2c4a5e`、`--blue: #94cdfa`、`--outsider: #98e6cc`、`--danger: #f7a19b`、`--success: #9ce5be`、`--warning: #f6cc7a`。
     - 圆角标尺：`--radius-xs: 4px`、`--radius-sm: 6px`、`--radius-md: 8px`、`--radius-lg: 10px`、`--radius-xl: 14px`。
     - 阴影标尺：写入 `--shadow-panel`、`--shadow-input`、`--shadow-btn-primary`、`--shadow-btn-secondary`、`--shadow-seat`、`--shadow-popover`、`--shadow-modal`、`--ring-focus`（精确值见 `design.md` 1.1.4 节）。
  2. 统一组件表面与动作规则：
     - `.button`：圆角统一 `var(--radius-sm)`（`6px`），字号 `0.875rem`（`14px`），字重 `500`，`line-height: 1.3`，桌面 `min-height: 40px; padding: 8px 16px`；`.button--primary` 统一使用 `background: var(--accent-gradient); border-color: rgba(255, 198, 182, 0.26); box-shadow: var(--shadow-btn-primary)`；
     - 移除 `atmosphere.css` 第 358–360 及 380 行将 `.modal` 内 `--accent` 改为亮金 `#ffd071` 的覆盖，使弹窗主确认按钮与页面主按钮保持一致的火漆暗红语义；
     - 输入框 `input / textarea / select`：圆角 `6px`，背景 `var(--surface-recessed)`，描边 `1px solid var(--line)`，阴影 `var(--shadow-input)`；`:focus-visible` 改为 `outline: none; border-color: var(--line-gold); box-shadow: var(--ring-focus), var(--shadow-input)`。
  3. 清理 `game.css` 第 2、50、100、108、212 行等旧硬编码色（`#111827`、`#1c2638`、`#394253`），统一映射至上述 CSS 变量。

### Task 1.2：新建双档动效状态模块并接入设置页与房间浮层
- **新增文件**：
  - `apps/web/src/shared/motionMode.ts`
- **修改文件**：
  - `apps/web/src/bootstrap.tsx`（或 `main.tsx` 启动入口，首帧同步写入 `document.documentElement.dataset.motion`）
  - `apps/web/src/features/account/SettingsPage.tsx`
  - `apps/web/src/features/game/seats/SeatDisplaySettings.tsx`
  - `apps/web/src/styles/atmosphere.css` & `apps/web/src/features/game/room/game-sky.css`
- **精确实施内容**：
  1. `motionMode.ts` 实现 `type MotionMode = 'subtle' | 'dramatic'`，提供 `useMotionMode(): [MotionMode, (next: MotionMode) => void]`（基于 `useSyncExternalStore` 监听自定义事件与 `storage` 事件，确保多组件实时同步，默认返回 `'subtle'`）。
  2. 在 `SettingsPage.tsx` 的 `.settings-panel` 首项上方或隐私设置下方新增 `.profile-motion` 区块：标题「动效表现」，描述（`subtle`：“克制灵动：保留干脆的按压、滑块与折叠反馈，长对局专注耐看”；`dramatic`：“戏剧沉浸：开启昼夜交替微光、夜晚密信滑入与终局揭幕光晕”），右侧复用 `.profile-visibility-options` 同款 `role="radiogroup"` 双按钮（`克制灵动` / `戏剧沉浸`）。
  3. 在 `SeatDisplaySettings.tsx` 的 `.table-config__popover` 新增一行 `动效表现` + 双按钮切换组（`克制` / `戏剧`）。
  4. 在 CSS 中按 `html[data-motion='dramatic']` 编写戏剧档增强样式：
     - `.seat-ring .game-seat--eligible:not(:disabled):not(.game-seat--selected)`：增加 `2400ms ease-in-out infinite` 外环光晕呼吸动画；
     - `.game-app[data-sky]` 阶段变化时顶部 `2px` 晨曦金/月华蓝流光过渡（`900ms cubic-bezier(.16,1,.3,1)`）；
     - `.night-information`、`.dawn-banner`、`.game-result` 错峰浮现与金边微光动画（`360ms–450ms`）；
     - `@media (prefers-reduced-motion: reduce)` 置于最后，无条件关闭两档全部动画。

### Task 1.3：全兼容平滑折叠组件（`Disclosure` 与 `ScriptInfo` 分组）
- **修改文件**：
  - `apps/web/src/shared/ui/Disclosure.tsx`
  - `apps/web/src/shared/ui/disclosure.css`
  - `apps/web/src/styles/layouts/desktop/room.css` & `apps/web/src/styles/layouts/mobile/room.css`
- **精确实施内容**：
  1. 改造 `Disclosure.tsx` 为受控或状态同步的平滑展开实现（保留原生 `<details>` 键盘无障碍与 `revealKey` 自动展开能力，同时在点击 `summary` 时通过 `grid-template-rows: 0fr <-> 1fr`（`220ms cubic-bezier(.16, 1, .3, 1)`，戏剧档 `260ms`）驱动 `.game-disclosure__grid > .game-disclosure__clip` 平滑过渡后再收起 `open` 属性，确保全内核开合皆丝滑）。
  2. 为 `ScriptInfo` 的 `.role-group__content` 补齐 `transition: grid-template-rows 220ms cubic-bezier(.16, 1, .3, 1)` 与 `.role-group__title > svg { transition: transform 200ms cubic-bezier(.16, 1, .3, 1); }`。

### Task 1.4：恢复轻量书卷风 `useToast` 与房间号就地复制反馈
- **修改文件**：
  - `apps/web/src/shared/ui/useToast.ts`（改为 `.tsx` 或在共享层配渲染组件）
  - `apps/web/src/styles/base.css`
  - `apps/web/src/features/game/GameRoom.tsx`（房间号按钮增加 `copied` `1400ms` 勾选态）
  - `apps/web/test/shared/toast-removal.test.tsx`（同步更新测试契约）
- **精确实施内容**：
  1. `useToast` 实现最多 `2` 条队列状态：每条含 `{ id, message, tone: 'success' | 'error' | 'info' }`；`success / info` 定时 `2600ms` 自动移除，`error` 定时 `4500ms` 自动移除；`1000ms` 内相同 `message + tone` 原地重置计时器不重复堆叠。
  2. 样式 `.toast-viewport`：`position: fixed; z-index: 85; pointer-events: none`；桌面 `top: 72px; right: 20px; width: min(340px, calc(100vw - 32px))`，`<= 600px` 手机 `top: calc(54px + env(safe-area-inset-top)); left: 12px; right: 12px; width: auto`。单条 `.toast-item`：`pointer-events: auto; padding: 10px 14px; border-radius: 8px; background: rgba(16, 38, 59, 0.95); border: 1px solid var(--line); border-left: 3px solid <tone-color>; box-shadow: var(--shadow-popover)`，入场 `200ms cubic-bezier(.16,1,.3,1)`。
  3. 同步更新 `toast-removal.test.tsx`（重命名或更新断言为验证：轻提示非阻塞触发、最多保留 2 条、自动消散且绝不影响 `Field` 行内 `role="alert"` 表单校验）。

---

## Phase 2：房间 6 大操作面板内部结构重塑（Tasks 5–8）

> **阶段目标**：在不破坏任何服务端指令与选人草稿逻辑的前提下，完成房间内全部操作面板的视觉降噪与信息提权。

### Task 2.1：重塑 `MyRolePanel` 与 `DecisionsPanel`（行动置顶 + 清理入昼跳页签）
- **修改文件**：
  - `apps/web/src/features/game/panels/MyRolePanel.tsx`
  - `apps/web/src/features/game/panels/DecisionsPanel.tsx`
  - `apps/web/src/features/game/night/NightQueue.tsx`
  - `apps/web/src/features/game/GameRoom.tsx`
  - `apps/web/src/features/game/preparation/SettingsPanel.tsx`
  - `apps/web/src/features/game/game.css`
- **精确实施内容**：
  1. **`MyRolePanel.tsx`**：
     - 头部改为 `.my-role-card`：图标桌面 `64px` / 手机 `52px`；角色名、阵营胶囊与 `remaining` 次数徽章并排；
     - 计算 `hasUrgentAction = snapshot.phase === 'night' && (!!snapshot.grimoire || (!!action && action.stage !== 'complete' && action.canAnswer !== false))`：当 `hasUrgentAction` 为 `true` 时，技能说明默认以单行截断 + `展开能力说明` 小按钮显示；其余时刻完整显示；
     - 将「技能操作」区块移至身份名片正下方第一位；空闲态 `.game-waiting` 由纵向大块压扁为紧凑横条（`padding: 12px 14px`，图标 `20px`）；
     - 将非身份类的 `ReceivedNightInformation` 紧随技能操作下方直接展开展示（移除底部闭合 `Disclosure`），随后展示合并后的个人时间轴。
  2. **`DecisionsPanel.tsx` & `NightQueue.tsx`**：
     - 夜晚阶段顺序调整为：① 顶部 `.night-queue-summary` 紧凑进度条（高 `38px`，显示 `夜晚行动已完成 X / Y` + `6px` 进度条） → ② 当前活跃 `ActionCard` / `GrimoireControls` / `黎明结算` → ③ `<NightQueue />` 完整列表（已完成项 `opacity: 0.62`，单行内边距压至 `8px 10px`）；
     - 修改 `GameRoom.tsx` 第 422 行：`if (snapshot.phase === 'day') setDynamicTab(host ? 'decisions' : snapshot.dayStage === 'chat' ? 'chat' : 'vote');`；
     - 移除 `SettingsPanel.tsx` 第 62 行重复的 `<section className="game-section"><h3>阶段控制</h3>...</section>`。

### Task 2.2：重塑 `VotingPanel`（三段式对决结构 + 收纳静态规则）
- **修改文件**：
  - `apps/web/src/features/game/day/VotingPanel.tsx`
  - `apps/web/src/features/game/game.css`
  - `apps/web/test/game/vote-countdown.test.tsx`（核对相关选择器断言）
- **精确实施内容**：
  1. 移除 `game.css` 中对 `.voting-session` 五行固定死高度（`3.5rem / 3.5rem / 2rem / 3.5rem / 6.25rem`）的硬编码约束。
  2. 当 `stage === 'nominations'` 且当前无活跃 `nomination` 也无上轮 `result` 时，收起空的 `.voting-pair`（`— ▸ —`），直接展示「今日提名进度 `X / Y 次` · 待处决门槛 `Z 票`」紧凑信息条 + 提名选人操作坞。
  3. 升级投票按钮坞 `.voting-action-controls`：两个 `.voting-ballot-button` 等宽并排（`min-height: 48px`，圆角 `8px`），激活态（`aria-pressed="true"`）增加 `2px solid var(--line-gold)` 高亮轮廓；死亡票复选框包裹在 `.voting-dead-consent` 琥珀色提示条内（`padding: 8px 12px; border-radius: 6px`）置于按钮正上方。
  4. 将原第 103 行常驻规则段落收纳进标题栏右侧的 `规则说明` 轻型展开按钮（`aria-expanded` 控制下方 `.voting-rules-drawer` 折叠区，保留 `aria-label="提名与投票规则"` 语义供辅助技术与测试查询）。

### Task 2.3：重塑 `SettingsPanel` 与 `PublicSetupPanel`（折叠时间框 + AI 主持面板对齐）
- **修改文件**：
  - `apps/web/src/features/game/preparation/SettingsPanel.tsx`
  - `apps/web/src/features/game/preparation/PublicSetupPanel.tsx`
  - `apps/web/src/features/game/game.css`
- **精确实施内容**：
  1. `SettingsPanel.tsx`：将「时间配置」与 `DeliveryDelayField` 合并进 `<Disclosure title="时间与播报延迟" className="game-section">`（默认收起 `defaultOpen={false}`，若内部有输入错误或 `delayDirty` 则自动保持展开；`summary` 副文本展示 `夜${times.night}s · 聊${times.chat}s · 投${times.vote}s`）；内部 `.time-fields` 采用 `grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px`（`<= 420px` 单列）。
  2. `PublicSetupPanel.tsx`：替换原生 `<select aria-label="公开剧本">`（或保留语义可访问名称的同时升级为三联 `.script-choices` 剧本封面按钮组，核对 `single-player` / `game` 相关单测对 `公开剧本` 的查询方式并保持测试兼容！），人数设置统一复用 `SeatCountField` 步进输入组，时间与延迟同样收进同款 `Disclosure`。

### Task 2.4：重塑 `DeclarationPanel`、`PrivateVisit`、`RoomMembersPanel`、`ChatPanel` 与 `LogsPanel`
- **修改文件**：
  - `apps/web/src/features/game/day/DeclarationPanel.tsx`
  - `apps/web/src/features/game/day/PrivateVisit.tsx`
  - `apps/web/src/features/game/room/RoomMembersPanel.tsx`
  - `apps/web/src/features/game/panels/ChatPanel.tsx` & `apps/web/src/features/game/chat/chat.css`
  - `apps/web/src/features/game/journal/LogsPanel.tsx` & `apps/web/src/features/game/journal/JournalList.tsx`
- **精确实施内容**：
  1. **`DeclarationPanel.tsx` & `PrivateVisit.tsx`**：
     - 在 `DeclarationPanel` 顶部新增当前 `availableRoles`（`Slayer / Moonchild / Gossip / Juggler / Klutz`）的面板内快捷身份胶囊/卡片排 `.declaration-quick-roles`（一键直选无需跳剧本页，同时保留或同步 `公开声明角色` 触发器以 100% 兼容 `test/game/snv-day-ui.test.tsx`）；
     - 将 `Juggler`（杂耍艺人）猜测列表改为单行紧凑配对网格 `.juggler-guess-row`（`grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; align-items: center; gap: 8px`），避免 5 次猜测把面板撑高一倍；
     - 将 `PrivateVisit` 外层由重复的 `.game-panel-body` 调整为同一面板内的置顶专属卡片 `.private-visit-card`（当本人为存活 `Artist / Savant` 时优先呈现在上方）；并将 `DeclarationPanel`、`PrivateVisit`、`DecisionsPanel`（`MadnessRuling`）中的 `.game-field` / `.game-muted` 统一映射至 `.field` / `.muted` 标准令牌。
  2. **`RoomMembersPanel.tsx`**：每行成员右侧仅外露 1 个高频主操作按钮（准备期说书人外露 `安排入座`，本人行外露 `邀请好友`），其余可用操作（`个人主页`、`转让房主`、`转让说书人`、`移出座位`、`移出房间 / 移除 AI`）收进同行右侧的 `MemberActionsMenu`（`⋯` 按钮，`aria-label="${member.name}更多操作"`，支持点击外部与 `Escape` 关闭）；底部「离开房间 / 解散房间」合并至单行 `.member-room-footer`。
  3. **`ChatPanel.tsx`**：输入字数提示改为 `{length >= Math.floor(CHAT_MESSAGE_MAX_CODE_POINTS * 0.8) && <small className={length > CHAT_MESSAGE_MAX_CODE_POINTS ? 'text-danger' : ''}>{length} / {CHAT_MESSAGE_MAX_CODE_POINTS}</small>}`；桌面频道栏宽设为 `clamp(132px, 26%, 168px)`；手机端「大群聊」胶囊设置 `position: sticky; left: 0; z-index: 2`。
  4. **`LogsPanel.tsx` & `JournalList.tsx`**：`.log-filters` 设为单行不折行横滑胶囊条（按钮高 `34px`，圆角 `999px`）；日志昼夜标题设 `position: sticky; top: 0; z-index: 2; backdrop-filter: blur(8px)`。

---

## Phase 3：手机端对局房间 `100dvh` 沉浸式单屏重构（Tasks 9–11）

> **阶段目标**：彻底改造 `<= 900px` 下的 `GameRoom` 与 `SinglePlayerPage`，实现单屏切换、合并顶栏、底部 5 栏导航、跨面板选人悬浮坞与圆桌外露切换。

### Task 3.1：清理 `layouts/mobile/{room,seats}.css` 历史冗余断点并建立 `100dvh` 容器骨架
- **修改文件**：
  - `apps/web/src/styles/layouts/mobile/room.css`
  - `apps/web/src/styles/layouts/mobile/seats.css`
- **精确实施内容**：
  1. 清理 `layouts/mobile/room.css` 中无效的 `@media (max-width: 1150px)`（该文件仅在 `<= 900px` 加载）以及前后三处互相覆盖的 `@media (max-width: 540px)` / `@media (max-width: 600px)` 重复规则，重整为清晰的「`<= 900px` 移动工作台基准 + `<= 600px` 手机紧凑微调 + `<= 359px` 极窄兜底」三段结构。
  2. 将 `html:has(.game-app)` 在 `<= 900px` 下改为 `overflow: hidden`；`.game-app` 设为 `height: 100dvh; max-height: 100dvh; display: flex; flex-direction: column; overflow: hidden`；`.game-workspace` 设为 `flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0`。
  3. `.game-columns` 在 `<= 900px` 下设为 `flex: 1; min-height: 0; display: flex; flex-direction: column`：同一时刻仅激活的面板（`.game-box--mobile-active`）占 `flex: 1; min-height: 0; display: flex`，未激活的另一逻辑面板通过 CSS `.game-box--mobile-hidden { display: none; }` 隐藏（桌面 `> 900px` 两个 `.game-box` 始终并排显示，所有 jsdom 桌面默认测试完全不受影响！）。

### Task 3.2：实现手机沉浸合并顶栏、底部 5 栏导航与「更多」底部抽屉
- **新增文件**：
  - `apps/web/src/features/game/mobile/MobileRoomNav.tsx`
  - `apps/web/src/features/game/mobile/MobileRoomHeader.tsx`
- **修改文件**：
  - `apps/web/src/features/game/GameRoom.tsx`
  - `apps/web/src/features/single-player/single-player.css`
- **精确实施内容**：
  1. **响应式状态识别**：在 `GameRoom.tsx` 中使用 `matchMedia('(max-width: 900px)')` 监听窄屏模式 `isCompactViewport`（在测试默认环境中 `matchMedia` 未匹配时自动走桌面模式，也可在专属移动端单测中 mock 为 `true`）。
  2. **合并顶栏（`MobileRoomHeader` / 窄屏隐藏全局 `AppHeader`）**：
     - `<= 900px` 下 `.game-app > div > .app-header` 隐藏（`display: none`），由高 `calc(48px + env(safe-area-inset-top))` 的紧凑房间顶栏承接：
     - 左侧：渲染 `roomHeadingControl`（单人模拟汉堡按钮）或 `←` 返回大厅按钮（`40×40px`）+ 可点击的房间标题按钮（点击弹出含 `#${room.id} 复制`、身份徽章与服务器连接详情的紧凑浮层）；
     - 右侧：常驻实时阶段与倒计时胶囊（复用阶段名与 `tabular-nums` 秒数）+ `SeatDisplaySettings` + 个人头像菜单（复用 `AppHeader` 内的个人菜单逻辑与红点计数）。
  3. **底部 5 栏拇指导航（`MobileRoomNav`）**：
     - 高 `calc(56px + env(safe-area-inset-bottom))`，严格按 `design.md` 3.1.2 节表格渲染对应身份的 5 个主栏（观众 4 栏）；
     - 角标提示：当玩家夜晚有待执行 `myAction` 时「角色」栏亮 `8px` 金红提示点；说书人有活跃 `decision` 时「决策」栏亮提示点；`dayStage` 为 `nominations / debate / vote` 时玩家「投票」栏亮提示点；聊天有未读消息（从 `ChatPanel` 上浮 `onUnreadChange` 回调）时「聊天」栏亮未读红点；
     - 当处于「圆桌」主栏时，在画布顶部显示高 `36px` 的紧凑三分段条（`座位 | 剧本 | 成员`）；当切到其他动态主栏时，隐藏动态面板原有的顶部多列页签条，直接全高渲染对应面板正文（内部独立 `overflow-y: auto; overscroll-behavior: contain`）。

### Task 3.3：实现手机跨面板选人悬浮坞（`MobileSelectionDock`）与圆桌 13 人阈值/外露切换
- **新增文件**：
  - `apps/web/src/features/game/mobile/MobileSelectionDock.tsx`
- **修改文件**：
  - `apps/web/src/features/game/GameRoom.tsx`
  - `apps/web/src/features/game/seats/seatView.ts`
  - `apps/web/src/features/game/seats/SeatRing.tsx`
  - `apps/web/test/game/seat-ring.test.tsx`
- **精确实施内容**：
  1. **跨面板选人联动闭环**：
     - 当 `selection` 启动时，窄屏模式自动将当前主视图切至 `'table'`（并锁定对应子分段 `'status'` 或 `'script'`）；
     - 若该 `selection` 非单击即提交型（即 `!selection.finishOnPick` 且非准备期直接 `preset`），在底栏上方渲染 `MobileSelectionDock`（高 `52px`）：左侧展示 `已选 ${selection.selected.length}/${selection.count}`，右侧渲染 `取消`（调用 `cancelSelection` 并切回原操作主栏）与 **`完成返回`**（当 `selection.selected.length >= (selection.min ?? selection.count)` 时高亮可点，点击后将窄屏主视图切回原动态面板如 `'role' / 'decisions' / 'vote'`，玩家即可一键点击面板内的「确认选择 / 发送信息 / 发起提名」按钮完成提交！）。
  2. **圆桌阈值与快捷切换外露**：
     - 修改 `seatView.ts`：`export function seatListActive(seatView: SeatView | null, seatCount: number) { return seatView === 'list' || seatView === null && seatCount >= 13; }`；
     - 在 `SeatRing.tsx` 的 `.table-status` 右侧（窄屏 `<= 600px` 且非强制选人圆桌态时）渲染轻量 `.table-quick-view` 双按钮（`圆桌` / `列表`，视觉高 `28px`，伪元素扩热区至 `44px`），与 `SeatDisplaySettings` 共用同一 `seatView / onSeatViewChange` 状态；
     - 同步检查 `seat-ring.test.tsx` 中测试人数（第 46 行使用 `15` 座，满足 `>= 13` 依然默认列表，无缝通过；新增 `10` 座默认圆桌、`13` 座默认列表的精准单测）。

---

## Phase 4：手机端外围页面全量紧凑化、文档同步与验收（Tasks 12–14）

> **阶段目标**：打通大厅、选身份、建房入房、认证、剧本单列卡、个人/好友/后台的手机端舒适体验，并完成全量门禁与多视口截图验收。

### Task 4.1：大厅、选身份、建房入房与登录注册页手机端首屏紧凑化
- **修改文件**：
  - `apps/web/src/styles/layouts/mobile/lobby.css`
  - `apps/web/src/styles/layouts/mobile/auth.css`
  - `apps/web/src/styles/layouts/mobile/room.css`（`.room-entry-*` 部分）
- **精确实施内容**：
  1. **`lobby.css`（`<= 600px`）**：
     - `.lobby-page`：`width: calc(100% - 24px); padding-top: 10px`；
     - `.lobby-hero`：`min-height: 136px; border-radius: 10px`，`.lobby-hero__copy { padding: 16px }`，`h1 { font-size: 1.25rem; margin: 4px 0 6px }`；
     - `.resume-banner`：改为单行紧凑横条（`flex-wrap: nowrap; padding: 10px 12px; margin: 10px 0 12px`），右侧按钮宽自适应（移除 `width: 100%`）；
     - `.lobby-card-heading`：`margin: 14px 0 8px`；
     - `.lobby-cards`：`gap: 10px`；`.entry-card` 改为紧凑横卡布局（`padding: 14px 56px 12px 16px; min-height: 0`），图标固定右侧居中（`width: 34px; height: 34px; top: 50%; right: 14px; transform: translateY(-50%)`），底部 `.entry-card__footer` 压紧为 `padding-top: 8px; font-size: 0.75rem`，确保 `375×667` 及 `390×844` 手机首屏完整露出全部三张入口卡。
  2. **`IdentityPage`（`lobby.css` `<= 600px`）**：
     - `.identity-page`：`padding: 12px 0 24px`；`.center-heading { padding: 10px 0 16px }`；
     - `.identity-cards`：`gap: 12px`；`.identity-card { border-radius: 28px 28px 10px 10px; padding: 16px 18px 0 }`，`.identity-card__art { height: 56px }`（内部 SVG 缩放至 `42px`，`.identity-orbit` 缩放至 `62px`），`ul { margin: 10px 0 14px; gap: 4px }`，`.identity-card__action { padding: 12px 0 }`。
  3. **`RoomForm`（`room.css` `<= 767px`）**：
     - `.room-entry-page`：`padding: 12px 0 24px`；`.room-entry-layout { gap: 14px; margin: 10px auto }`；
     - `.room-entry-copy h1`：`font-size: 1.3125rem; margin: 4px 0 6px`；`.room-entry-copy > p`：`font-size: 0.8125rem; line-height: 1.55`；`.entry-steps`：单行紧凑横排（`display: flex; flex-wrap: wrap; gap: 8px 14px; margin-top: 10px`）；`.room-entry-form`：`padding: 18px 16px`。
  4. **`auth.css`（`<= 767px`）**：
     - 顶部建筑插画区高度收敛至 `112px`，表单区内边距 `18px 16px`，字段间距 `12px`，登录/注册首屏无需大幅滚屏即可点到提交按钮。

### Task 4.2：剧本角色卡手机单列化与个人/好友/后台窄屏收口
- **修改文件**：
  - `apps/web/src/styles/layouts/mobile/room.css`（`.script-info` / `.role-group__roles`）
  - `apps/web/src/styles/mobile.css`
  - `apps/web/src/features/friends/friends.css`
  - `apps/web/src/features/admin/admin.css`
  - `apps/web/src/features/account/records.css` & `apps/web/src/styles/account.css`
- **精确实施内容**：
  1. **房间内剧本角色卡单列化**：在 `<= 600px` 下，将 `.role-group__roles` 由 `repeat(2, minmax(0, 1fr))` 改为 **`grid-template-columns: 1fr; gap: 8px`**；单张 `.script-role` 采用 `grid-template-columns: 40px minmax(0, 1fr); gap: 6px 12px; padding: 12px`，图标 `40×40px`，角色名 `0.9375rem`（`15px`），恢复显示英文/阵营副标签 `small`（`0.75rem`），技能正文 `.script-role__text` 字号 `0.875rem`（`14px`）、`line-height: 1.65` 通栏舒适排布。
  2. **个人主页 / 好友 / 后台窄屏压缩**：
     - `.profile-heading, .friends-heading` 外边距在 `<= 600px` 收紧至 `10px 0 14px`；
     - `friends.css` 移除 `<= 540px` 将 `.friends-search > button` 强制 `width: 100%` 拆成两行的规则，保持输入框与右侧搜索按钮单行紧凑并排（`gap: 8px`）；`.friend-row` 纵向内边距压至 `12px`；
     - `admin.css` 在 `<= 600px` 下收紧 `.admin-body` 内边距至 `12px`，过滤栏搜索框与筛选下拉紧凑排布，列表行 `padding-block: 12px`。

### Task 4.3：新增移动端专属交互测试、更新 `DESIGN.md` 与全仓视觉验收
- **新增 / 修改测试与文档**：
  - 新增 `apps/web/test/game/mobile-workbench.test.tsx`（覆盖：`<= 900px` 底部 5 栏切换、顶栏阶段倒计时常驻、跨面板选人浮现 `MobileSelectionDock` 点击「完成返回」切回原面板并正常提交、`12` 座默认圆桌与 `13` 座默认列表、双档动效 `data-motion` 切换与持久化）
  - 同步更新 `DESIGN.md`（记录新设计令牌、双档动效规范、操作面板内部结构及手机端 `100dvh` 单屏工作台规范）
- **工程与多视口验收清单**：
  1. **自动化门禁**：在仓库根目录依次通过 `pnpm typecheck`、`pnpm test`、`pnpm build`，零报错零警告。
  2. **多尺寸视口与边界实测矩阵**：
     - **桌面宽屏 (`1440×900`) & 紧凑桌面 (`1024×768`)**：验证双面板同屏高度贴合、新墨蓝叠层与火漆按钮质感、弹窗主色统一、平滑折叠、`subtle / dramatic` 实时切换、夜晚 `ActionCard` 置顶、说书人入昼不跳页签。
     - **分端临界点 (`901px` ↔ `900px`)**：动态缩放窗口跨越 `900px` 时，桌面双栏与移动单屏工作台无错位切换，圆桌几何半径重算正常，已填选人草稿与聊天输入草稿零丢失。
     - **主流手机竖屏 (`390×844` / `375×667`) & 极窄屏 (`320×568`)**：
       - 大厅首屏无需滚动可见全部三张入口卡；
       - 对局房间无整页纵向滚动条，顶栏单行不溢出，底部 5 栏触控区均 `>= 44px`；
       - 5 / 10 / 12 座默认完整圆桌无重叠，13 / 15 座默认列表且右上角可一键切回圆桌；
       - 剧本角色卡单列通栏清晰易读；
       - 玩家夜晚选人 → 悬浮坞点「完成返回」→ 点「确认选择」全链路顺畅；
       - 聊天页签独占主视口，无嵌套双滚动条冲突，输入聚焦时输入栏稳定可见。

## 实施与验收结果（2026-11-26）

四阶段共14项任务已完成，实际规范已同步至仓库根目录的 DESIGN.md。

- [x] Task 1.1：设计令牌、字阶、按钮与输入材质
- [x] Task 1.2：双档动效、首帧初始化及跨入口/标签页同步
- [x] Task 1.3：原生可访问的平滑折叠与草稿保留
- [x] Task 1.4：共享轻提示队列与房间号复制回执
- [x] Task 2.1：角色行动优先、夜间进度与说书人入昼导航
- [x] Task 2.2：投票操作坞、死亡票提示与规则收纳
- [x] Task 2.3：共享时间/延迟折叠与公开设置控件
- [x] Task 2.4：声明快捷身份、私访、成员菜单、聊天与日志
- [x] Task 3.1：100dvh单屏容器与移动样式断点清理
- [x] Task 3.2：合并顶栏、按身份导航、更多抽屉与聊天未读
- [x] Task 3.3：跨面板选择确认坞、返回焦点、13人列表阈值
- [x] Task 4.1：大厅、身份选择、建房入房和认证页紧凑化
- [x] Task 4.2：单列剧本卡及个人、好友、后台窄屏布局
- [x] Task 4.3：移动交互回归、设计文档、全仓门禁和浏览器验收

### 最终门禁

| 命令 | 结果 |
| --- | --- |
| pnpm typecheck | 全工作区通过 |
| pnpm test | 4022项通过，1项Redis可选集成测试因未配置环境跳过；前端892项、服务端564项全部通过 |
| pnpm build | 类型检查、72角色内容校验及Vite生产构建通过，构建输出无警告 |

构建仅对Zod4.6.7两处说明性注释引发的 INVALID_ANNOTATION 提示做了路径、警告代码与文字的精确过滤；其余Rollup警告保留。产物内容哈希与过滤前一致。

### 浏览器与边界验收

- Chromium批量覆盖1440×900、1024×768、901/900px临界点、390×844、375×667和320×568，共19个普通页面/房间场景；另验证单人模拟的桌面、手机及身份抽屉。
- 桌面两面板等高，移动房间仅一个活动面板、文档高度与视口一致；底部导航按钮实测55px高。5/10/12人默认圆桌，13/15人默认列表，显式切换和选人强制圆桌正常。
- 375×667带恢复提示和长昵称的大厅第三张卡下缘为651.64px，保有15.36px余量；外围页面在320/375/390px无横向溢出。
- 实测选人完成返回后聚焦原提交按钮，只有原操作卡发出一次提交；聊天保留同一输入节点及草稿跨导航和901/900px切换；动效选择刷新后保持。
- 实测单人模拟切换虚拟身份后，账号菜单仍显示真实登录账号，手机抽屉和桌面舞台均无整页溢出。
- 独立整体复核已通过；补测并修复撤销准备权限、提名表单失效后的选择器退出，以及死亡/疯狂裁定的返回焦点。

### 实施裁决

- 黎明揭幕采用详细设计中的520ms，并补充死亡名牌淡入；详细设计优先于第一阶段概括的360–450ms范围。
- 黎明入口使用服务端现有的引擎忙碌状态，避免处理中提前开放，同时允许已结束的临时死亡触发记录进入结算。
- 本地验收截图及结构化数据位于 .data/frontend-ui-verification/，该目录不纳入版本管理。


### 同日后续调整：通用控件样式恢复

根据用户反馈，输入框和通用按钮外观恢复至本轮改进前的纯色、轻圆角与清晰边框，撤销渐变、浮雕和输入凹陷；弹窗恢复金色确认及红色危险按钮。当前控件规范以 DESIGN.md 的「同日用户反馈：恢复通用控件外观」为准，工作台布局与交互继续沿用本计划实现。该调整已通过前端构建及桌面/手机浏览器对照检查。

### 同日后续调整：精简轻提示

根据用户反馈，删除已有页面反馈的成功提示及表单重复错误提示；轻提示取消状态色侧边条，改为统一纯色底、细边框和轻阴影。轻提示当前规范以 DESIGN.md 的「同日用户反馈：精简轻提示」为准。
