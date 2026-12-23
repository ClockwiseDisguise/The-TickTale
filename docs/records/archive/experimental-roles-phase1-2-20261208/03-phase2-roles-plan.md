# Phase 2 开发推进方案（10 个角色）

实施更新（2026-12-08）：本阶段后端已落地，以下接口草案以正式代码为准。实际交付与验收边界见 [实施报告](04-implementation-report.md)。

目标：通过 **5 项轻量、正交的小型引擎补丁**，并行解锁 **10 个角色**（含剩余 2 个发言类 B 组角色 + 8 个高频 C 组角色），同时补齐登记、禁用、开局校验与终局四阶段四块通用底座。

---

## Batch 2A：外部登记覆盖 + 正交能力禁用层（2 个）

### 引擎小原语
1. **外部登记覆盖**（[hooks.ts](../../../../packages/core/src/plugin/hooks.ts)、[identity-registration.ts](../../../../packages/core/src/registration/identity-registration.ts)）：
   - 在 `PassiveModifier` 新增：
     ```ts
     externalIdentityRegistration?(
       ctx: PluginContext,
       target: PlayerRef,
       event: IdentityRegistrationEvent,
       current: RegisteredIdentity,
     ): RegisteredIdentity | Promise<RegisteredIdentity>;
     ```
   - `identity-registration.ts` 在目标自身应答链结束后，遍历场上活跃能力执行 `externalIdentityRegistration`（同样纳入 `registration-options.ts` 候选枚举）。
2. **正交能力禁用层**（[status-effects.ts](../../../../packages/core/src/status/status-effects.ts)、[ability-presence.ts](../../../../packages/core/src/plugin/ability-presence.ts)）：
   - 在 `GameState` 增加 `silencedAbilities?: { sourceSeat, sourceInstance, targetSeat, teams? }[]`（独立于 `drunk`/`poisoned`，不触发 `onStatusChanged` 醉毒统计）。
   - `abilityPresent` 与 `grantedAbilityPresent` 检查目标是否被活跃来源禁用；来源死亡、换角或醉毒时自动挂起/解除禁用。

### 角色实现
- **12. 狼人 Lycanthrope（镇民）**：
  - 开局/首夜选定一名善良玩家为 Faux Paw，通过 `passive.externalIdentityRegistration` 将其对外登记为邪恶（不改变真实胜负阵营）。
  - `onNight` 选一名活人：按登记阵营若为善良则提交 `ctx.kill(target)`；仅当该目标**实际死亡**时记录本夜生效，通过已有的 `passive.suppressDeath` 阻止当夜 `demon-ability` 致死（不阻止恶魔选人或投毒）。
- **13. 传教士 Preacher（镇民）**：
  - `onFirstNight` / `onNight` 选一名玩家；若为爪牙（按登记或真实规则口径固定），写入 `silencedAbilities` 并通过 `ctx.informAbilityPlayer` 私密告知其已被传教。
  - 此前选中的爪牙持续被禁用，直到传教士死亡、换角或醉毒（恢复后继续禁用）。

---

## Batch 2B：能力实例细节增强（2 个）

### 引擎小原语
1. **处决致死因果快照**（[execution.ts](../../../../packages/core/src/day/execution.ts)、[hooks.ts](../../../../packages/core/src/plugin/hooks.ts)）：
   - 在 `ExecutionEvent` 中补充 `readonly died?: boolean`（兼容手动旧事件，生产事件必填） 与 `readonly deceasedIdentity?: { role: RoleId; team: Team; alignment: Alignment }`，精确区分“被处决且死亡”与“被处决但防死/处决尸体”。
2. **说书人改选拦截钩子**（[context.ts](../../../../packages/core/src/engine/context.ts)、[granted-ability.ts](../../../../packages/core/src/plugin/granted-ability.ts)）：
   - `GrantedAbility` 增加可选 `allowStorytellerOverrideChoice?: boolean`。启用时，当玩家经 `ctx.choose` 提交目标后，先开一个说书人确认/改选点（默认保留玩家选择，或由说书人要求替换目标）。

### 角色实现
- **14. 食人族 Cannibal（镇民）**：
  - 监听 `onExecution`：仅当 `event.died === true` 时更新最近处决致死者：
    - 先 `revokeAbility` 撤销上一次授予的能力；
    - 若死者为善良（按登记）：解除自身食人族中毒，调用 `ctx.grantAbility!({ role: event.deceasedIdentity.role, hiddenFromOwner: true })`；
    - 若死者为邪恶：对自己施加来源化中毒（持续到下一名善良玩家因处决而死），并按规则以 `simulated` 模式伪装交互。
  - 玩家认知投影严格遵循 `hiddenFromOwner`，不向食人族暴露获得的真实角色。
- **15. 炼金术士 Alchemist（镇民）**：
  - `onSetup` / `onFirstNight`：说书人选定一个爪牙角色（按官网新版允许与在场爪牙重复），私密告知炼金术士，并调用 `ctx.grantAbility!({ role: minionId, impairmentMode: 'owner', allowStorytellerOverrideChoice: true })`。
  - 确认不触发邪恶互认；补齐与 Spy / Widow / Summoner / Marionette 等相克登记。

---

## Batch 2C：发言证据确认流（2 个）

### 引擎小原语
- **说书人发言证据确认命令**（[command.ts](../../../../packages/core/src/engine/command.ts)、[game-loop.ts](../../../../packages/core/src/engine/game-loop.ts)）：
  - 新增通用命令 `recordPhraseTrigger { seat, phraseKey, channel: 'public' | 'private', count?: number, intentId }`（说书人一键确认，前端/房间层可做关键词高亮提示，但不靠纯正则自动裁决）。
  - 写入 `truth` 日志并派发到关心短语触发的活跃能力钩子 `onPhraseTriggered`。

### 角色实现
- **16. 梅泽佩莱斯 Mezepheles（爪牙）**：
  - `onFirstNight`：说书人定下秘密词并私密告知梅泽佩莱斯。
  - `onPhraseTriggered`：公开或私下均可，首个登记善良玩家触发且整局未消费时，记录 `pendingConvertSeat`；当夜 `onNight` 若梅泽佩莱斯能力有效，调用 `ctx.changeAlignment(target, 'evil')` 并通知目标，消费唯一机会（醉毒失败时按固定规则处理消费，不向梅泽佩莱斯透露是否转化成功）。
- **17. 牙噶巴卜 Yaggababble（恶魔）**：
  - `onFirstNight`：说书人定下秘密短语并私密告知牙噶巴卜。
  - `onPhraseTriggered`：仅统计牙噶巴卜**白天公开**说出短语的确认次数，累加当天的 `deathAllowance`。
  - 说书人可在白天或当夜黎明前的任意时机通过决策/命令消耗额度提交 `ctx.kill(target, { tags: ['demon-ability'] })`，黎明清零未用额度；Exorcist 阻止的是当夜击杀而非仅取消唤醒。

---

## Batch 2D：开局配比与拓扑校验扩展（2 个）

### 引擎小原语
- **开局声明式约束扩展**（[setup-character-rules.ts](../../../../packages/core/src/rules/setup-character-rules.ts)、[game-setup.ts](../../../../packages/core/src/rules/game-setup.ts)）：
  1. `maxInstances?: number`：允许特定角色在开局出现超过 1 次（Village Idiot 声明 `maxInstances: 3`，其余角色默认仍为 1）。
  2. `seatTopology?: 'evil-contiguous-demon-interior'`：校验环形座位表上所有邪恶角色（`team === 'minion' | 'demon'`）首尾连续，且声明该规则的恶魔不位于连续区间端点（左右两邻座均为邪恶角色）。

### 角色实现
- **18. 村夫 Village Idiot（镇民）**：
  - `setup: { maxInstances: 3 }`。
  - 首夜开始前（`onSetup` / 统一初始化）：若场上存在 `>= 2` 名村夫，由说书人指定恰好 1 名村夫获得永久醉酒标记（且清醒村夫死亡不自动治愈该醉酒村夫）；若仅 1 名村夫则清醒。
  - `onFirstNight` / `onNight`：选一名玩家，得知其登记阵营。
- **19. 堤丰之首 Lord of Typhon（恶魔）**：
  - `setup: { minionDelta: 1, outsiderDelta: 'any', seatTopology: 'evil-contiguous-demon-interior' }`。
  - `onNight`：标准单目标恶魔夜杀；注意环形首尾跨界连续校验，以及与 Summoner 创造时的邻座改角相克登记。

---

## Batch 2E：终局四阶段升级（2 个）

### 引擎小原语
- **四阶段终局管线**（[win-condition.ts](../../../../packages/core/src/rules/win-condition.ts)、[hooks.ts](../../../../packages/core/src/plugin/hooks.ts)）：
  1. **Base & Claims**：基础胜负 + `winClaim` 聚合（同层善良优先）；
  2. **Defer & Constraints**：`winCondition`（主谋延后等）；
  3. **Global Transforms**：新增 `hooks.winTransform?(ctx, verdict)`，独立于座位顺序执行全局胜负翻转；
  4. **Individual Resolution**：在 `GameVerdict` 上新增可选 `readonly playerVerdicts?: Readonly<Record<number, 'win' | 'lose'>>`，新增 `hooks.onFinalVerdict?(ctx, verdict)` 用于终局个人阵营转换与胜负覆写。

### 角色实现
- **20. 异端分子 Heretic（外来者）**：
  - `actsWhileDead: true`。
  - 实现 `hooks.winTransform`：当 `verdict !== null` 且自身未醉毒时，将 `winner` 在 `'good'` 与 `'evil'` 之间互换，并记录 `reason: 'heretic-inverted'`。
  - 登记官方禁止同场相克（与 Widow、Spy、Baron、Godfather、Pit-Hag 等开局/换角约束）。
- **21. 政客 Politician（外来者）**：
  - `actsWhileDead: true`。
  - 实现 `hooks.onFinalVerdict`：当原所属阵营落败且自身未醉毒时，开立说书人裁决点询问“政客是否是导致己方落败的首要责任者”；若是，则在 `playerVerdicts` 中将其转为获胜并记录最终阵营转换（不以发言数或票数机械替代裁决）。

---

## 推荐执行顺序

Batch 2A → 2B → 2C → 2D → 2E 彼此完全正交，可按以下优先级推进：
1. **先做 2A + 2B**（补完能力系统的最后两块拼图：外部登记、能力禁用、处决因果、改选拦截）；
2. **接着做 2C**（彻底清零剩余的语音/发言类 B 组角色）；
3. **最后做 2D + 2E**（完善开局校验与终局四阶段模型，为 Phase 3 的 Leviathan / Kazali / Engineer 铺平道路）。
