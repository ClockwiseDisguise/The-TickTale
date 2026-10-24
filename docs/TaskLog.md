# The TickTale · 任务记录

> 配套文档:[`Architecture.md`](./Architecture.md)(游戏核心架构)、[`ProjectStructure.md`](./ProjectStructure.md)(工程目录结构)、[`CharacterSkills.md`](./CharacterSkills.md)(角色能力与行动顺序)

这是已完成任务的流水记录，新的条目追加在文末。每条记录包含交付物、关键决策与验证结果。

---

## 2026-10-24 · 夜晚动态行动调度能力

**状态**:已完成（typecheck 通过，9 测试通过）

新增"角色转变后按新槽位补行动"的宿主规则，以及主动插入 / 禁止行动的插件接口:

**契约层（packages/core）**

- `src/night/night-schedule.ts`（新）:`ScheduledAction` 行动表条目——`kind`(`'role'` 角色自带 / `'inserted'` 插入）、`order` 槽位、`owner` 玩家、`role` 归属角色、`run` 钩子调用。宿主每晚据此重算行动表，条目按 `order` 升序执行，同槽位按插入顺序。
- `src/night/night-control.ts`（新）:`NightControl` 接口，挂载于 `PluginContext.night` 并从 `index.ts` 导出:
  - `insert(action, { order })`:今晚在指定槽位追加行动。行动以发起插件自己的上下文运行（禁止借其他玩家上下文，防止 `ctx.self` 泄漏真实角色）;槽位已过的 `order` 宿主拒绝（抛错）;只作用于当前夜晚。
  - `suppress(target)`:目标自身角色的行动今晚不再执行（含角色转变补行动;显式 insert 的行动不受影响）。绑定玩家而非角色，中途换角不解除;目标已行动过则为无害空操作。角色文本中的"如果…"条件由宿主按真相裁决，失败时静默失效（与 `kill` 的"带副作用的失败"同一模式）。

**宿主规范（docs/Architecture.md §4 新增"夜晚中途的角色转变与动态调度"）**

- 如果发生角色转变（舞蛇人换角、巡山人变身等），转变后的新角色行动值在后面（首夜查 `firstNightOrder`，其余夜查 `order`）：宿主自动补插新角色行动，该玩家当晚再次行动，上下文按新角色构建（含新角色插件状态）。
- 新槽位已经过去:当晚不补，下夜起按新角色行动。
- 已被 `suppress` 的玩家即使转变角色也不补插。
- 第 11 节遗留问题 #3 的槽位部分标记为已拍板（插件实例替换/叠加与 `usesRemaining` 归属仍待定）;总览表与 `runNight` 草图注释同步。

**目录规划（docs/ProjectStructure.md）**:`night/` 树补上 `night-schedule.ts`、`night-control.ts`，ctx 方法清单加 `night`。

**注意**:本次交付的是契约类型 + 宿主规范;调度器运行时实现（重算行动表、补插、suppress 生效）按规划落在将来的 `night/night-scheduler.ts` / `night-pipeline.ts`，文档语义即其验收标准。舞蛇人/巡山人等换角能力还需设计"变更角色"宿主 API（涉及状态迁移）才能真正触发补行动规则。

---

## 2026-10-24 · 权威状态最小模（GameState / Player / Phase）

**状态**:已完成（typecheck 通过，16 测试通过）

- `src/domain/player.ts`（新）:服务端权威的单座记录——`seat`（不可变标识）与 `role` / `alignment` / `alive`（可变真相）。刻意不声明 `extends PlayerRef`（本记录是可变状态），但结构上可整体赋值给 `PlayerRef`，宿主构建插件上下文时无需转换。`alignment` 显式存储而不从角色推导:旅行者阵营按角色各不相同，且舞蛇人换角会与恶魔互换阵营。
- `src/domain/phase.ts`（新）:`Phase = 'night' | 'day'`。更细的黄昏/黎明转换与阶段不变量归将来的 `engine/phase-machine.ts`，不在这里。
- `src/domain/game-state.ts`（新）:权威状态最小模——`gameId`、按座位序排列的全体玩家（死者保留在册）、`phase` + `dayNumber`。时钟语义:第 0 天没有白天，游戏以首夜（第 0 天的夜）开局，此后白天 d 接第 d 天夜晚;`dayNumber` 在白天表示进行中的这一天、在夜晚表示随后是第几天的夜。纯数据接口配三个纯函数助手:`alivePlayers`（即 §4 的 `state.alivePlayers`）、`isFirstNight`（`phase === 'night' && dayNumber === 0`，调度器据此选择 `firstNightOrder` / `order` 列）、`findPlayer`（把 `ctx.choose` 返回的 PlayerRef 解回真身记录）。均从 `index.ts` 导出，`Phase` 类型同。
- `test/game-state.test.ts`（新）:助手行为、时钟语义用例（前四个昼夜组合的 `isFirstNight` 断言），以及 `Player → PlayerRef` 可赋值性与"`PlayerRef` 不含 `role` 字段"的编译期断言。

**刻意未包含**（各有归属，避免抢占未拍板的设计）:醉酒/中毒/保护 → 将来的 `domain/status.ts`;阶段迁移 → 将来的 `engine/phase-machine.ts`;插件状态存储位置与 `usesRemaining` 归属 → 开放问题 #2;酒鬼"自以为是"的角色 → §7 状态修饰层设计（调度器届时经宿主查找获取，不进 `Player`）。

---

## 2026-10-24 · 身份模型:座位号即局内身份，AccountId 跨局

**状态**:已完成（typecheck 通过，16 测试通过）

拍板身份模型与 id 的生成通道:

- **局内身份 = 座位号，不设 `PlayerId`**。成立的前提是座位号永不重排，该承诺连同逃生通道写入 §15 约束 9:开局后座位号不可变更;人事变化（顶替、离开）只体现为房间层 account↔seat 绑定变更，core 不感知;将来旅行者圈中入座以"新增座位号 + 圈序结构"表达邻接，绝不重排既有号码。
- **跨局身份 = `AccountId`**:落在 `domain/ids.ts` 共享品牌词汇表（与 `RoomId` 同一先例:core 定义、下游包使用），实体归将来的 `packages/accounts`;账号↔座位的映射是大厅事务，开局时冻结成座位表交予引擎，core 永远不从账号推导游戏真相。
- **代码落地**:`Player` / `PlayerRef` / `PerceivedPlayer` 以 `seat` 为键，不设 `id` 字段;`CandidateFilter.exclude` 为座位号数组;`findPlayer` 按座位号解析;`ids.ts` 只保留 `AccountId` / `RoomId` / `GameId`。
- `src/ports/id-generator.ts`（新）:`IdGenerator` 端口——`gameId()`（对局创建时调用）/ `roomId()`（房间层调用）。生成必须经注入端口，禁止环境随机数与时钟（§1 确定性原则）;生成值记入实体的创建事件，事件溯源重放复用现值、永不重新生成（§15-8）。端口**刻意没有 `playerId()`**——座位号即局内身份，无需生成（见端口注释）;也**没有 `accountId()`**——账号 id 在 `packages/accounts` 里诞生，core 不经手。
- `src/testing/stub-id-generator.ts`（新）:确定性替身（g1…、room1… 递增），经 `@ticktale/core/testing` 子路径导出;测试可硬编码 id 期望。真实实现（如 crypto.randomUUID 包装）由组合根在装配时绑定。
- `test/id-generator.test.ts`（新）:stub 的确定性递增与不重复行为。
- `docs/ProjectStructure.md`:ids / id-generator / testing 树注释、§15 约束 9 同步;`docs/Architecture.md` §4 契约草图改以座位号为键。

---

## 2026-10-24 · 夜晚行动上下文（NightContext）

**状态**:已完成（typecheck 通过，19 测试通过）

- `src/night/night-context.ts`（新）:`NightContext<TState>` 扩展 `PluginContext`，作为夜晚行动运行时的上下文类型。宿主按行动表条目为 owner 构建（插件状态按 (owner, role) 作用域;角色转变补行动按新角色构建），能力看到它之前由状态修饰层（§7）包裹;`ctx.night.insert` 的插入项同样以 `NightContext` 运行，且必须是发起插件自己的那份（`ctx.self` 防泄漏语义不变）。
- 夜晚环境收敛为单一字段 `nightNumber`:当前夜序，1 起计数（首夜记 1、第二夜记 2……），宿主从权威时钟推导（夜晚期间 `dayNumber` 从 0 计，`nightNumber = dayNumber + 1`）。首夜判断即 `nightNumber === 1`，与宿主分派 `onFirstNight` / `onNight`、选择 `firstNightOrder` / `order` 列同源；插入行动没有这种分派，从这里读。"每个第三个夜晚"一类按夜序结算的角色文本直接读此值。拍板依据:`CharacterSkills.md` 现有文本只有"每个夜晚 / 除首夜"口径，未约束计数基点，按角色文本自然读法取 1 起。
- `src/plugin/hooks.ts`:`NightAction` 参数从 `PluginContext` 收紧为 `NightContext<TState>`——角色钩子与插入行动的形参自此统一。参数逆变保证按 `PluginContext` 声明的钩子仍可赋值，存量角色零改动;`night-control.ts`（insert）与 `night-schedule.ts`（run）经 `NightAction` 自动跟进。
- `index.ts` 导出 `NightContext`。
- `test/night-context.test.ts`（新）:编译期契约断言——`NightContext` 可赋值 `PluginContext`、夜晚环境含 `nightNumber` 且为 number、`PluginContext` 对两者皆盲、按 `PluginContext` 声明的钩子仍满足 `NightAction`、状态泛型经类型参数收窄。
- 文档同步:`ProjectStructure.md` night 树补注释;`Architecture.md` §4 草图后补 `NightContext` 定义段落，§7 `applyStatusModifiers` 的签名自此指向真实类型。

---

## 遗留事项（来自代码审查，尚未处理）

- `choose.players` 支持数量范围（min/max），覆盖"最多 N 名"模式。
- `RandomSource.pick` 空数组行为、`int` 参数关系、`protect` 缺省时长写入契约。
- 宿主调用钩子时防御性 `await`（同步函数能通过运行时校验）;`PassiveModifier.deathImmunity` 允许同步返回的注释说明。
- `RoleId` 品牌化;引入 ESLint（`no-explicit-any` 对 `RegisteredCharacterPlugin` 局部豁免）。
- `testing` 包补充 `RandomSource` / `QueryContext` / `StorytellerDecider` 测试替身。
- 校验器测试补非数组输入、角色根级 `unexpected-field` 用例。
- 删除 `death-intent.ts` 注释掉的 `'ability'` 死代码。
