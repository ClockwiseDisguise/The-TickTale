# Phase 3 开发推进方案（8 个角色）

目标：集中改造 **批量换角事务、两段式开局、白天提名/投票策略化、端到端盲投可见性** 四块引擎主干模块，分 3 个批次完成 **8 个角色**（1 个 B 组 + 7 个 C 组核心角色）。

---

## Batch 3A：原子批量换角事务 + 后置首夜设置（3 个）

### 引擎改造原语

1. **原子批量换角事务**（[role-change.ts](../../../../packages/core/src/rules/role-change.ts)、[context.ts](../../../../packages/core/src/engine/context.ts)）：
   - 新增 `changeRolesBatch(state, deps, mutations: readonly { seat: number; nextRole: RoleId }[])` 四步事务：
     1. **终态校验**：基于所有变更应用后的最终角色表校验唯一性与相克（支持 A↔B 互换角色，不会因逐个串行替换的中间态重名而报错）；
     2. **批量收尾**：对所有实际变更的座位按序触发旧角色的 `onAbilityLost({ reason: 'roleChange' })` 并撤销旧角色授予的 `grantedAbilities`；
     3. **原子提交**：一次性写入新 `player.role`、推进 `abilityInstanceId`、写 `truth` 日志 `identity.changed`；
     4. **统一重排**：对 `NightScheduler` 批量重排未过时段（并处理新角色的 `onSetup` 与首夜能力补排），最后统一派发 `onRoleChanged`。
   - 保留玩家原阵营（不因换角无故重置），并在 `PluginContext` 暴露 `ctx.changeRoles(mutations)`。

2. **两段式开局 / 后置首夜设置**（[game-engine.ts](../../../../packages/core/src/engine/game-engine.ts)、[night-scheduler.ts](../../../../packages/core/src/night/night-scheduler.ts)）：
   - 打破“发牌即冻结全部角色”的单一路径：允许特定恶魔（Kazali）声明 `setup.deferredMinionSetup: true`，发牌阶段先分配善良玩家与恶魔自身，首夜 0 槽（早于 `systems` 邪恶互认与伪装发放）先运行该恶魔的爪牙指派，调用 `changeRolesBatch` 覆盖目标座位角色并翻转阵营为 `evil`，随后再执行被替换座位的清理、新爪牙 `onSetup` 以及统一的邪恶互认与伪装发放。

### 角色实现

- **22. 工程师 Engineer（镇民）**：
  - `onFirstNight` / `onNight`：每局一次可选发动，二选一：
    - 选出与当前在场爪牙人数相等的一组爪牙角色（允许互换、不重复）；
    - 或选出一个新的恶魔角色。
  - 由说书人决定具体对应哪几位现有爪牙/恶魔座位变成所选角色（人数与恶魔/爪牙类别不变），统一调用 `ctx.changeRoles(mutations)`。
  - **相克边界**：与 Legion、Summoner、Riot、Lil' Monsta 等未实现特殊恶魔/爪牙的转换相克暂标 `unsupported`，开局拦截；与 Heretic 的禁止组合遵循开局/换角约束。

- **23. 帽匠 Hatter（外来者）**：
  - 监听 `onDeath`：记录“帽匠于今日/今夜死亡（且死亡瞬间清醒有效）”的当夜触发标志（注意：死后才变成帽匠不触发）。
  - 当夜专用时段（`actsWhileDead: true`）：逐一询问场上存活/符合条件的爪牙与恶魔玩家是否选择新的同类型角色（爪牙换爪牙、恶魔换恶魔，允许保持不变）；收集完所有选择后，校验最终方案无重复角色，一次性调用 `ctx.changeRoles(mutations)`（支持邪恶玩家之间互换角色）。
  - **相克边界**：默认不启用跨类型互换的可选规则；与 Legion、Leviathan、Lil' Monsta、Summoner 的相克按实现状态登记。

- **24. 卡扎力 Kazali（恶魔）**：
  - `setup: { outsiderDelta: 'any', deferredMinionSetup: true }`。
  - 首夜 0 槽（仅开局是 Kazali 时触发，局中变成 Kazali 不重选）：由 Kazali 选定哪些玩家成为哪些爪牙（不可重复爪牙，目标数量按当前人数基础爪牙数计算），通过 `ctx.changeRoles` 与 `ctx.changeAlignment` 落实，并回退被替换掉的善良角色所带来的开局标记（如 Bounty Hunter 的邪恶镇民标记）。
  - 其余夜晚（`onNight`）：标准单目标恶魔夜杀。
  - **相克边界**：Marionette 邻座约束、Bounty Hunter / Huntsman / Choirboy 被替换后的设置回退、Summoner 多恶魔相克。

---

## Batch 3B：白天提名 / 投票策略化与后置窗口（3 个）

### 引擎改造原语

将 [nomination.ts](../../../../packages/core/src/day/nomination.ts)、[voting.ts](../../../../packages/core/src/day/voting.ts)、[execution.ts](../../../../packages/core/src/day/execution.ts) 中写死的默认规则抽为可插拔策略：

1. **提名策略（`passive.nominationPolicy`）**（[hooks.ts](../../../../packages/core/src/plugin/hooks.ts)、[nomination.ts](../../../../packages/core/src/day/nomination.ts)）：
   ```ts
   interface NominationPolicy {
     readonly maxNominationsPerDay?: number;  // 默认 1；Banshee 激活后为 2
     readonly maxNominationsPerGame?: number; // 默认无限；Golem 为 1
     readonly allowWhileDead?: boolean;       // 默认 false；Banshee 激活后为 true
   }
   ```
   - `assertCanNominate` 不再硬编码“活人且今日未提名”，改为先聚合该座位活跃能力的 `nominationPolicy`；同时注意对外错误与按钮可见性不泄漏隐藏身份（如 Golem 义务/限制与伪装入口分离）。

2. **投票策略（`passive.votePolicy`）**（[hooks.ts](../../../../packages/core/src/plugin/hooks.ts)、[voting.ts](../../../../packages/core/src/day/voting.ts)）：
   ```ts
   interface VotePolicy {
     readonly maxVotesPerNomination?: number; // 默认 1；Banshee 激活后为 2（支持 0/1/2 票）
     readonly consumeDeadVote?: boolean;      // 默认 true；Banshee 激活后为 false
   }
   ```
   - 投票决策答案从固定 `'inFavor'` 扩展兼容 `{ votes: number }`（`'inFavor'` 视为 `{ votes: 1 }` 保持向后兼容），定格时写入 `VoteBallot.votes`，仅当 `consumeDeadVote !== false` 时扣减 `player.votes`。

3. **计票后同步拦截窗口（`hooks.onPostVote`）**（[nomination.ts](../../../../packages/core/src/day/nomination.ts)、[day-bus.ts](../../../../packages/core/src/day/day-bus.ts)）：
   - 在 `runVoting` 完成 `settleVotes` 并算出最终 `ballots` 之后、落定 `pendingExecution` 之前，向声明了 `onPostVote` 的活跃能力提供同步裁决窗口；若返回 `{ immediateExecution: nominee }`，直接绕过半数门槛进入标准 `executeSeat` 处决管道并关闭当日提名。

### 角色实现

- **25. 魔像 Golem（外来者）**：
  - `passive.nominationPolicy`：声明整局提名上限 `maxNominationsPerGame: 1`（用 `ctx.state` 记录是否已用掉唯一一次提名，醉毒与否按规则在发起时记账）。
  - `onNomination`：当 `event.nominator.seat === ctx.self.seat` 且能力清醒有效时，查询 `event.nominee` 的登记类型：若 `team !== 'demon'`，直接调用 `ctx.kill(event.nominee)`，**不返回 `immediateExecution`**，让本次提名照常继续投票流程。
  - **验收重点**：不是立即处决；防死（如 Soldier/Tea Lady/Devil's Advocate）与误登记（Spy/Recluse）正常生效；已用完 1 次提名后的拦截与身份保密边界。

- **26. 报丧女妖 Banshee（镇民）**：
  - `actsWhileDead: true`。
  - `onDeath`：仅当被真实恶魔能力杀死（`event.tags.includes('demon-ability')` 且清醒有效）时激活死后能力，通过 `ctx.announce(...)` 向所有玩家公开报丧女妖身份与触发状态。
  - 激活后生效：
    - `passive.nominationPolicy` 返回 `{ allowWhileDead: true, maxNominationsPerDay: 2 }`；
    - `passive.votePolicy` 返回 `{ maxVotesPerNomination: 2, consumeDeadVote: false }`。
  - 复活时（`onRevived`）清除死后激活状态，恢复普通活人规则。
  - **验收重点**：每次提名自由选 0/1/2 票、绝不误扣死票、非恶魔击杀（处决/爪牙杀）不触发、涡流下公开死讯例外、与 Leviathan / Riot 的额外触发相克。

- **27. 维齐尔 Vizier（爪牙）**：
  - 开局公开身份：首夜前/发牌后写入公开身份公告（所有玩家投影可见其为维齐尔，相克例外如 Magician 另行处理）。
  - `passive.deathImmunity`：当 `phase === 'day'` 且能力有效时阻止针对自身的所有死亡（含处决与白天能力击杀；注意 `pierce` 与失去能力后的白天存活边界）。
  - `onPostVote`：检查本次投票的 `ballots` 中是否至少有一名**登记善良**的投票者（按是否投出赞成票判断，不把被管家/其他能力改为 0 票的善良投票误判为未投）；满足时向维齐尔开立同步决策点询问是否立即处决被提名者，确认则返回 `{ immediateExecution: event.nominee }`。
  - **相克边界**：补通已登记为 `unsupported` 的 [vizier/alsaahir.ts](../../../../packages/characters/src/interactions/vizier/alsaahir.ts) 与 [vizier/fearmonger.ts](../../../../packages/characters/src/interactions/vizier/fearmonger.ts)（维齐尔不得强制处决其所知的恐惧之灵目标）；与 Magician、Politician、Zealot、Lil' Monsta 的相克按状态登记。

---

## Batch 3C：端到端盲投可见性 + 跨日终局与无夜杀相克（2 个）

### 引擎改造原语

1. **端到端投票可见性策略（`passive.voteVisibility`）**（[voting.ts](../../../../packages/core/src/day/voting.ts)、[journal/index.ts](../../../../packages/core/src/journal/index.ts)、[projector.ts](../../../../packages/core/src/view/projector.ts)、`packages/room`）：
   - 投票开始前聚合活跃能力的 `voteVisibility`：任一返回 `'blind'` 即进入盲投模式。
   - **四层同步脱敏**（绝不仅靠前端隐藏 UI）：
     1. 房间会话层：指针扫过期间不向玩家广播实时举手状态；
     2. 日志层：`vote.cast` 与 `vote.settled` 在盲投时按 `audience: 'truth'` 记录明细与票数，公开投影仅展示“已完成投票，结果保密”，且推迟公开展示死票消耗；
     3. 玩家视图与 AI 观察层：`projector.ts` 在盲投期间隐藏 `pendingExecution` 与票数明细；
     4. 真实结算层：服务端照常计票、结算 `pendingExecution` 与处决，只在真正处决发生时按标准流程公布结果。

2. **跨日终局检查与无夜杀剧本相克钩子**（[game-loop.ts](../../../../packages/core/src/engine/game-loop.ts)、[interactions](../../../../packages/characters/src/interactions/leviathan)）：
   - 利用 Phase 2E 升级后的四阶段终局管线，支持按 `state.dayNumber` 在 `dusk` 检查点触发日期终局。
   - 为无夜杀恶魔提供统一相克查询（如 Farmer、King、Mayor、Ravenkeeper、Sage、Soldier、Monk 等依赖夜间死亡的角色补偿规则）。

### 角色实现

- **28. 街头风琴手 Organ Grinder（爪牙）**：
  - 按官网当前版本实现（**不**沿用旧版“对自己提名只在自己投票时计数”规则）。
  - `onFirstNight` / `onNight`：每夜选择自己是否自醉至黄昏（`ctx.effects.create({ target: ctx.self.seat, kind: 'drunk', key: 'organ-grinder-self' })`，在 `onDusk` / `onAbilityLost` 清理）。
  - `passive.voteVisibility`：清醒存活时返回 `'blind'`，自醉或被外部醉毒时返回 `'public'`。
  - **验收重点**：端到端协议、日志、死票扣除时机与 AI 观察全部脱敏；自醉结束于黄昏；与 Butler、Alchemist、Vizier 的相克验证。

- **29. 利维坦 Leviathan（恶魔）**：
  - 开局公开在场（发牌后向全员广播利维坦在场，每日公告当前天数）。
  - 无常规夜杀（不注册常规 `onNight` 击杀）。
  - 监听 `onExecution`：按**处决当时的登记阵营**统计被处决的善良玩家数（被处决但未死同样计入）；累计 `> 1` 名善良玩家被处决时，通过 `winClaim` 宣告邪恶获胜。
  - `winClaim`（`trigger === 'dusk'`）：第 5 天黄昏结束且利维坦仍在场有效时，宣告邪恶获胜。
  - **相克边界**：补通已建目录的 [leviathan/farmer.ts](../../../../packages/characters/src/interactions/leviathan/farmer.ts) 与 [leviathan/king.ts](../../../../packages/characters/src/interactions/leviathan/king.ts)，并逐条核对 Mayor、Soldier、Monk、Innkeeper、Ravenkeeper、Banshee、Pit-Hag（禁止第 5 天后创造）等官方相克。

---

## 推荐执行顺序

1. **先做 Batch 3B**（白天策略化 + Golem / Banshee / Vizier）：直接清零最后一个纯提名类 B 组角色（Golem），同时验证提名/投票策略插槽。
2. **接着做 Batch 3A**（批量换角事务 + 后置开局 + Engineer / Hatter / Kazali）：把事务型换角与两段式开局一次打通。
3. **最后做 Batch 3C**（盲投可见性 + 跨日终局 + Organ Grinder / Leviathan）：涉及房间/投影脱敏与大量利维坦相克补偿，单独收口回归最稳妥。
