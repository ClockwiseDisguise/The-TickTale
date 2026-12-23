# Phase 4 开发推进方案（7 个角色）

目标：基于现有 `DecisionGateway` 与行动卡体系，封装统一的**通用群体交互原语（`ctx.collectChoices`）**，并补齐**群体恶魔 / 恶魔代币 / 无恶魔开局**三类特殊恶魔形态，分 3 个批次完成 **7 个角色**（1 个 B 组 + 6 个 C 组角色）。

---

## Batch 4A：通用群体交互原语 + 白天群体表决/对决（3 个）

### 引擎改造原语

- **通用群体决策原语（`ctx.collectChoices`）**（[decision-gateway.ts](../../../../packages/core/src/ports/decision-gateway.ts)、[context.ts](../../../../packages/core/src/engine/context.ts)）：
  - 复用同一条 `DecisionGateway` 管道，向一组参与者开立带统一 `groupId` 的决策点，参与者直接在现有行动卡中完成点选；**绝不读写 `dayState.pendingExecution`，也不消耗 `player.votes` 死票**。
  - 支持 3 个正交参数：
    ```ts
    interface GroupChoiceRequest<TChoice> {
      readonly seats: readonly number[];
      readonly mode: 'parallel' | 'sequential';
      readonly visibility: 'sealed' | 'public';
      readonly prompt: string;
      readonly questionFor: (seat: number) => GroupChoiceQuestion;
      /** 仅告知房间层是否启动超时倒计时；core 本身不碰时钟，超时由房间层调用 gateway.abandon(id)。 */
      readonly timeoutMs?: number;
      /** 仅小怪宝等协商型场景启用：允许房间会话层在锁定前同步队友意向。 */
      readonly shareDrafts?: boolean;
    }
    ```
  - 断线重连与 AI 玩家天然复用 `PendingDecision` 恢复与标准选项决策链路；`DecisionGateway.resolve` 单次落定，保证盲选/限时决策锁定后不可反悔。

- **处决前/后拦截子流程挂点**（[execution.ts](../../../../packages/core/src/day/execution.ts)、[hooks.ts](../../../../packages/core/src/plugin/hooks.ts)）：
  - `hooks.onBeforeExecutionDeath?(ctx, event)`：处决成立后、提交死亡管道前运行，返回 `{ preventDeath: true }` 可使本次处决不致死（但 `dayState.executedToday` 仍置位，关闭当日提名）。

### 角色实现

- **30. 异教领袖 Cult Leader（镇民）**：
  - `onFirstNight` / `onNight`：检查左右存活邻座的登记阵营——若同阵营则变为该阵营，若异阵营由说书人裁决变为其中之一（`ctx.changeAlignment`）。
  - 白天组织加入邪教：通过 `dayAbilities.declarations` 声明公开“加入邪教”发起入口（全员可伪装发起以防泄密）；触发后调用 `ctx.collectChoices({ seats: allSeats, mode: 'parallel', visibility: 'public', ... })`，让全体玩家（含死者）二选一「加入 / 不加入」（不消耗死票）。
  - 若发起者为清醒有效的异教领袖，且**所有善良玩家**（按登记或固定官方口径）均选择加入，通过 `winClaim` 宣告异教领袖当前所属阵营获胜。
  - **相克边界**：Pit-Hag / Boffin 禁止自行转善的相关相克登记。

- **31. 精神病患者 Psychopath（爪牙）**：
  - 每天提名开始前：通过 `dayAbilities.declarations`（`stages: ['chat']`）声明公开选人击杀能力，任意玩家可伪装声明，真实清醒的精神病患者提交 `ctx.kill(target)`。
  - 被处决时：通过 `hooks.onBeforeExecutionDeath` 拦截，调用 `ctx.collectChoices({ seats: [ctx.self.seat, nominatorSeat], mode: 'parallel', visibility: 'sealed', ... })` 进行「石头 / 剪刀 / 布」盲选猜拳（自提名时由说书人代为对决）。
  - 仅当精神病患者猜拳落败时照常进入死亡管道；平局或获胜均返回 `{ preventDeath: true }` 存活，但当日处决已成立并关闭后续提名。
  - **验收重点**：平局存活、锁定手势重连不可改选、与 Lil' Monsta 持有者的处决例外。

- **32. 炸弹人 Boomdandy（爪牙）**：
  - 监听 `onExecution`（注意：被处决但未死仍可爆炸，按清醒有效状态判定）：
    1. 由说书人选出场上存活玩家，批量提交死亡意图使场上通常仅剩 3 名活人（保护/防死可能导致多于 3 人）；
    2. 调用 `ctx.collectChoices({ seats: allSeats, mode: 'parallel', visibility: 'public', timeoutMs: 10_000, ... })`，全体玩家（含无死票的死者）在 10 秒倒数内指向 1 名存活玩家；
    3. 统计票数，被最多玩家指向的唯一目标死亡；平票则无人死亡。
  - **验收重点**：不沿用旧版“一分钟”文本；不扣死票；倒数超时由房间层 `abandon` 驱动；断线重连后倒数一致。

---

## Batch 4B：夜间串行公告与私密交互（1 个）

### 引擎改造原语

- **夜间串行公告 + 私密选择**（复用 `ctx.collectChoices({ mode: 'sequential', visibility: 'sealed' })` + `ctx.announce`）：
  - 允许夜晚管线在单次行动内交替执行“公开发布目标公告 → 等待该目标私密提交生/死 → 立即执行 `kill`/`revive` → 再公告下一目标”，确保前一人决定前绝不泄漏后续目标。

### 角色实现

- **33. 哈迪寂亚 Al-Hadikhia（恶魔）**：
  - `onNight`（首夜除外）：可选最多 3 名玩家（可含死者，按顺序）。
  - 依次对每位目标：
    1. `ctx.announce` 公开选中该座位；
    2. 私密向该目标开立二选一行动卡（「选择生」/「选择死」）；
    3. 选「死」则立即提交 `ctx.kill(target, { tags: ['demon-ability'] })`；选「生」且当前已死则立即 `ctx.revive(target)`。
  - 全部 3 人结算完毕后，检查这 3 人当前是否**全部存活**（包括因防死/保护导致选死未死的情况）：若全部存活，则依次对 3 人提交致死结算。
  - **相克边界**：补通已建目录的 [al-hadikhia/princess.ts](../../../../packages/characters/src/interactions/al-hadikhia/princess.ts)，并处理 Mastermind、Scarlet Woman 相克及中途触发终局的收敛。

---

## Batch 4C：特殊恶魔形态与无恶魔开局（3 个）

### 引擎改造原语

1. **复合团队登记 & 群体共享能力**（[identity-registration.ts](../../../../packages/core/src/registration/identity-registration.ts)、[night-scheduler.ts](../../../../packages/core/src/night/night-scheduler.ts)）：
   - 允许角色声明复合登记（如 Legion 同时登记为 `demon` 与 `minion`）；
   - 群体共享夜杀通过单个共享行动槽（或 `gameFlags` 标记当夜已执行）确保多名 Legion 仅触发一次统一夜间击杀决策，而非每人杀一次。

2. **恶魔代币与玩家角色解耦（`GameState.demonHolderSeat`）**（[game-state.ts](../../../../packages/core/src/domain/game-state.ts)、[win-condition.ts](../../../../packages/core/src/rules/win-condition.ts)）：
   - `GameState` 增加可选 `demonHolderSeat?: number`；基础胜负（恶魔全灭判定）与恶魔登记查询统一识别“真实 `team === 'demon'` 座位 ∪ `demonHolderSeat`”，使照看者保留自身原有角色与能力。

3. **无恶魔开局承诺期（Summoner）**（[setup.ts](../../../../packages/core/src/rules/setup.ts)、[win-condition.ts](../../../../packages/core/src/rules/win-condition.ts)）：
   - 允许 Summoner 声明 `setup.noStartingDemon: true`；基础胜负在“开局无恶魔且 Summoner 尚未到第 3 夜”期间不触发 `all-demons-dead`，但当 Summoner 在造出恶魔前死亡或永久失去创造能力时，由 Summoner 的 `winCondition` 判定善良获胜。

### 角色实现

- **34. 军团 Legion（恶魔）**：
  - 复用并完善已有 `majority-self` 开局配比校验（多数玩家为军团，其余为善良）。
  - `onIdentityRegistration`：同时可登记为恶魔与爪牙。
  - `passive.voteSettlement`：检查 `draft.ballots`，若本次投票中**没有任何登记善良的玩家投出赞成票**，返回 `true` 使整项提名作废（票数归零）。
  - `onNight`（首夜除外）：共享单次说书人裁决，可决定当夜是否有一名玩家死亡。
  - **相克边界**：补通 [magician/legion.ts](../../../../packages/characters/src/interactions/magician/legion.ts)，处理 Engineer / Hatter / Summoner 批量变军团及 Preacher / Minstrel 例外。

- **35. 小怪宝 Lil' Monsta（恶魔）**：
  - `setup: { minionDelta: 1, noStartingDemon: true }`（小怪宝不是占座角色，而是通过 `demonHolderSeat` 流通的恶魔代币）。
  - 每夜照看时段：调用 `ctx.collectChoices({ seats: livingMinions, mode: 'parallel', visibility: 'public', shareDrafts: !poppyGrowerActive })`：
    - 房间层在 `shareDrafts: true` 时于行动卡内实时同步同组爪牙意向（AI 爪牙可读取队友意向配合收敛）；Poppy Grower 在场时 `shareDrafts: false` 退化为纯盲选；
    - 全部爪牙意见一致则直接更新 `state.demonHolderSeat`，出现分歧或超时则交由说书人最终指定。
  - 其余夜晚（首夜除外）：说书人可决定一名玩家死亡；当前 `demonHolderSeat` 死亡时按基础规则触发善良获胜（除非 Scarlet Woman 接管）。
  - **相克边界**：补通 [lil-monsta/magician.ts](../../../../packages/characters/src/interactions/lil-monsta/magician.ts) 与 [lil-monsta/poppy-grower.ts](../../../../packages/characters/src/interactions/lil-monsta/poppy-grower.ts)，处理 Scarlet Woman、Psychopath、Vizier 持有例外。

- **36. 召唤师 Summoner（爪牙）**：
  - `setup: { noStartingDemon: true }`。
  - 首夜：通过伪装发放服务获得 3 个不在场善良角色作为伪装。
  - 第 3 夜（`nightNumber === 3`）：选一名玩家（可含自己或死者）和一种恶魔角色，调用 `ctx.changeRole` + `ctx.changeAlignment(target, 'evil')` 使其成为邪恶恶魔，并按规则补排或等待次夜行动。
  - `winCondition`：若第 3 夜前 Summoner 死亡、被传教或醉毒导致未能创造恶魔且场上无恶魔，按官方规则结算终局。
  - **相克边界**：补通 [summoner/poppy-grower.ts](../../../../packages/characters/src/interactions/summoner/poppy-grower.ts)，处理 Pukka 第 2 夜例外、Courtier / Preacher / Engineer / Kazali / Lord of Typhon / Legion / Zombuul 等相克。

---

## 推荐执行顺序

1. **先做 Batch 4A**（`ctx.collectChoices` + 处决前挂点 → Cult Leader / Psychopath / Boomdandy）：先把通用群体交互原语打稳。
2. **接着做 Batch 4B**（串行公告+选择 → Al-Hadikhia）：复用同一原语的 `sequential` 模式，增量很小。
3. **最后做 Batch 4C**（Legion / Lil' Monsta / Summoner）：集中攻坚 3 个特殊恶魔形态与大量跨角色相克。
