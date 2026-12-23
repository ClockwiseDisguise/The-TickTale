# Phase 1 开发推进方案（11 个角色）

实施更新（2026-12-08）：本阶段后端已落地，以下设计随实现修正。实际交付与验收边界见 [实施报告](04-implementation-report.md)。

目标：依托现有引擎能力与已落地的 `GrantedAbility` / `STORYTELLER_SEAT = 0` 底座，在几乎不动核心执行器的前提下，分 3 个批次完成 **11 个角色**（7 个 B 组 + 4 个降维后的 C 组角色）。

---

## Batch 1A：B 组常规独立角色（4 个）

### 1. 解谜大师 Puzzlemaster（外来者）
- **规则要点**：开局令一名玩家持续醉酒（即使自己死亡也不解除）；每局一次公开/私下猜测谁是这名醉者，猜中得知恶魔，猜错获得错误信息，且不知道自己是否猜中。
- **实现设计**：
  - `onSetup`（准备首夜或局中首次获得）：说书人选定目标，通过 `ctx.effects.create({ target, kind: 'drunk', key: 'puzzlemaster-drunk' })` 施加持续醉酒并记录目标座位。
  - `onAbilityLost`：**关键区分** `event.reason === 'death'`（保留醉酒效果）与 `event.reason === 'roleChange'`（结束醉酒效果）。
  - 白天猜测：通过 `dayAbilities.visits`（或声明式私访）消费一次性 `usesRemaining`，按是否命中自己造成的醉者分支：命中且清醒给出恶魔座位（遵循登记）；猜错/醉毒/涡流走错误信息计划。
- **验收重点**：死后醉酒不解但本人不能再猜；猜的是自己造成的醉者而非其他来源醉者；换角清理醉酒；醉毒与涡流下的错误输出。

### 2. 痢蛭 Lleech（恶魔）
- **规则要点**：首夜选择一名玩家作为宿主（开局允许已死亡）并使其中毒；宿主存活时自己不能死亡，宿主死亡则自己死亡；其余夜晚正常选人击杀。
- **实现设计**：
  - `onFirstNight`：开局可选任意玩家，局中获得则选存活玩家，记录 `hostSeat` 并挂上来源化中毒（自己醉毒时暂停/恢复）。
  - `passive.deathImmunity`：当宿主存活且痢蛭自身未醉毒时，阻止针对自己的所有死亡意图（`pierce` 按管道阶段 2 正常穿透，遵循官方规则）。
  - `onOtherDeath`：监听 `event.player.seat === hostSeat`，宿主真实死亡时立刻对自身提交 `ctx.kill(ctx.self, { tags: ['pierce'] })`（防止自免疫卡死）。
  - `onNight`：常规恶魔夜杀（复用 `confirmAction` + `attack.record`）。
- **验收重点**：宿主死后痢蛭联动死亡的先后次序与两人终局；局中变成痢蛭时需补选存活宿主；Slayer 射杀宿主与 Mastermind 延后终局的相克验证。

### 3. 食人魔 Ogre（外来者）
- **规则要点**：自己的首夜选择另一名玩家，立即变成对方阵营且自己不得知结果；即使自身醉酒或中毒，这次选人与阵营变化仍生效。
- **实现设计**：
  - 复用 `ctx.changeAlignment(target, alignment)` 现有语义：仅写真实状态与 `truth` 日志，通知由角色显式发出，无须新增 `silent` 参数。
  - `onFirstNight`（含局中首次获得）：选择除自己外的另一名玩家，读取其登记阵营（Spy 固定登记邪恶、Recluse 登记邪恶时按规则处理），**跳过 `impaired(ctx)` 拦截**直接调用 `ctx.changeAlignment(ctx.self, targetAlignment)`。
- **验收重点**：自身醉毒时仍生效；不向食人魔发送阵营变化通知；不混入“持续跟随朋友改阵营”的可选规则；Pit-Hag / Boffin 相关相克登记。

### 4. 赏金猎人 Bounty Hunter（镇民）
- **规则要点**：开局有一名镇民为邪恶阵营；首夜得知一名邪恶玩家，该玩家死亡后当夜再得知另一名邪恶玩家。
- **实现设计**：
  - 复用已有 `one-evil-townsfolk` 开局声明，在 `onSetup` / 互认阶段确保邪恶镇民收到正确的邪恶阵营认知。
  - 私有状态维护 `knownSeats: number[]`（已告知过的玩家，防重复）与 `currentTargetSeat?: number`（当前追踪目标）。
  - `onOtherDeath`：当 `event.player.seat === currentTargetSeat` 时标记 `pendingNext = true`；`onNight` 在 `pendingNext` 为真时再告知一名未曾告知的登记邪恶玩家（若因醉毒给出错误目标，该错误目标死亡同样推进链条）。
- **验收重点**：不重复告知同一玩家；误登记与醉毒目标死亡推进；哲学家获得能力与 Kazali 替换时的相克边界。

---

## Batch 1B：B 组联动角色（3 个）

### 5–6. 巡山人 Huntsman（镇民） + 落难少女 Damsel（外来者）
- **规则要点**：
  - Damsel：所有爪牙开局得知其在场；任意爪牙白天可公开猜测落难少女，所有爪牙合计仅 1 次机会，猜中则落难少女阵营落败，猜错亦消耗。
  - Huntsman：开局补入 Damsel（已有不重复加入）；每局一次夜间选一名活人，若为 Damsel，立即由说书人变为一名不在场镇民。
- **实现设计**：
  - **Damsel**：
    - 首夜通过 `informPlayer` 通知所有存活/在场爪牙（注意屏蔽 Marionette，避免暴露其身份）。
    - `dayAbilities.declarations` 声明公开 `roleGuess`（允许任意玩家伪装声明以防泄密）；用 `ctx.gameFlags` 维护全局 `damselGuessSpent`（仅真实爪牙且 Damsel 存活/能力有效时消耗并判定）；猜中时记录状态并通过 `winClaim` 宣告落难少女对立阵营获胜。
  - **Huntsman**：
    - 复用已有 `extraRoles: ['damsel']`；`onFirstNight` / `onNight` 可选执行一次性选活人；命中登记为 Damsel 的目标时，由说书人选一名不在场镇民并调用 `ctx.changeRole(target, newRole)`（触发新角色首次行动）。
- **相克边界**：Spy / Widow 曾在场时 Damsel 中毒（接入 `interactions/widow/damsel.ts` 与 `interactions/spy/`）；Marionette 认知 Huntsman 时的设置相克；Pit-Hag 创造 Damsel 由说书人选人。

### 7. 提线木偶 Marionette（爪牙）
- **规则要点**：以为自己是善良角色，实际是邪恶爪牙，所认为的善良能力无效；恶魔知道谁是提线木偶；开局必须与恶魔邻座。
- **实现设计**：
  - 复用 `Drunk` 的模拟认知模式：`onSetup` 选定不在场善良角色作为认知身份，返回覆盖的 `{ role: disguise, alignment: 'good' }`；夜间通过 `onNightSchedule` 挂 `ctx.simulate(disguise, ...)` 跑假行动（不产生真实效果）。
  - 复用 `systems` 互认架构：恶魔互认名单标出 Marionette，普通爪牙互认与 Snitch 伪装发放排除 Marionette（防止暴露）。
  - 开局校验补齐 `demon-neighbor` 邻座约束与认知身份的设置相克（如 Balloonist / Huntsman）。
- **相克边界**：与 Magician、Poppy Grower、Snitch、Huntsman、Balloonist 的相克逐条核对；涉及未实现恶魔（Lil' Monsta / Kazali）的暂标 `unsupported`。

---

## Batch 1C：解耦红利角色（4 个，原 C 组降级）

### 8. 瘟疫医生 Plague Doctor（外来者）
- **规则要点**：自己死亡时，说书人获得一个爪牙能力并在余下游戏中使用。
- **实现设计**：
  - `onDeath`：若能力清醒有效，由说书人选择一个爪牙角色（允许在场）：
    - **直接行使型爪牙**（Poisoner、Assassin、Cerenovus、Devil's Advocate、Witch、Pit-Hag、Widow 等）：调用 `ctx.grantAbility!({ seat: STORYTELLER_SEAT, role: minionId, impairmentMode: 'none', persistAfterGranterDeath: true })`。
    - **相克转交型爪牙**（Fearmonger、Goblin、Scarlet Woman、Evil Twin、Baron 等）：走 `interactions/plague-doctor/` 策略，直接调用 `ctx.grantAbility!({ seat: chosenLivingMinionSeat, role: minionId, impairmentMode: 'owner', persistAfterGranterDeath: true })` 或执行一次性效果（Baron 转换外来者）。
- **验收重点**：死后 `seat = 0` 能力正常唤醒并由说书人选人；不污染 `nightAwakened`；瘟疫医生醉毒死亡不触发；已有 `interactions/plague-doctor/fearmonger.ts` 与 `goblin.ts` 从 `unsupported` 升级为 `automatic`。

### 9. Boffin（爪牙）
- **规则要点**：恶魔额外拥有一个不在场善良角色的能力，双方都知道是什么；恶魔自身醉酒或中毒时，该额外能力仍可生效。
- **实现设计**：
  - `onFirstNight`（或局中获得）：说书人选择一个不在场善良角色（排除相克禁止授予的列表），调用：
    ```ts
    await ctx.grantAbility!({
      seat: demonSeat,
      role: chosenGoodRole,
      impairmentMode: 'granter',
    });
    ```
    并分别向 Boffin 和恶魔发送私密通知。
  - 生命周期：Boffin 死亡或换角时引擎已自动触发 `onAbilityLost` 并撤销该能力；若恶魔换人（如 Scarlet Woman 接管、Imp 传位），通过 `onRoleChanged` 撤销旧恶魔的 `grant` 并为新恶魔重新授予。
- **验收重点**：恶魔醉毒时附加能力照常生效；Boffin 醉毒时附加能力失效；Boffin 死亡/换角时撤销并清理留下的持续效果；恶魔传位同步转移。

### 10. 小精灵 Pixie（镇民）
- **规则要点**：开始得知一个在场镇民角色；若曾疯狂地表现为该角色，对应玩家死亡后获得其能力。
- **实现设计**：
  - `onFirstNight`：说书人选择一个在场镇民角色并私密告知 Pixie，记录最初对应的 `targetSeat` 与 `targetRole`。
  - `onMadness`（或说书人裁决记录）：记录 Pixie 已满足“曾疯狂表现为 `targetRole`”。
  - `onOtherDeath`：当最初对应的 `targetSeat` 玩家死亡时，若 Pixie 清醒且曾满足疯狂条件（由说书人确认），调用 `ctx.grantAbility!({ role: targetRole, impairmentMode: 'owner' })`；Pixie 保持自身 `role: 'pixie'` 不变，不覆盖身份。
- **验收重点**：疯狂判定不依赖关键词硬匹配；目标玩家换角后仍按其死亡触发最初被指示的角色能力；获得首夜型镇民能力时当夜补跑；一次性次数独立隔离。

### 11. 隐士 Hermit（外来者）
- **规则要点**：同时拥有剧本上其他所有外来者的能力；开局可减少 0 或 1 名外来者。
- **实现设计**：
  - `setup: { outsiderDelta: [0, -1] }`。
  - `onSetup` / `onFirstNight`：遍历 `ctx.scriptRoles` 中除 `hermit` 外的所有已注册外来者，逐个调用 `ctx.grantAbility!({ role: outsiderId, impairmentMode: 'owner', persistAfterOwnerDeath: ... })`（对本来死后生效的能力如 Sweetheart/Saint/Klutz 保持对应生命周期）。
  - 若剧本包含 `drunk`：按官方规则由 `onSetup` 返回伪装身份覆盖认知，并挂载永久醉酒效果。
- **验收重点**：同时持有 2–4 个外来者能力时状态与一次性次数完全隔离；死后仅保留本可死后工作的能力；存在多能力冲突时（如多条 `onIdentityRegistration`）行为确定可测。
