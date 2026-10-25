# The TickTale · 任务记录

> 配套文档：[`Architecture.md`](./Architecture.md)(游戏核心架构)、[`ProjectStructure.md`](./ProjectStructure.md)(工程目录结构)、[`CharacterSkills.md`](./CharacterSkills.md)(角色能力与行动顺序)

这是已完成任务的流水记录，新的条目追加在文末。每条记录包含交付物、关键决策与验证结果。

---

## 2026-10-24 · 夜晚动态行动调度能力

**状态**：已完成（typecheck 通过，9 测试通过）

新增"角色转变后按新槽位补行动"的宿主规则，以及主动插入 / 禁止行动的插件接口：

**契约层（packages/core）**

- `src/night/night-schedule.ts`（新）：`ScheduledAction` 行动表条目——`kind`(`'role'` 角色自带 / `'inserted'` 插入）、`order` 槽位、`owner` 玩家、`role` 归属角色、`run` 钩子调用。宿主每晚据此重算行动表，条目按 `order` 升序执行，同槽位按插入顺序。
- `src/night/night-control.ts`（新）：`NightControl` 接口，挂载于 `PluginContext.night` 并从 `index.ts` 导出：
  - `insert(action, { order })`：今晚在指定槽位追加行动。行动以发起插件自己的上下文运行（禁止借其他玩家上下文，防止 `ctx.self` 泄漏真实角色）；槽位已过的 `order` 宿主拒绝（抛错）；只作用于当前夜晚。
  - `suppress(target)`：目标自身角色的行动今晚不再执行（含角色转变补行动；显式 insert 的行动不受影响）。绑定玩家而非角色，中途换角不解除；目标已行动过则为无害空操作。角色文本中的"如果…"条件由宿主按真相裁决，失败时静默失效（与 `kill` 的"带副作用的失败"同一模式）。

**宿主规范（docs/Architecture.md §4 新增"夜晚中途的角色转变与动态调度"）**

- 如果发生角色转变（舞蛇人换角、巡山人变身等），转变后的新角色行动值在后面（首夜查 `firstNightOrder`，其余夜查 `order`）：宿主自动补插新角色行动，该玩家当晚再次行动，上下文按新角色构建（含新角色插件状态）。
- 新槽位已经过去：当晚不补，下夜起按新角色行动。
- 已被 `suppress` 的玩家即使转变角色也不补插。
- 第 11 节遗留问题 #3 的槽位部分标记为已拍板（插件实例替换/叠加与 `usesRemaining` 归属仍待定）；总览表与 `runNight` 草图注释同步。

**目录规划（docs/ProjectStructure.md）**：`night/` 树补上 `night-schedule.ts`、`night-control.ts`，ctx 方法清单加 `night`。

**注意**：本次交付的是契约类型 + 宿主规范；调度器运行时实现（重算行动表、补插、suppress 生效）按规划落在将来的 `night/night-scheduler.ts` / `night-pipeline.ts`，文档语义即其验收标准。舞蛇人/巡山人等换角能力还需设计"变更角色"宿主 API（涉及状态迁移）才能真正触发补行动规则。

---

## 2026-10-24 · 权威状态最小模（GameState / Player / Phase）

**状态**：已完成（typecheck 通过，16 测试通过）

- `src/domain/player.ts`（新）：服务端权威的单座记录——`seat`（不可变标识）与 `role` / `alignment` / `alive`（可变真相）。刻意不声明 `extends PlayerRef`（本记录是可变状态），但结构上可整体赋值给 `PlayerRef`，宿主构建插件上下文时无需转换。`alignment` 显式存储而不从角色推导：旅行者阵营按角色各不相同，且舞蛇人换角会与恶魔互换阵营。
- `src/domain/phase.ts`（新）：`Phase = 'night' | 'day'`。更细的黄昏/黎明转换与阶段不变量归将来的 `engine/phase-machine.ts`，不在这里。
- `src/domain/game-state.ts`（新）：权威状态最小模——`gameId`、按座位序排列的全体玩家（死者保留在册）、`phase` + `dayNumber`。时钟语义：第 0 天没有白天，游戏以首夜（第 0 天的夜）开局，此后白天 d 接第 d 天夜晚；`dayNumber` 在白天表示进行中的这一天、在夜晚表示随后是第几天的夜。纯数据接口配三个纯函数助手：`alivePlayers`（即 §4 的 `state.alivePlayers`）、`isFirstNight`（`phase === 'night' && dayNumber === 0`，调度器据此选择 `firstNightOrder` / `order` 列）、`findPlayer`（把 `ctx.choose` 返回的 PlayerRef 解回真身记录）。均从 `index.ts` 导出，`Phase` 类型同。
- `test/game-state.test.ts`（新）：助手行为、时钟语义用例（前四个昼夜组合的 `isFirstNight` 断言），以及 `Player → PlayerRef` 可赋值性与"`PlayerRef` 不含 `role` 字段"的编译期断言。

**刻意未包含**（各有归属，避免抢占未拍板的设计）：醉酒/中毒/保护 → 将来的 `domain/status.ts`；阶段迁移 → 将来的 `engine/phase-machine.ts`；插件状态存储位置与 `usesRemaining` 归属 → 开放问题 #2；酒鬼"自以为是"的角色 → §7 状态修饰层设计（调度器届时经宿主查找获取，不进 `Player`）。

---

## 2026-10-24 · 身份模型：座位号即局内身份，AccountId 跨局

**状态**：已完成（typecheck 通过，16 测试通过）

拍板身份模型与 id 的生成通道：

- **局内身份 = 座位号，不设 `PlayerId`**。成立的前提是座位号永不重排，该承诺连同逃生通道写入 §15 约束 9：开局后座位号不可变更；人事变化（顶替、离开）只体现为房间层 account↔seat 绑定变更，core 不感知；将来旅行者圈中入座以"新增座位号 + 圈序结构"表达邻接，绝不重排既有号码。
- **跨局身份 = `AccountId`**：落在 `domain/ids.ts` 共享品牌词汇表（与 `RoomId` 同一先例：core 定义、下游包使用），实体归将来的 `packages/accounts`；账号↔座位的映射是大厅事务，开局时冻结成座位表交予引擎，core 永远不从账号推导游戏真相。
- **代码落地**：`Player` / `PlayerRef` / `PerceivedPlayer` 以 `seat` 为键，不设 `id` 字段；`CandidateFilter.exclude` 为座位号数组；`findPlayer` 按座位号解析；`ids.ts` 只保留 `AccountId` / `RoomId` / `GameId`。
- `src/ports/id-generator.ts`（新）：`IdGenerator` 端口——`gameId()`（对局创建时调用）/ `roomId()`（房间层调用）。生成必须经注入端口，禁止环境随机数与时钟（§1 确定性原则）；生成值记入实体的创建事件，事件溯源重放复用现值、永不重新生成（§15-8）。端口**刻意没有 `playerId()`**——座位号即局内身份，无需生成（见端口注释）；也**没有 `accountId()`**——账号 id 在 `packages/accounts` 里诞生，core 不经手。
- `src/testing/stub-id-generator.ts`（新）：确定性替身（g1…、room1… 递增），经 `@ticktale/core/testing` 子路径导出；测试可硬编码 id 期望。真实实现（如 crypto.randomUUID 包装）由组合根在装配时绑定。
- `test/id-generator.test.ts`（新）：stub 的确定性递增与不重复行为。
- `docs/ProjectStructure.md`：ids / id-generator / testing 树注释、§15 约束 9 同步；`docs/Architecture.md` §4 契约草图改以座位号为键。

---

## 2026-10-24 · 夜晚行动上下文（NightContext）

**状态**：已完成（typecheck 通过，19 测试通过）

- `src/night/night-context.ts`（新）：`NightContext<TState>` 扩展 `PluginContext`，作为夜晚行动运行时的上下文类型。宿主按行动表条目为 owner 构建（插件状态按 (owner, role) 作用域；角色转变补行动按新角色构建），能力看到它之前由状态修饰层（§7）包裹；`ctx.night.insert` 的插入项同样以 `NightContext` 运行，且必须是发起插件自己的那份（`ctx.self` 防泄漏语义不变）。
- 夜晚环境收敛为单一字段 `nightNumber`：当前夜序，1 起计数（首夜记 1、第二夜记 2……），宿主从权威时钟推导（夜晚期间 `dayNumber` 从 0 计，`nightNumber = dayNumber + 1`）。首夜判断即 `nightNumber === 1`，与宿主分派 `onFirstNight` / `onNight`、选择 `firstNightOrder` / `order` 列同源；插入行动没有这种分派，从这里读。"每个第三个夜晚"一类按夜序结算的角色文本直接读此值。拍板依据：`CharacterSkills.md` 现有文本只有"每个夜晚 / 除首夜"口径，未约束计数基点，按角色文本自然读法取 1 起。
- `src/plugin/hooks.ts`：`NightAction` 参数从 `PluginContext` 收紧为 `NightContext<TState>`——角色钩子与插入行动的形参自此统一。参数逆变保证按 `PluginContext` 声明的钩子仍可赋值，存量角色零改动；`night-control.ts`（insert）与 `night-schedule.ts`（run）经 `NightAction` 自动跟进。
- `index.ts` 导出 `NightContext`。
- `test/night-context.test.ts`（新）：编译期契约断言——`NightContext` 可赋值 `PluginContext`、夜晚环境含 `nightNumber` 且为 number、`PluginContext` 对两者皆盲、按 `PluginContext` 声明的钩子仍满足 `NightAction`、状态泛型经类型参数收窄。
- 文档同步：`ProjectStructure.md` night 树补注释；`Architecture.md` §4 草图后补 `NightContext` 定义段落，§7 `applyStatusModifiers` 的签名自此指向真实类型。

---

## 2026-10-24 · 夜晚调度运行时（NightControl 宿主侧）

**状态**：已完成（typecheck 通过，42 测试通过）

把夜控契约变成可执行宿主，`night/` 树按规划补齐两个运行时文件：

**调度器（`src/night/night-scheduler.ts`，新）**

- `createNightScheduler(state, registry)`：每晚从存活玩家的当前真实角色重算基础行动表（首夜查 `firstNightOrder`，其余夜查 `order`），无槽位、无对应钩子或未注册的角色跳过；同槽位按插入顺序（基础条目按座位序）。
- 夜游标：宿主记录当前执行槽位。`insert` 校验 `order >= 游标`——正在执行的槽位不算"已过去"，可在自己的槽位内向同槽位追加；更早的槽位抛 `NightScheduleError`（另含 NaN 与非函数 action 的防御）。
- `suppress(target)`：绑定座位号、整夜有效，立即移除目标待执行的角色条目；显式 insert 的行动不受影响。目标已行动过则无即时效果，但绑定保留——之后再换角也不补插。这里把"中途换角不解除"读作 suppress 对整夜生效（与接口注释 "including a role-change re-insertion" 一致）；若要改成字面 no-op，需连同测试一起调整。
- `rescheduleAfterRoleChange(seat)`：留给将来换角宿主 API 的挂点。先移除该座位残留的角色条目（旧角色行动必须作废），再按新角色槽位补插——仅当新槽位严格晚于游标（`order > cursor`，正在执行的槽位算"已到达"）。舞蛇人案例已按此固化：被蛊惑的玩家按新恶魔槽位（66）补行动，换出去的前恶魔在 32 槽不再行动。
- `close()`：夜晚结束封表；封表后 insert 抛错、suppress 静默失效。

**管线（`src/night/night-pipeline.ts`，新）**

- `runNight(state, deps)`：建调度器 → 循环 `takeNext` → 每条目经注入的 `NightContextBuilder` 构建上下文（owner 读权威记录的最新值、role 用条目角色、`nightNumber = dayNumber + 1`）→ 执行；`finally` 封表，插件异常向上传播且封表防止句柄外泄。深夜死亡的玩家是否继续行动属宿主策略，留给将来的 night-controller。
- `NightContextBuilder` 是引擎接缝：choose/query/storyteller 等完整上下文由引擎组装，§7 状态修饰层（醉酒/中毒包裹）也在这一层做，调度器与管线保持上下文无关。

**测试**：`test/night-scheduler.test.ts`（15）+ `test/night-pipeline.test.ts`（8），共享夹具在 `test/night-test-kit.ts`。覆盖双列调度、同槽位插入序、过槽拒绝、suppress 三条规则、换角补插边界、身份不泄漏（borrowed action 的 `ctx.self` 是发起者）、插入行动豁免 suppress。

**注意**：当前入口是 `runNight`；将来 night-controller 需要驱动调度器（换角 API 调 `rescheduleAfterRoleChange`）时，直接复用导出的 `createNightScheduler` 组装自己的循环即可。

---

## 2026-10-24 · suppress 改为一次性移除，真值查询开放给插件

**状态**：已完成（typecheck 通过，43 测试通过）

原 `suppress(target)` 绑定座位号、整夜有效，把"被选中者今晚不再行动"做成了刀切——被驱魔人选中的恶魔不得用自己的能力，但按规则仍可因其他能力（换角补插等）被再次唤醒。重构为一次性移除，"如果…"条件判断回归插件：

- `NightControl.suppress(target)`：调度器按座位定位待执行角色条目后 splice——一次性、无绑定，之后换角照常补插（被选中者可被再次唤醒）；显式 insert 豁免；已行动过或条目已不在即空操作。单参数即可唯一定位：一名玩家今晚至多只有一条待执行角色条目（基础表每玩家一条、换角补插先摘后插、insert 条目豁免），无需调用方指明角色——顺带让"不管目标今晚要干什么，直接禁止"变得可表达。移除原语下沉在调度器内部：待执行表是真身份表且携带 `run` 闭包，不把队列暴露给插件。
- `perception` 层新增真值通道：`TruePlayer`（player-ref.ts，权威记录的座位投影，登记规则不生效）与 `QueryContext.truePerceive`（query-context.ts）；`perceive` 语义不变，其用途是"注册为"机制（Recluse/Spy），不是保密。醉酒/中毒的状态修饰层包裹整个 context（§7），`truePerceive` 同样可被拦截，能力"失灵"机制不受影响。
- 架构拍板：第一方角色插件可信，真值经 query 开放，角色文本条件（"如果目标是恶魔"，判 `team === 'demon'`）由插件内部完成；防泄漏不再作为接口形状的约束，对外边界由"核心只经 `learn` 向前端发送信息"守住。已知后果（接受）：Recluse 类"注册为恶魔"的角色不会被驱魔人触发，将来要支持注册制判定改用 `perceive` 即可。
- 文档同步：Architecture.md §4（suppress 契约、驱魔人示例 `truePerceive` + `suppress(target)`、补行动规则删除"已被 suppress 不补插"一条、草图注释）、§8（真相层开放第一方只读访问、QueryContext 草图加 `truePerceive` / `TruePlayer`、`ctx.self` 不再是"唯一例外"）。

**测试**：scheduler suppress 用例反转/改写——换角补插不再被挡、已行动过为纯空操作且不绑定、换角后的新角色条目无需指名即可移除；pipeline 调用点同步。共 43 测试。

---

## 2026-10-24 · 状态定义：醉酒/中毒统一层数模型与状态查询应答

**状态**：已完成（typecheck 通过，58 测试通过）

- `src/domain/status.ts`（新）：醉酒/中毒的权威数据模型与纯函数助手。
  - **统一 malady**：醉酒与中毒是同一机制，唯一区别是施加者阵营——善良施加记醉酒、邪恶施加记中毒（`maladyFor` / `maladyAlignment` 互逆）。层里**只存施加者座位（null=说书人代施）、施加时刻的阵营快照与到期时刻**（dawn / dusk / never），不存标签：标签纯派生，"本质上一样"在数据模型层面成立；阵营快照使舞蛇人换阵营后，先前施加的恶意保留原施加者的记法。
  - **层数叠加**：多个角色可以给同一名玩家施加（`applyMalady` 追加一层）；只要任一层在，`hasMalady` 即为真，**仅当层数清零才视为解除**。移除通道两条：按施加者（`removeMaladiesByApplier`，各角色只撤自己的层）与按时刻（`expireMaladies`，由宿主阶段机在每次黎明/黄昏各调一次，never 层跨昼夜存活）。
  - `PlayerStatus`（alive / drunk / poisoned）是查询答案的视图形状，`statusOf` 算权威真值；死亡真值仍是 `Player.alive`，不做层。
- `src/domain/player.ts`：`Player` 新增必填 `status: StatusState`（层数组，引擎在串行命令队列内原地变更）；注释声明能力查询状态必须走插件应答、不直读记录；两处测试夹具同步。
- `src/plugin/hooks.ts`：新增 `onStatusQuery` 应答钩子——`StatusQueryEvent`（`askerSeat`：询问者座位，null=宿主自询；`truth`：权威真值）进、完整 `PlayerStatus` 出（整体替换，不是部分补丁）。运行在**被问玩家自己的上下文**上（`ctx.self` 即被问者），由引擎像夜晚上下文一样组装。
- `src/perception/query-context.ts`：`query.status(player)`——插件查询他人状态的唯一通道，返回**登记视图而非真值**；询问方自身醉酒/中毒导致的进一步失真归 §7 装饰器（包裹整个 context，`truePerceive` 同理可拦截）。
- `src/plugin/contract.ts`：FUNCTION_HOOKS 白名单加 `onStatusQuery`（非夜钩，不要求行动值）。
- `src/status/status-resolver.ts`（新）：`createStatusResolver(state, { registry, buildContext })`——算真值 → 按被问者真实角色查插件 → 声明了 `onStatusQuery` 才构建上下文并调用，否则真值透传；查无此座抛 `StatusQueryError`。这是 `query.status` 的运行时骨架，`buildContext` 是引擎接缝（与 `NightContextBuilder` 同型，完整上下文由引擎组装）。
- `index.ts`：导出上述类型与函数；`StatusQueryEvent` / `StatusQueryResponder` 随 hooks 导出。
- **测试**：`test/status.test.ts`（10）+ `test/status-resolver.test.ts`（5）。覆盖标签⇔阵营互逆、层不存标签与"标签跟施加者不跟现任"的断言、多重施加叠加与清零解除、drunk/poison 独立成栈、按施加者（含 null=说书人）与按时刻移除、过期边界；透传与应答替换（尸妖式"死了被当作活着"）、askerSeat 传递与缺省、上下文构建惰性且指向被问者、查询时读最新真值、未知座位抛错。
- **文档同步**：Architecture.md §7（失真滤镜草图守卫改 `hasMalady`、"醉酒和中毒的区别"条目改写为施加者阵营口径、新增"状态的定义与查询（已拍板）"小节）、§8（QueryContext 草图加 `status`、"与醉酒/中毒的关系"补第 4 条）；ProjectStructure.md（domain/status.ts 注释、status/ 树去掉 poisoned.ts / drunk.ts、补合并说明）。

**刻意未包含**：§7 装饰器本体（`learn` 假信息替换，依赖说书人假信息生成）；保护状态（死亡结算管道的输入，不是层，将来落 status/ 树）；宿主阶段机对 `expireMaladies` 的接线；`query.trueStatus`（暂无角色需要读他人状态真值，需要时随用随加）。

---

## 2026-10-24 · 直接清除状态接口与层数下限 0

**状态**：已完成（typecheck 通过，61 测试通过）

- `src/domain/status.ts`：新增 `clearMaladies(player, malady?)`——绕开按施加者簿记的**直接清除**通道：带标签只清该标签整栈（所有施加者、任意到期时刻，含 never 层），不带标签则整记录清空；返回移除层数。净化类能力（"解除其中毒状态"）的落点。
- **层数下限 0** 写入契约：`StatusState` 与清除函数的注释注明层数只会追加或过滤移除，任何移除对空栈/不存在的层都是无操作，层数不可能为负；测试钉死行为——空栈清除返回 0、清错标签移除 0、清空后重复清除返回 0。
- `index.ts` 导出 `clearMaladies`。
- 文档同步：Architecture.md §7 数据模型段（移除通道两条改三条，补下限 0）。

**刻意未包含**：`PluginContext` 层的施加/清除动词（ctx.afflict / ctx.cure 一类）——与 `kill` / `protect` 同属引擎接缝，等能力面设计时一并拍板"谁可对谁施加/解除"；按数量的部分移除（撤某施加者的 N 层）——同标签层可互换、先撤哪层语义未拍板，需要时再加。

---

## 2026-10-24 · 状态查询的三类受众（自己 / 其他玩家 / 说书人）

**状态**：已完成（typecheck 通过，64 测试通过）

拍板：状态查询按"谁在看"分三类，通道各不相同；**"给自己看"不设特权查询通道**（Architecture.md §7 新增"三类受众"段）。

- **给其他玩家看**（已有）：`query.status` 登记视图，被问玩家 `onStatusQuery` 应答；`query.status(ctx.self)` 查自己走同一条路——查到的是"经自己插件应答的登记值"，不是特权真值，语义写进 `query-context.ts` 与 hooks 注释。
- **给说书人看**（数据层已有）：不走查询面，view 层 storyteller-view 直接消费 `statusOf` / `Player.status` 投影。
- **真值通道补齐**：`src/perception/query-context.ts` 新增 `query.trueStatus(player)`——对称 `truePerceive`，登记应答不生效，与说书人视图同源（宿主侧 `statusOf`）；醉酒/中毒询问方的 §7 包裹层同样可拦截。
- `src/status/status-resolver.ts`：新增 `createTrueStatusResolver(state)`——真值直通（未知座位同样抛 `StatusQueryError`），不涉及注册表与上下文构建；座位校验抽为内部 `findOccupied` 共用。`index.ts` 导出 `createTrueStatusResolver` / `TrueStatusResolver`。
- `src/plugin/plugin-context.ts`：`SelfPlayerRef` 注释写明**刻意不携带 malady 状态**——对自身恶疾的认知只来自能力叙事（自己选了谁）与 §7 修饰层的认知覆盖，防"能力代码顺手把真值发给前端"。
- **测试**（status-resolver.test.ts +3）：注册说谎者插件后，登记路径返回谎言而 `trueStatus` 仍读最新真值（不构建上下文）；对"尸妖式应答"返回真值 `alive: false`；未知座位抛错。
- 文档同步：Architecture.md §7（三类受众段）、§8（QueryContext 草图加 `trueStatus`、关系清单第 4 条补真值通道）；ProjectStructure.md（status-resolver.ts 与 query-context.ts 注释）。

**拍板依据**：染钟规则玩家不可自知醉酒/中毒，自身恶疾真值不进查询面与 §8 既有先例（"认知覆盖由状态修饰层替换、不经过登记层"）一致；防御纵深靠将来的 §7 装饰器在 `learn` 出口拦截。

---

## 2026-10-24 · 陌客回归原版：逐次登记裁定，取消"陌客·改"

**状态**：已完成（typecheck 通过，64 测试通过）

拍板：登记层语义即原版陌客——**同一能力结算内同一玩家裁定一次并缓存复用（不前后矛盾），跨能力各自独立裁定（可以不同）**。"陌客·改"（每晚槽位 1 由说书人裁定当晚固定登记，原行动表注释自述动机"为了防止过多询问"）解决的是人类说书人模式下的询问次数问题，不是机制缺陷；原版行为由 `perceive` 逐次裁定直接表达，无需变体。

- `docs/CharacterSkills.md`：行动表删除"陌客·改"（行动值 1）行——原版陌客无夜晚行动（角色条目本就是"被动触发"原文），槽位 1 空出。
- `docs/Architecture.md` §10 走查：P7 陌客改标（被动），首夜步骤删"陌客 (1) 跳过"并重编号。
- `src/plugin/contract.ts`：slot-only 角色的注释示例去掉"陌客占槽位 1"，注明陌客经感知层逐次登记、不占槽位（酒鬼占位示例保留）。
- **"过多询问"的替代减负**（registration.ts 实现时的验收标准，依据均在 §8/§9）：
  1. 无适用规则不进决策点——登记规则按 (subject, observer) 过滤，普通玩家查询零决策；
  2. `mode: 'always'` 机械生效，不裁量；
  3. 结算内缓存：同一能力里多次查询同一玩家只裁一次；
  4. 批量裁定：`candidates(filter)` 一类批量查询把适用的 `may` 规则合并成一次决策（如"间谍这次登记为镇民吗？"）；
  5. AI / 脚本说书人即时应答，仅人类说书人有延迟成本。
- 沿用既有拍板：真值条件判断（`truePerceive`，如驱魔人）不受登记影响；猎手等走 `perceive` 的能力可被陌客命中（§5 示例保持）。

---

## 2026-10-24 · 建立 packages/characters 包：插件自声明行动值，文档表镜像校验

**状态**：已完成（typecheck 通过，characters 20 + core 64 测试通过）

按 ProjectStructure.md §4 落地角色插件包的骨架与数据层。行动值（order / firstNightOrder）由角色插件自己声明，`docs/CharacterSkills.md`「行动顺序」表作为跨角色全局参照、由镜像测试强制与插件声明一致；具体角色能力留待后续增量。

- **包骨架**：`@ticktale/characters`（依赖 workspace 的 `@ticktale/core`），单一 `src/index.ts` 出口；tsconfig 与 core 同构。`townsfolk/` 等阵营目录随各阵营首个角色创建，不留空目录。
- `src/registry.ts`：
  - `createCharacterRegistry(plugins)`——`CharacterRegistry` 的正式实现（core 只定义接口，此前只有 night-test-kit 里的测试存根）；`byActionValue` 排序语义与调度器一致：首夜只认 `firstNightOrder` 列、其余夜认 `order` 列，无槽位角色不进表。
  - `officialCharacters`——官方角色静态清单，`Object.freeze`；当前为空，随角色逐批聚合。**显式聚合而非 import 副作用自动登记**：聚合点一处可见、类型受检，避免模块副作用式注册（漏导入即静默缺席、双导入一类隐患）。新增角色 = 角色文件 + 聚合清单各加一行。
  - `createOfficialRegistry()`——构造时对整份官方清单跑 `assertCharacterContracts`：id 重复、夜槽位冲突（`order` / `firstNightOrder`）这类跨角色问题在组合根拿到注册表前就暴露，而不是等到第一次夜晚调度。通用 `createCharacterRegistry` 不做校验（剧本子集的整表校验是开局的职责）。
- `src/define-character.ts`：`defineCharacter(id, name, definition)` 声明入口。
  - **行动值由声明直接给出**，无夜槽角色（士兵、镇长等）不声明行动值即可；带夜钩缺行动值由契约 `unscheduled-hook` 在定义时立即失败，声明错误模块加载即暴露。跨角色的夜槽位冲突由 `createOfficialRegistry` 对整份官方清单校验。
  - **id↔中文名目录随注册建立**：`characterName(id)` / `characterId(name)`，目录由插件自己登记、不独立维护。`name` 是独立参数（插件契约 `unexpected-field` 拒绝 `name` 字段），服务展示与镜像查表（以表中原文为键）；名称必须修剪非空，同 id / 同名重复注册报错。
- **文档表镜像校验**（`test/character-doc-table.ts` + `test/character-doc.test.ts`）：行动顺序数值的事实来源是插件声明，文档表（143 条，含未实现角色）是全局参照，`pnpm test` 即验收，无需 CI 特设作业。
  - 解析器只做镜像：不改写名称（"诺 - 达鲺"的空格保持源表原样）、不排序、不补默认值；`（…）`备注剥离。防呆：同名跨列合并为同一条目、首夜与其余夜槽位分别记录（巡山人、堤丰之首等）；同列重名或行动值冲突、单元格疑似多名称（含列表分隔符）直接抛错。
  - 表自身合法性全量校验（覆盖未实现角色，不受插件落地进度影响）：条目行动值非负安全整数、键卫生、酒鬼首夜槽位 0 金丝雀、洗衣妇 / 巡山人 / 国王抽查。
  - 与已实现插件镜像：遍历 `officialCharacters`，经 id↔中文名目录换算后逐项比对名称与两个行动值——数值抄错、漏抄槽位（表中有而插件无）、槽位凭空（插件有而表无）、目录缺名都产出 issue；无夜槽角色表中本无行、无从比对，视为一致（名称笔误对带槽位角色仍会在镜像处暴露）。官方清单尚空，比对逻辑另以合成角色覆盖四类不一致用例。
  - characters 包新增 `@types/node` 开发依赖（镜像测试以 `node:fs` 读文档）。
- `index.ts` 导出 `defineCharacter` / `CharacterDefinition` / `characterName` / `characterId` / `createCharacterRegistry` / `createOfficialRegistry` / `officialCharacters`。
- **测试**（characters 20）：`character-contract.test.ts` 10——注册表行为（按 id 注册与查找、注册覆盖、按阵营过滤、按当夜对应列升序且跳过无槽位角色）、官方集合整表契约校验（随角色落地自动收紧）、defineCharacter 块 4（行动值直声明与目录登记、无夜槽直声明、重复注册、无槽位夜钩定义时失败）；`character-doc.test.ts` 10——表自身合法性 4、官方清单镜像 1、镜像比对逻辑 2、解析器防呆 3。

**刻意未包含**：
- 具体角色能力实现：多数能力依赖尚未落地的引擎接缝（ctx 施加/解除恶疾的动词、白天阶段、感知登记层 `registration.ts`、setup 流程、说书人假信息生成）；首批角色落地时一并拍板 `learn` 载荷形状与说书人问询流。

**文档同步**：ProjectStructure.md 约束 7 改述为"行动值由插件自声明 + 文档表镜像测试强制一致"；§16 移除 generated 作业（PR 管线五改四）；§4 树与 §17 对应表更新。

---

## 2026-10-25 · 死亡结算管道运行时（DeathResolver 五阶段）

**状态**：已完成（typecheck 通过，core 76 + characters 20 测试通过）

按 Architecture.md §6 的规划把死亡结算从契约类型（`death-intent.ts` / `death-outcome.ts`）变成可执行宿主，`death/` 树按目录规划补齐。实现语义已回写 Architecture.md §6 新增"运行时语义（已实现）"小节，作为验收标准。

**阶段模块（`src/death/stages/`，均新）**

- `collect-prevention.ts`：阶段 1——逐个询问**存活**玩家的 `passive.deathImmunity`（ctx 为各玩家自己的上下文，钩子按 `(ctx.self, intent.target, intent.tags)` 自判），产出 `PreventedDeath[]`。询问集合开始时快照：连锁死亡中途带走的玩家仍被问到。镇长式**代死** = 返回 `true` 阻止 + 在 passive 里经 `ctx.kill` 提交替死意图（先决定再应答，async 钩子可表达"可能"）。
- `arbitrate.ts`：阶段 2——`isPiercing`（`pierce` 标签）与 `arbitrateDeath`（intent + 阻止列表 → 裁决）。**穿透使阻止无效但不跳过询问**：免疫照常被逐个询问，钩子与其副作用和正常免疫不可分辨——玩家无法从询问流程分辨穿透与被尊重的免疫，与 §4"醉酒玩家仍被唤醒"同一防泄露原则；仲裁无视阻止结果、目标死亡、`preventedBy` 为空。代死类阻止由插件自查 pierce 标签决定是否提交替死：穿透下替死不会取代原目标死亡，再提交只会多死一人。
- `apply-death.ts`：阶段 3——死亡真值即 `Player.alive = false`；对已死玩家返回 false（阶段 4 不跑），同时兜住"阶段 1 连锁抢先杀死目标"的角落。死亡时点/原因不落状态（tags + 事件日志承载）。
- `death-triggers.ts`：阶段 4——先死者 `onDeath`，再其余玩家 `onOtherDeath`（座位序）；受众按"死亡发生时存活"快照（连锁先行带走某玩家仍通知他），记录活读；`DeathEvent` 携带死亡后快照 `{ seat, alive: false }` 与意图 tags。
- `chain-deaths.ts`：阶段 5——**没有独立连锁 pass**：`ChainFrame` 记录在飞结算的直接子意图与按时间序的全部死亡；`absorbChain` 把完成的子结算（outcome 全量死亡 + 意图）拼进父 frame，`foldChainOutcome` 折算成 `DeathOutcome`。

**入口（`src/death/death-resolver.ts`，新）**

- `createDeathResolver(state, { registry, buildContext })` → `submit(intent)` 五阶段顺序调度。阶段 1/4 期间钩子经 `ctx.kill` 提交的意图**当场递归**走完整管道（`kill` 返回其 outcome 供插件读），由 resolver 内的 frame 栈识别嵌套——仅顶层提交可来自房间串行命令队列，栈不跨命令，finally 回退。
- 聚合语义：`actuallyDied` 按时间序全量（含传递连锁）；`preventedBy` 只描述本次意图自身的阻止；`chainTriggered` 只列直接子意图，更深链沿子 outcome 逐层可见；对已死玩家的连锁提交仍计入 `chainTriggered` 但不产生死亡。
- 防御：查无此座抛 `DeathPipelineError`（对齐 `StatusQueryError` 先例）；对已死玩家提交是彻底空操作（不询问、不触发、不构建上下文）；意图按座位号解析权威记录，ref 快照的 `alive` 不参与判断；插件异常向上传播。
- `DeathContextBuilder` 是引擎接缝（与 `NightContextBuilder` 同型）：`ctx.kill(target, opts)` 在上下文层映射为 `submit` 并附加宿主能力标签；`source`（`AbilityRef`）对管道不透明。

**其余**：`index.ts` 导出 `createDeathResolver` / `DeathResolver` / `DeathResolverDeps` / `DeathPipelineError`（阶段函数为内部实现不导出）；`death-intent.ts` 删除注释掉的 `'ability'` 死代码（清掉遗留清单一项）；`hooks.ts` 的 `passive.deathImmunity` 契约注释写明穿透下的询问语义与代死自查规则；测试夹具复用 night-test-kit（注释改为"core 运行时测试共享"）；ProjectStructure.md death 树注释同步。

**测试**：`test/death-resolver.test.ts`（12）——无阻止死亡、自身/第三方阻止（ctx.self 归属断言）、穿透使阻止无效但照常询问（consulted 与上下文构建断言）、阶段 4 顺序与 DeathEvent 载荷、死者不收通知、祖母连锁（kill 返回值、嵌套 onDeath 在 kill 返回前触发）、传递链聚合（全量时间线 + 只列直系子意图）、镇长代死（阻止 + 替死走完整管道）、对死者 kill 的空操作（根/连锁两形态 + 过期 ref）、连锁先行死亡仍收通知的快照语义、未知座位抛错。

**刻意未包含**：中央保护登记表（规划中的 `status/protection.ts`——僧侣/旅店老板暂以各自 passive 跟踪自己的夜间选择来表达，登记表落地后在阶段 1 增加一个阻止来源即可）；死亡时点/原因的状态化记录（事件日志承载，引擎接线时拍板）；胜负检查（`engine/game-loop` 职责）。

---

## 遗留事项（来自代码审查，尚未处理）

- `choose.players` 支持数量范围（min/max），覆盖"最多 N 名"模式。
- `RandomSource.pick` 空数组行为、`int` 参数关系、`protect` 缺省时长写入契约。
- 宿主调用钩子时防御性 `await`（同步函数能通过运行时校验）；`PassiveModifier.deathImmunity` 允许同步返回的注释说明。
- `RoleId` 品牌化；引入 ESLint（`no-explicit-any` 对 `RegisteredCharacterPlugin` 局部豁免）。
- `testing` 包补充 `RandomSource` / `QueryContext` / `StorytellerDecider` 测试替身。
- 校验器测试补非数组输入、角色根级 `unexpected-field` 用例。
