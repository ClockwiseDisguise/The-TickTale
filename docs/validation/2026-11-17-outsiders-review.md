# 外来者角色未提交改动审查记录

- 日期：2026-11-17
- 分支：`review/outsiders-20261117`
- 审查对象：新增的杂技演员、异端分子、呆瓜、月之子、心上人五个外来者及其注册/导出、房间层与网页端接线、相关测试
- 说明：审查时共记录 6 类问题；问题 1 已在同一工作区修复并补测试，其余问题保留为待办

## 结论摘要

| 编号 | 级别 | 问题 | 状态 |
|------|------|------|------|
| 1 | 阻断 | 白天死亡触发选择没有玩家入口，且无法超时托管，会卡死对局 | 已解决 |
| 2 | 严重 | 异端分子的胜负对调在链中执行，结果依赖座位顺序，可能被后座位插件覆盖 | 待处理 |
| 3 | 高 | 网页角色目录缺少 `Acrobat` / `Heretic`，角色页、座位、日志均无法识别 | 待处理 |
| 4 | 中 | 日志与结算缺少新 action / reason 的显示映射，界面显示原始 key | 待处理 |
| 5 | 中 | 月之子、呆瓜的“公开选择”实际只对选择者可见 | 待处理 |
| 6 | 低 | 月之子空唤醒、首夜死亡边界与测试覆盖缺口 | 待处理 |

## 1. [已解决] 白天死亡选择没有入口且无法托管

### 原问题

呆瓜和月之子在 `onDeath` 中调用 `ctx.choose.player(...)`；处决发生在白天，因此该决策在 `phase === 'day'` 时打开。修复前：

- `MyRolePanel.tsx` 只在夜晚渲染 `ActionCard`，玩家白天没有选择入口；
- `GameRoom.tsx` 进入白天时把玩家切到投票/聊天页；
- `game-session.ts` 只在夜晚给 `choose` 设置超时；
- `assertChoiceController` 在未超时时禁止说书人代答。

结果是玩家不能答、说书人不能答、也没有超时，处决命令会一直等待，人类房与 AI 房都会卡死；设计文档 `docs/DemandDesign/05-白天阶段.md:380-381` 也明确要求弹出选择弹窗。

### 修复现状

- `apps/web/src/features/game/panels/MyRolePanel.tsx:18`：白天存在待决 `decision` 且行动未完成时也渲染 `ActionCard`；
- `apps/web/src/features/game/GameRoom.tsx:386-391`：玩家收到新决策时自动切到“我的角色”页；
- `packages/room/src/game-session.ts:381-386`：所有带 `ownerSeat` 的 `choose` 决策都设置选择计时，不再限制夜晚；
- `apps/web/src/features/game/night/roleIdle.ts:3-5,20-21`：补充月之子/呆瓜死亡后的提示；
- 测试覆盖：
  - `packages/room/test/game-session.test.ts`：白天处决触发选择、超时托管、说书人代答；
  - `apps/web/test/game/game-navigation.test.tsx`：白天决策自动切页；
  - `apps/web/test/game/night-targets-ui.test.tsx`：白天选择卡片与超时托管提示。

### 备注

白天选择目前复用 `times.night` 作为计时（`game-session.ts:385`）。若产品需要独立的白天选择时限，可后续拆分；不影响当前阻断问题的解决。

## 2. [严重][待处理] 异端分子对调依赖座位顺序

### 位置

- `packages/core/src/rules/win-condition.ts:76-93`：按座位顺序链式询问，后座位插件返回非 `null` 就直接覆盖 `current`；
- `packages/characters/src/outsiders/heretic.ts:9-16`：只对“当前已有的结论”取反，`event.current === null` 时直接返回 `null`。

### 失败场景

- 3 人存活进入黄昏：1 号异端、2 号镇长。异端先被询问时 `current` 仍为 `null`，不处理；随后镇长返回善良获胜，异端没有生效。若座位反过来，异端会把镇长结果翻成邪恶。
- 圣徒被处决且异端在场：异端坐在圣徒前座时，圣徒的“邪恶获胜”覆盖异端；异端坐在后座时才会被翻成善良。
- 呆瓜选到邪恶玩家且异端坐在呆瓜前座时，呆瓜判词覆盖异端，实际应被翻成善良。

### 规范依据

- `docs/DemandDesign/06-游戏结束与结算.md:19`：异端分子“叠加在其他条件之上”；
- `docs/Architecture.md:792` 的“插件明确结论即最终裁定”只解决了基础规则不覆盖插件，没有解决后座位插件覆盖异端。

### 建议

将胜负插件拆成“结论生产者”和“结论修饰器”两个阶段，或在整条链结束后增加一次修正钩子，让异端只对最终结论执行对调；同时补“异端 + 后座位镇长/圣徒/呆瓜”的组合测试。

## 3. [高][待处理] 网页端不识别 Acrobat / Heretic

### 位置与表现

- `apps/web/src/shared/roles/catalog.ts:7-80` 已包含 `Moonchild`、`Sweetheart`、`Klutz`，但没有 `Acrobat` 和 `Heretic`；`roleById` 在 `catalog.ts:81`。
- 服务端 `apps/server/src/application/roles.ts:13-14` 会按角色 id 生成图标名 `Acrobat` / `Heretic`，前端 `createRemoteAdapter.ts:73-78` 的 `uiRole` 再把它们写进快照。
- 因此：
  - `MyRolePanel.tsx:14-16` 找不到角色，直接显示“角色尚未分发”；
  - `visibleSeatRole.ts:6` 返回 `undefined`，座位无法显示角色；
  - `RoleIcon.tsx:8-10` 退回问号或首字图标；
  - `journalRendering.ts:56-57` 的 `journalRoleName` 回退成原始 id。
- `public/char-avatar/Heretic.webp` 缺失；`Acrobat.webp` 已存在，补目录后 Heretic 仍会退化成首字图标。

### 额外注意

`catalog.ts:83-86` 的 `SCRIPTS` 使用 `ROLES` 下标切片；直接把两个角色追加到 `ROLES` 末尾会让 `snv` 剧本多出这两个角色。需要确认是否符合预期，或调整切片/拆出独立列表。

### 建议

补齐两个 `ROLES` 条目（正确分类与技能文本），补 `Heretic.webp`，并为角色页、座位与日志各补一条渲染测试。

## 4. [中][待处理] 日志与结算缺少新 key 的显示映射

### 位置

- `apps/web/src/features/game/journal/journalRendering.ts:19-25`：`abilityNames` 缺少 `death`、`deathChoice`、`deathKill`、`drunk`；
- `journalRendering.ts:26-33`：`ruleNames` 缺少 `klutz-evil-choice`、`heretic-inverted`；
- `journalRendering.ts:35-39`：`reasonNames` 同样缺少这两条；
- `apps/web/src/features/game/adapter/projectSnapshot.ts:158`：`winnerReason` 缺少这两个 reason。

### 影响

日志会显示 `呆瓜 · deathChoice`、`规则：klutz-evil-choice` 等原始 key；结算弹窗和结算页会直接显示 `heretic-inverted`。

### 建议

补齐上述映射，并补一条 `projectSnapshot` / 日志渲染测试。

## 5. [中][待处理] “公开选择”实际只对选择者可见

### 位置

- `packages/core/src/engine/context.ts:384-396`：`choice.made` 固定写入 `audience: { kind: 'seat', seat: self.seat }`；
- `packages/core/src/journal/index.ts:263-269`：schema 强制 `choice.made` / `choice.passed` 的接收者等于选择者；
- 角色文本与 prompt（`klutz.ts:22`、`moonchild.ts:28`、`catalog.ts:44,70`）都写着“公开选择”。

### 影响

其他玩家看不到选择。月之子还能靠黎明目标死亡间接暴露，呆瓜的选择则完全不可见，与“公开选择”的文案不一致。

### 建议

若要保持规则语义，记录一条公开事件或公开声明并在日志/界面展示；否则调整文案，避免误导。

## 6. [低][待处理] 边界与测试缺口

- 月之子死亡后仍会因 `actsWhileDead` 被每晚排入（`packages/core/src/night/night-scheduler.ts:169-179`），没有待结算记录时 `onNight` 直接返回（`moonchild.ts:42-45`），形成一次空唤醒；无害，但可在无记录时抑制。
- 月之子没有 `firstNightOrder`。若说书人在首夜直接下刀杀死月之子，记录要等到第二夜 218 才结算，与“当晚死亡”的文本不完全一致（常规剧本首夜没有恶魔刀，影响很小）。
- 测试缺口：
  - 异端与后座位胜负生产者的组合；
  - 通过真实死亡管道/白天处决验证呆瓜、月之子的决策与候选排除；
  - 通过真实夜晚调度验证月之子 `actsWhileDead`；
  - 网页 `projectSnapshot` / `journalRendering` 对新 key 的渲染。

## 已核对正确的部分

- 行动值 82（杂技演员）、218（月之子）、228（心上人）与 `docs/CharacterSkills.md:519,587,592` 及设计文档一致，首夜列均为空。
- `registry.ts:78-82` 与 `index.ts:13-21` 的注册/导出接线正确，名称唯一。
- `impaired` 判断、醉毒时不提问/不落记录的处理符合现有角色约定。
- 死亡管道先 `applyDeath` 再 `onDeath`，呆瓜/月之子的候选列表正确排除了刚死亡的自己。
- 月之子 `actsWhileDead` 使得夜晚死亡发生在 218 之前时能在当夜补刀。
- 月之子和杂技演员的击杀不带 `demon-ability`，士兵/僧侣不会误挡；保护管线仍可按通用规则介入。
- 心上人的醉酒效果不设时限、不因死亡清理，符合“开始醉酒”的文本。
- 新增测试覆盖了五个角色的基本触发、醉毒和基本判词场景。

## 建议处理顺序

1. 问题 3（网页补齐角色，先恢复可玩性）；
2. 问题 2（异端最终结论修正，避免规则错误）；
3. 问题 4（日志/结算映射）；
4. 问题 5（公开选择的语义或文案）；
5. 问题 6（边界处理与测试补齐）。