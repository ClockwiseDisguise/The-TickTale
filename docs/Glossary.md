# 名字速查（Glossary）

> 这份文档只回答一件事：**这个名字是什么、什么时候会用到它。**
>
> 讲"为什么要这么设计"的，看 [`Architecture.md`](./Architecture.md)；讲"代码放哪儿"的，看
> [`ProjectStructure.md`](./ProjectStructure.md)。三份文档分工不重叠。

`@ticktale/core` 对外一共 **106 个名字**：其中 25 个能直接调用（函数、类、错误），
其余 81 个是类型。本文按"你会怎么遇到它们"来排，不按目录排。

**建议的阅读顺序**：

1. 看不懂一整段流程 → 先看 [第 1 节 一条夜晚动线](#1-一条夜晚动线先看这个)
2. 只看到一个陌生名字 → [第 3 节 速查表](#3-速查表按概念分组) 里按组找
3. 两个名字分不清 → [第 4 节 长得像但不一样](#4-长得像但不一样)
4. 想查某个名字定义在哪 → [第 5 节 总索引](#5-总索引106-个名字)

---

## 1. 一条夜晚动线（先看这个）

这是宿主跑完一整夜的完整顺序。**每一小步只标出一个"你现在需要记住的名字"**，
其余名字先跳过，等用到再说。

### 第 0 步：手上得有一局游戏

```ts
GameState   // 真账本：所有座位 + 现在白天还是黑夜 + 第几天
```

一局游戏的全部真实信息都在这里，只有服务端拿着。`Player` 是里面的一条座位档案。

### 第 1 步：调用入口

```ts
await runNight(state, deps);
//                        └─ NightPipelineDeps = { registry, buildContext }
```

- **只需要记住**：`runNight` —— 跑完一整夜。
- `deps` 是宿主准备好的两样东西：
  - `registry`：`CharacterRegistry`，能按角色 id 查到角色插件；
  - `buildContext`：`NightContextBuilder`，负责"给某个动作造出上下文"。

### 第 2 步：建出今晚的表

`runNight` 内部第一件事：

```ts
const scheduler = createNightScheduler(state, registry);
//    └─ NightScheduler —— 今晚这张"行动顺序表"
```

建表规则：**每个还活着的玩家，按他现在的真实角色占一个时段**。

- 首夜读角色的 `firstNightOrder`，其他夜晚读 `order`；
- 没时段、没钩子、注册表里没有的角色，直接跳过；
- 死人不上这张表，他们靠自己角色的 `onDeath` 钩子行动。

> 如果你只是想**看看**今晚的表长什么样，也可以只调 `createNightScheduler`，
> 然后用 `scheduler.pending()` 打印出来，不用真的跑。

### 第 3 步：从表里取一条

```ts
const entry = scheduler.takeNext();
//    └─ ScheduledAction —— 表里的一条
```

一条 `ScheduledAction` 只有四个信息：

| 字段 | 意思 |
|---|---|
| `order` | 排在今晚哪个时段（数字小的先跑） |
| `owner` | 谁动（`PlayerRef`） |
| `role` | 以什么角色动（`RoleId`） |
| `run` | 动的时候跑什么（`NightAction`） |

另外还有个 `kind`：角色自己钩子派生的叫 `'role'`，插件中途插进来的叫 `'inserted'`。

> `takeNext()` 每取一条，表里就少一条，同时一个"指针"会挪到这条的时段。
> 之后插件想插队，就是拿这个指针判断"这时段是不是已经过去了"。

### 第 4 步：给这条动作造上下文

```ts
const night = scheduler.controlFor(entry.owner.seat, entry.role);
const ctx = await deps.buildContext({
  owner,        // 这个座位的完整档案
  role,         // 这条动作算哪个角色
  nightNumber,  // 第几夜（1 开始）
  night,        // 遥控器
});
//  └─ NightContext —— 动作跑起来时拿到的上下文
```

- **只需要记住**：`NightContext`。它就是 `PluginContext` 再加一个 `nightNumber`。
- 中间那个对象是 `NightContextRequest`，只在"造上下文"这一瞬间存在，平时不用管。
- `nightNumber` 是宿主算的：`state.dayNumber + 1`。

### 第 5 步：真的跑起来

```ts
await entry.run(ctx);   // NightAction
```

进到角色自己的 `onFirstNight` / `onNight` 里，这时插件能用的全套东西就是
`PluginContext`：

| 属性 | 能干什么 |
|---|---|
| `ctx.self` | 我是谁（带真实角色，`SelfPlayerRef`） |
| `ctx.players` | 场上有谁（`PlayerRef[]`，带死人） |
| `ctx.query` | 我能问什么（`QueryContext`） |
| `ctx.choose` | 让我选人 / 选角色（`ChooseContext`） |
| `ctx.storyteller` | 问说书人（`StorytellerDecider`） |
| `ctx.random` | 随机数（`RandomSource`） |
| `ctx.state` | 宿主帮我存的状态（`PluginState`） |
| `ctx.night` | 今晚的遥控器（`NightControl`） |
| `ctx.learn()` | 告诉玩家信息 |
| `ctx.kill()` | 杀人，返回 `DeathOutcome` |
| `ctx.protect()` | 保护人 |

### 第 6 步：插件中途改表（可选）

```ts
ctx.night.insert(action, { order: 57 });   // 插一条，排在 57
ctx.night.suppress(targetRef);             // 把某人待跑的那条删掉
```

- **只需要记住**：`NightControl`。插和删都只影响今晚。
- 插进去的动作**用插入者自己的身份**跑，不会借用目标玩家的 `ctx.self`。
- 想插到已经过去的时段，会抛 `NightScheduleError`。

### 第 7 步：收尾

```ts
scheduler.close();
```

表一封，`insert` 会报错、`suppress` 直接忽略。`runNight` 用 `try/finally` 保证这一步一定执行。

---

### 一张图记住谁在谁手上

```
CharacterPlugin ──注册进──> CharacterRegistry
                                   │
                                   ↓
                            NightScheduler ──产出──> ScheduledAction
                                   │                     │
                                   │                     ↓ run(ctx)
                            NightControl            NightContext
                            (给插件改表)             extends PluginContext
                                   ↑                     │
                                   └──── ctx.night ──────┘
```

一句话版本：

> **有角色 → 有表 → 有动作 → 有上下文 → 动作能反过来改表。**

---

## 2. 三层"真假"是本项目最容易卡住的地方

项目里几乎所有查询都有**两个版本**，名字只差一个 `true`：

| 你在问什么 | 走这条路（可能被骗） | 走这条路（永远真话） |
|---|---|---|
| 这个座位是什么角色 | `ctx.query.perceive()` → `PerceivedPlayer` | `ctx.query.truePerceive()` → `TruePlayer` |
| 这个座位活着吗/醉了吗 | `ctx.query.status()` → `PlayerStatus` | `ctx.query.trueStatus()` → `PlayerStatus` |

记住这条规则就够了：

> **不带 `true` 的 = 经过"登记"的答案，可能是假的；带 `true` 的 = 真相。**

为什么会这样：隐士可能登记成爪牙、间谍可能登记成好人、僵王死了也可能登记成活人。
这些"假"本身就是规则的一部分，所以必须有一个通道专门给假答案，另一个通道专门给真答案。

连查**自己**也一样：`ctx.query.status(ctx.self)` 走的是"登记"那条路，不是特权真相。
自己的真实阵营从 `ctx.self` 拿，但自己喝没喝醉，`ctx.self` 里**故意不放**。

---

## 3. 速查表（按概念分组）

每行三列：**名字** —— 一句话人话解释 —— 什么时候会用到。

### 3.1 身份与座位

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `Player` | 一个座位的完整档案：真实角色、真实阵营、活没活、身上挂的病。 | 引擎改状态、要拿真实角色时。**永远不该交给插件。** |
| `PlayerRef` | 只有座位号和"活没活"，别的什么都没有。 | 插件能拿到的"人"：`ctx.players`、事件里的玩家、`ctx.choose.player()` 的返回值。 |
| `SelfPlayerRef` | 在 `PlayerRef` 上多加了自己的真实角色、队伍、阵营。 | 只在 `ctx.self` 里出现。 |
| `PerceivedPlayer` | 某个能力"看到"的登记结果：角色、队伍、阵营都可能是假的。 | `ctx.query.perceive()` 的返回值。 |
| `TruePlayer` | 同一个座位，但什么登记规则都不套。 | `ctx.query.truePerceive()` 的返回值。 |

### 3.2 游戏状态与时钟

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `GameState` | 一局游戏的真账本：所有座位 + 现在白天还是黑夜 + 第几天。 | `runNight(state, ...)`、`createNightScheduler(state, ...)` 的第一个参数。 |
| `Phase` | 只有两个值：`'night'` / `'day'`。 | 判断昼夜。 |
| `dayNumber` | 第几天。首夜是 `0`，之后 `1`、`2`、`3`…… | 算 `nightNumber`（= `dayNumber + 1`）、判断首夜。 |
| `alivePlayers(state)` | 只留活人，座位顺序不变。 | 建夜晚调度表时。 |
| `isFirstNight(state)` | 现在是不是首夜。 | 决定读 `firstNightOrder` 还是 `order`。 |
| `findPlayer(state, seat)` | 座位号 → 完整档案；找不到返回 `undefined`。 | 要拿真实角色、真实阵营时。 |
| `Alignment` | `'good'` / `'evil'`。 | 阵营判断、病的标签推导。 |
| `Team` | 六种：`townsfolk` / `outsider` / `minion` / `demon` / `traveler` / `fabled`。 | 角色归属、`registry.byTeam()`。 |

### 3.3 角色声明（写一个角色时看的）

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `CharacterPlugin` | 一个角色插件的全部内容：id、队伍、两个行动值、钩子、开局调整。 | 写角色时。 |
| `CharacterHooks` | 这个角色会在哪些时机被叫醒。 | 写角色时。 |
| `SetupModifier` | 这个角色对开局配置的影响：外乡人 ±N、爪牙 ±N、额外角色。 | 会影响人数的角色（男爵、醉汉之类）。 |
| `PluginState` | 宿主帮你存的状态。全项目只有这一种，不再按角色扩展；只有 `usesRemaining`（剩余次数）有约束，其他字段随你加（读出来是 `unknown`）。 | 有次数限制的角色。 |
| `Role` / `RoleId` | 角色对象（id + 名称 + 队伍）/ 角色标识（就是个字符串）。 | 到处都用。 |
| `order` | **常规夜晚**的行动值。 | 非首夜排表用。 |
| `firstNightOrder` | **首夜**的行动值。 | 首夜排表用。 |

> 这两个行动值的具体数字，以 [`CharacterSkills.md`](./CharacterSkills.md) 的「行动顺序」表为准。

### 3.4 钩子与事件（也是写角色时看的）

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `NightAction` | 一个夜晚动作：`(ctx: NightContext) => Promise<void>`。 | 写 `onFirstNight` / `onNight`。 |
| `DayListener` | 白天事件的处理函数。 | 写 `onNomination` / `onExecution` / `onPublicClaim`。 |
| `DeathTrigger` | 自己死的时候跑。 | 写 `onDeath`。 |
| `DeathListener` | 别人死的时候跑。 | 写 `onOtherDeath`。 |
| `PassiveModifier` | 被动效果，目前只有 `deathImmunity`（这次能不能杀得死）。 | 士兵、僵王这类。 |
| `StatusQueryResponder` | 别人来查我的状态时，由我来回答。 | 想骗人的角色（僵王死着也说自己活着）。 |
| `NominationEvent` | 谁提名了谁（`nominator` / `nominee`）。 | `onNomination` 的第二个参数。 |
| `ExecutionEvent` | 谁被处决了（`player`）。 | `onExecution` 的第二个参数。 |
| `PublicClaimEvent` | 谁公开说了什么（`player` / `claim`）。 | `onPublicClaim` 的第二个参数。 |
| `PublicClaim` | 公开声明的三种：纯文字 `statement`、猜角色 `roleGuess`、自定义 `custom`。 | 处理公开声明时。 |
| `DeathEvent` | 谁死了 + 死因标签。**不含凶手。** | `onDeath` / `onOtherDeath` 的第二个参数。 |
| `StatusQueryEvent` | 谁在问（`askerSeat`）+ 被问人的真实状态（`truth`）。 | 写 `onStatusQuery`。 |

### 3.5 夜晚调度（一个夜晚怎么排、怎么跑）

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `runNight(state, deps)` | 跑完一整夜，跑完自动封表。 | 宿主的夜晚入口。 |
| `createNightScheduler(state, registry)` | 照当前角色把今晚的表铺好。 | 想先看看表长什么样时。 |
| `NightScheduler` | 今晚这张表。能取（`takeNext`）、能看（`pending`）、能改（`controlFor`）、能封（`close`）。 | 所有夜晚调度的核心对象。 |
| `ScheduledAction` | 表里的一条：时段、谁、哪个角色、跑什么。 | `takeNext()` 的返回值。 |
| `NightControl` | 交给插件的遥控器：`insert` 插一条、`suppress` 删一条。 | 就是 `ctx.night`。 |
| `NightInsertOptions` | 插一条时给的参数，目前只有 `order`。 | 调 `insert` 时。 |
| `NightScheduleError` | 夜晚调度出错：插到已过去的时段、夜晚结束后还改表、动作不是函数。 | 捕获或排查。 |
| `NightContext` | 夜晚动作跑起来时的上下文 = `PluginContext` + `nightNumber`。 | 所有夜晚钩子的参数。 |
| `NightContextRequest` | 造上下文时宿主递进来的材料：`owner` / `role` / `nightNumber` / `night`。 | 写 `buildContext` 时。 |
| `NightContextBuilder` | 把材料变成 `NightContext` 的函数。 | 写 `buildContext` 时。 |
| `NightPipelineDeps` | `runNight` 的第二个参数：`{ registry, buildContext }`。 | 调 `runNight` 时。 |

### 3.6 上下文工具箱（插件手里有什么）

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `PluginContext` | 插件手里的全套工具：我是谁、场上有谁、能问什么、能选什么、能杀谁。 | 所有钩子的 `ctx`。 |
| `QueryContext` | `ctx.query`：`perceive` / `truePerceive` / `status` / `trueStatus` / `candidates`。 | 想知道别人是什么角色、什么状态时。 |
| `CandidateFilter` | `candidates()` 的筛选条件：队伍、阵营、角色、排除座位、是否含死人。 | 想知道"哪些人符合条件"时。 |
| `RegistrationOption` | 说书人给某个玩家挑的一种登记结果（角色 / 队伍 / 阵营）。 | 处理登记裁定时。 |
| `ChooseContext` | `ctx.choose`：让玩家选人、选多人、选角色。 | 需要玩家做选择时。 |
| `ChoosePlayerOptions` | 选**一个**人：提示语 + 候选列表。 | `ctx.choose.player()` 的参数。 |
| `ChoosePlayersOptions` | 选**多个**人：上面那些 + `count`。 | `ctx.choose.players()` 的参数。 |
| `ChooseRoleOptions` | 选**一个角色**：提示语 + 候选角色列表。 | `ctx.choose.role()` 的参数。 |
| `LearnQuery` | `ctx.learn()` 要告诉玩家的信息。结构由角色自己定，核心层不管内容。 | 给玩家发信息时。 |
| `KillOptions` | `ctx.kill()` 的额外标签（比如处决死就传 `{ tags: ['execution'] }`）。 | 杀人时。 |
| `ProtectOptions` | `ctx.protect()` 保护到什么时候：`'dawn'` / `'dusk'`。 | 保护人时。 |
| `RandomSource` | 带种子的随机数：`next` / `int` / `pick` / `shuffle`。核心层**从不**读全局随机。 | 需要抽人、洗牌时。 |

### 3.7 真 vs 假（查询通道）

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `PlayerStatus` | 一个座位的状态三件套：`alive` / `drunk` / `poisoned`。 | `status()` / `trueStatus()` 的返回值。 |
| `StatusResolver` | `ctx.query.status` 背后的实现：算出真相，再交给被查玩家自己的插件回答。 | 宿主装配时。 |
| `TrueStatusResolver` | `ctx.query.trueStatus` 背后的实现：直接给真相，不跑任何应答者。 | 宿主装配时。 |
| `createStatusResolver(state, deps)` | 造上面第一个。 | 宿主装配时。 |
| `createTrueStatusResolver(state)` | 造上面第二个。 | 宿主装配时。 |
| `StatusResolverDeps` | 造 resolver 需要的两样：注册表 + 造上下文的函数。 | 宿主装配时。 |
| `StatusQueryError` | 查了一个根本没人坐的座位。 | 捕获或排查。 |

### 3.8 醉酒中毒

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `Malady` | `'drunk'` / `'poisoned'`。**同一个机制的两个名字**，区别只是下手人是好人还是坏人。 | 提"醉酒/中毒"时。 |
| `MaladyLayer` | 一层病：谁下的、下手时什么阵营。不存失效时机——活多久由下手的一方自己管。 | 看 `player.status.layers` 时。 |
| `MaladyApplication` | 要加一层病时提交的内容（谁下的、下手时什么阵营）。 | 调 `applyMalady()` 时。 |
| `StatusState` | 挂在 `Player.status` 上的东西，目前就是一个层数组 `layers`。 | 直接操作状态时。 |
| `maladyFor(alignment)` | 阵营 → 病名：好人下的是醉酒，坏人下的是中毒。 | 从阵营推病名。 |
| `maladyAlignment(malady)` | 病名 → 阵营：`drunk` 对应 `good`。 | 从病名反推阵营。 |
| `hasMalady(player, malady)` | 这个玩家现在有没有这种病（只要还有一种对应阵营的层就算有）。 | 判断是否失真。 |
| `statusOf(player)` | 这个座位的真实状态（活着 / 醉 / 中毒）。 | 宿主算真相时。 |
| `applyMalady(player, app)` | 加一层病。 | 下毒、灌酒时。 |
| `removeMalady(player, layer)` | 按 handle（`applyMalady` 返回的层对象）定向摘掉这一层；认引用相等，摘不到就当没动。 | 只摘自己下的某一层时。 |
| `removeMaladiesByApplier(player, seat)` | 把某个人下的层全摘掉（`null` = 说书人下的）。 | 宿主代清 / 换角色时。 |
| `clearMaladies(player, malady?)` | 直接清空（带病名就只清那种）。 | "净化"类效果。 |
| `createMaladyActions(state, self)` | 拼出插件面的病操作：`applyMalady` / `releaseMalady`（摘别人的抛 `MaladyReleaseError`）/ `purify`。 | 宿主拼 `PluginContext` 时。 |
| `MaladyReleaseError` | 解除了一层不属于自己下的病。 | 捕获或排查。 |

**关键理解**：一层病只是"挂在那儿"，到底是醉酒还是中毒，是**看谁下的**现推出来的，
不是存下来的；这层病**活多久也没存**——解除由施加方插件全权负责，时间型的在
`onDawn` / `onDusk` 里摘，死了在自己的 `onDeath` 里清理。

### 3.9 死亡

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `DeathIntent` | "想杀谁"的意图：目标（`target`）、来源能力（`source`）、原因标签（`tags`）。 | 提交死亡请求时。 |
| `DeathTag` | 死因：`'demon-ability'`（恶魔杀）/ `'execution'`（处决）/ `'pierce'`（挡不住的强杀，比如刺客）。 | 标记死因、判断能否被保护时。 |
| `AbilityRef` | 不透明引用，指"这个意图是哪个能力提的"。 | 宿主内部追踪来源。 |
| `DeathOutcome` | 结算结果：真死了谁（`actuallyDied`）、被谁挡下（`preventedBy`）、触发了哪些连锁（`chainTriggered`）。 | `ctx.kill()` 的返回值。 |
| `PreventedDeath` | 一次成功阻止：谁被保住了、靠哪个角色。 | `DeathOutcome.preventedBy` 里的一条。 |

### 3.10 说书人

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `StorytellerDecider` | `ctx.storyteller`，插件问说书人用的口子（`decide()`）。 | 需要说书人做裁定 / 选人时。 |
| `StorytellerQuestion` | 五种问题的联合类型：选人、定阵营、选角色、裁定登记、自定问题。 | 传给 `decide()`。 |
| `StorytellerAnswer` | 条件类型：问的是什么问题，就自动推出答案是什么类型。 | 不用自己写，`await` 出来就对。 |
| `ChoosePlayerQuestion` | 让说书人从候选里挑 `min`～`max` 个玩家。 | 洗衣妇、间谍这类"给你看几个人"的角色。 |
| `ChooseAlignmentQuestion` | 让说书人定个阵营。 | 需要"这算好人还是坏人"时。 |
| `ChooseRoleQuestion` | 让说书人从候选角色里挑一个。 | 需要"给他安个角色"时。 |
| `RegisterPlayerQuestion` | 让说书人裁定"这个玩家该登记成什么角色 / 队伍 / 阵营"。 | 隐士、间谍这类。 |
| `FreeformQuestion` | 自己出题，答案类型由 `schema` 推出来。 | 标准问题不够用时。 |
| `QuestionSchema` | 答案校验器：只要有 `parse(value)` 返回结果就行（Zod 也符合）。 | 写 `FreeformQuestion` 时。 |
| `PlayerCountRange` | 最少几个、最多几个（`min` / `max`）。 | `ChoosePlayerQuestion` 里。 |

### 3.11 注册表与宿主端口

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `CharacterRegistry` | 角色插件的查询表：按 id、按队伍、按行动值排序都能查。 | `runNight` 的 `deps.registry`。 |
| `RegisteredCharacterPlugin` | ~~擦掉私有状态类型之后的插件~~ —— 已删除：状态统一为 `PluginState` 后没有类型参数要擦，注册表直接用 `CharacterPlugin`。 | ~~注册表内部用~~。 |
| `IdGenerator` | 生成 `GameId` / `RoomId`。id 全靠外面注入，不从时钟或随机数里取。 | 建游戏、建房间时。 |

### 3.12 契约校验

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `validateCharacterContract(plugin)` | 校验**一个**角色声明，返回问题清单，**不抛异常**。 | 想收集所有问题一起看时。 |
| `validateCharacterContracts(plugins)` | 校验**一整组**，顺便查 id 和时段有没有重复。 | 校验官方角色清单时。 |
| `assertCharacterContract(plugin)` | 同上单个，但有问题就**抛** `CharacterContractError`。 | 角色声明处立刻失败（`defineCharacter` 用的就是它）。 |
| `assertCharacterContracts(plugins)` | 同上整组，有问题就抛。 | 造官方注册表时。 |
| `validatePluginState(state)` / `assertPluginState(state)` | 校验插件状态对象；只有 `usesRemaining` 有约束。 | 读写状态时。 |
| `validateUsesRemaining(record)` | 校验剩余次数：能力名不能空白，次数必须非负整数。 | 单独校验次数时。 |
| `CharacterContractError` | 校验失败时抛的错，里面带着完整问题清单。 | 捕获时。 |
| `CharacterContractIssue` | 一条问题：在哪（`path`）、什么类型（`code`）、什么说明（`message`）。 | 展示错误时。 |
| `CharacterContractResult` | 校验结果：`ok` + `issues`。 | `validate*` 的返回值。 |
| `CharacterContractIssueCode` | 问题代码的联合类型，比如 `'invalid-id'` / `'order-conflict'`。 | 按类型过滤问题时。 |

### 3.13 标识类型

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `Brand` | 给普通类型打个标记的工具类型，用来区分"同样是字符串，但不是同一个东西"。 | 定义新 id 类型时。 |
| `GameId` / `RoomId` / `AccountId` | 三种 id，本质都是字符串，但混用会编译报错。 | 建游戏 / 建房间 / 关联账号时。 |

---

## 4. 长得像但不一样

这几组是最容易看串的，单独拎出来。

### 4.1 `Player` / `PlayerRef` / `PerceivedPlayer` / `TruePlayer`

| 名字 | 有角色吗 | 有阵营吗 | 是真是假 |
|---|---|---|---|
| `Player` | ✅ 真实角色 | ✅ 真实阵营 | 真相（服务端专用） |
| `PlayerRef` | ❌ | ❌ | 只有座位号和生死 |
| `SelfPlayerRef` | ✅ 自己的 | ✅ 自己的 | 只给 `ctx.self` |
| `PerceivedPlayer` | ✅（可能是假的） | ✅（可能是假的） | 登记后 |
| `TruePlayer` | ✅ | ✅ | 真相 |

**一句话**：`PlayerRef` 是"人"，`Player` 是"底细"，另外两个是"问出来的答案"。

### 4.2 `perceive` / `truePerceive`

- `perceive()` → 能力**看到**的答案，隐士、间谍、红鲱鱼都在这里做手脚。
- `truePerceive()` → 不套任何登记规则，官方插件判断角色文案条件时用。

### 4.3 `status` / `trueStatus`

- `status()` → 转到被查玩家**自己的插件**去回答，所以可以是假话。
- `trueStatus()` → 宿主直接给真相，不跑任何应答者。

### 4.4 `order` / `firstNightOrder`

- `firstNightOrder` → **首夜**读这一列。
- `order` → **其他夜晚**读这一列。
- 只有 `firstNightOrder` 没有 `order` 的角色，第二夜起就不动了。

### 4.5 `NightContext` / `NightContextRequest` / `NightContextBuilder`

这是同一件事的三个环节，不是三件事：

```
NightContextRequest（材料）──NightContextBuilder（工厂）──> NightContext（成品）
```

- 材料只在"造"的那一瞬间存在，平时只接触成品。
- 造上下文这件事由宿主提供（`deps.buildContext`），所以调度器和管线不认识具体上下文长什么样。

### 4.6 `insert` / `suppress`

都在 `ctx.night` 上，都是"只影响今晚"：

- `insert(action, { order })` → **加**一条，排在指定时段，用**插入者自己的身份**跑。
- `suppress(target)` → **删**掉目标玩家待跑的那一条角色动作。只删这一次，之后他换角色照样能排进来。

### 4.7 `drunk` / `poisoned`

**不是两套机制，是同一套机制的两个名字**：

- 好人下的手 → 叫 `drunk`（醉酒）
- 坏人下的手 → 叫 `poisoned`（中毒）

所以 `MaladyLayer` 里没有"种类"字段，只有一个 `applierAlignment`（下手时的阵营）。

也没有"什么时候失效"字段——这层病活多久，由下手的一方自己管：时间型的在
`onDawn` / `onDusk` 钩子里自己摘；下给了谁也是插件自己记（`ctx.state` 里存
target + handle），死了在自己的 `onDeath` 里逐个摘干净。

### 4.8 `DeathTrigger` / `DeathListener`

- `DeathTrigger` → **自己**死了才跑（`onDeath`）。
- `DeathListener` → **别人**死了跑（`onOtherDeath`）。

### 4.9 `validate*` / `assert*`

同一个校验的两副面孔：

- `validate*` → 返回 `CharacterContractResult`，**不抛**，适合"把所有问题一次收集完"。
- `assert*` → 有问题直接抛 `CharacterContractError`，适合"错就当场炸"。

---

## 5. 总索引（106 个名字）

按字母序，标注它在本文哪一组、定义在哪个文件。

| 名字 | 组 | 定义位置 |
|---|---|---|
| `AbilityRef` | 死亡 | [`death/death-intent.ts`](../packages/core/src/death/death-intent.ts) |
| `AccountId` | 标识类型 | [`domain/ids.ts`](../packages/core/src/domain/ids.ts) |
| `Alignment` | 游戏状态与时钟 | [`domain/alignment.ts`](../packages/core/src/domain/alignment.ts) |
| `alivePlayers` | 游戏状态与时钟 | [`domain/game-state.ts`](../packages/core/src/domain/game-state.ts) |
| `applyMalady` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `assertCharacterContract` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `assertCharacterContracts` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `assertPluginState` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `Brand` | 标识类型 | [`domain/ids.ts`](../packages/core/src/domain/ids.ts) |
| `CandidateFilter` | 上下文工具箱 | [`perception/query-context.ts`](../packages/core/src/perception/query-context.ts) |
| `CharacterContractError` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `CharacterContractIssue` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `CharacterContractIssueCode` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `CharacterContractResult` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `CharacterHooks` | 角色声明 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `CharacterPlugin` | 角色声明 | [`plugin/character-plugin.ts`](../packages/core/src/plugin/character-plugin.ts) |
| `CharacterRegistry` | 注册表与宿主端口 | [`plugin/plugin-registry.ts`](../packages/core/src/plugin/plugin-registry.ts) |
| `ChooseAlignmentQuestion` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `ChooseContext` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `ChoosePlayerOptions` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `ChoosePlayerQuestion` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `ChoosePlayersOptions` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `ChooseRoleOptions` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `ChooseRoleQuestion` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `clearMaladies` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `createNightScheduler` | 夜晚调度 | [`night/night-scheduler.ts`](../packages/core/src/night/night-scheduler.ts) |
| `createStatusResolver` | 真 vs 假 | [`status/status-resolver.ts`](../packages/core/src/status/status-resolver.ts) |
| `createTrueStatusResolver` | 真 vs 假 | [`status/status-resolver.ts`](../packages/core/src/status/status-resolver.ts) |
| `createMaladyActions` | 醉酒中毒 | [`status/malady-actions.ts`](../packages/core/src/status/malady-actions.ts) |
| `DawnEvent` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `DayListener` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `DeathEvent` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `DeathIntent` | 死亡 | [`death/death-intent.ts`](../packages/core/src/death/death-intent.ts) |
| `DeathListener` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `DeathOutcome` | 死亡 | [`death/death-outcome.ts`](../packages/core/src/death/death-outcome.ts) |
| `DeathTag` | 死亡 | [`death/death-intent.ts`](../packages/core/src/death/death-intent.ts) |
| `DeathTrigger` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `DuskEvent` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `ExecutionEvent` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `findPlayer` | 游戏状态与时钟 | [`domain/game-state.ts`](../packages/core/src/domain/game-state.ts) |
| `FreeformQuestion` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `GameId` | 标识类型 | [`domain/ids.ts`](../packages/core/src/domain/ids.ts) |
| `GameState` | 游戏状态与时钟 | [`domain/game-state.ts`](../packages/core/src/domain/game-state.ts) |
| `hasMalady` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `IdGenerator` | 注册表与宿主端口 | [`ports/id-generator.ts`](../packages/core/src/ports/id-generator.ts) |
| `isFirstNight` | 游戏状态与时钟 | [`domain/game-state.ts`](../packages/core/src/domain/game-state.ts) |
| `KillOptions` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `LearnQuery` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `Malady` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `MaladyActions` | 醉酒中毒 | [`status/malady-actions.ts`](../packages/core/src/status/malady-actions.ts) |
| `maladyAlignment` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `MaladyApplication` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `maladyFor` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `MaladyLayer` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `MaladyReleaseError` | 醉酒中毒 | [`status/malady-actions.ts`](../packages/core/src/status/malady-actions.ts) |
| `NightAction` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `NightContext` | 夜晚调度 | [`night/night-context.ts`](../packages/core/src/night/night-context.ts) |
| `NightContextBuilder` | 夜晚调度 | [`night/night-pipeline.ts`](../packages/core/src/night/night-pipeline.ts) |
| `NightContextRequest` | 夜晚调度 | [`night/night-pipeline.ts`](../packages/core/src/night/night-pipeline.ts) |
| `NightControl` | 夜晚调度 | [`night/night-control.ts`](../packages/core/src/night/night-control.ts) |
| `NightInsertOptions` | 夜晚调度 | [`night/night-control.ts`](../packages/core/src/night/night-control.ts) |
| `NightPipelineDeps` | 夜晚调度 | [`night/night-pipeline.ts`](../packages/core/src/night/night-pipeline.ts) |
| `NightScheduleError` | 夜晚调度 | [`night/night-scheduler.ts`](../packages/core/src/night/night-scheduler.ts) |
| `NightScheduler` | 夜晚调度 | [`night/night-scheduler.ts`](../packages/core/src/night/night-scheduler.ts) |
| `NominationEvent` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `PassiveModifier` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `PerceivedPlayer` | 身份与座位 | [`perception/player-ref.ts`](../packages/core/src/perception/player-ref.ts) |
| `Phase` | 游戏状态与时钟 | [`domain/phase.ts`](../packages/core/src/domain/phase.ts) |
| `Player` | 身份与座位 | [`domain/player.ts`](../packages/core/src/domain/player.ts) |
| `PlayerCountRange` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `PlayerRef` | 身份与座位 | [`perception/player-ref.ts`](../packages/core/src/perception/player-ref.ts) |
| `PlayerStatus` | 真 vs 假 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `PluginContext` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `PluginState` | 角色声明 | [`plugin/plugin-state.ts`](../packages/core/src/plugin/plugin-state.ts) |
| `PreventedDeath` | 死亡 | [`death/death-outcome.ts`](../packages/core/src/death/death-outcome.ts) |
| `ProtectOptions` | 上下文工具箱 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `PublicClaim` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `PublicClaimEvent` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `QueryContext` | 上下文工具箱 | [`perception/query-context.ts`](../packages/core/src/perception/query-context.ts) |
| `QuestionSchema` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `RandomSource` | 上下文工具箱 | [`ports/random-source.ts`](../packages/core/src/ports/random-source.ts) |
| `RegisteredCharacterPlugin` | ~~注册表与宿主端口~~（已删除，改为直接用 `CharacterPlugin`） | [`plugin/plugin-registry.ts`](../packages/core/src/plugin/plugin-registry.ts) |
| `RegisterPlayerQuestion` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `RegistrationOption` | 上下文工具箱 | [`perception/query-context.ts`](../packages/core/src/perception/query-context.ts) |
| `removeMalady` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `removeMaladiesByApplier` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `Role` | 角色声明 | [`domain/role.ts`](../packages/core/src/domain/role.ts) |
| `RoleId` | 角色声明 | [`domain/role.ts`](../packages/core/src/domain/role.ts) |
| `RoomId` | 标识类型 | [`domain/ids.ts`](../packages/core/src/domain/ids.ts) |
| `runNight` | 夜晚调度 | [`night/night-pipeline.ts`](../packages/core/src/night/night-pipeline.ts) |
| `ScheduledAction` | 夜晚调度 | [`night/night-schedule.ts`](../packages/core/src/night/night-schedule.ts) |
| `SelfPlayerRef` | 身份与座位 | [`plugin/plugin-context.ts`](../packages/core/src/plugin/plugin-context.ts) |
| `SetupModifier` | 角色声明 | [`plugin/character-plugin.ts`](../packages/core/src/plugin/character-plugin.ts) |
| `StatusQueryError` | 真 vs 假 | [`status/status-resolver.ts`](../packages/core/src/status/status-resolver.ts) |
| `StatusQueryEvent` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `StatusQueryResponder` | 钩子与事件 | [`plugin/hooks.ts`](../packages/core/src/plugin/hooks.ts) |
| `StatusResolver` | 真 vs 假 | [`status/status-resolver.ts`](../packages/core/src/status/status-resolver.ts) |
| `StatusResolverDeps` | 真 vs 假 | [`status/status-resolver.ts`](../packages/core/src/status/status-resolver.ts) |
| `statusOf` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `StatusState` | 醉酒中毒 | [`domain/status.ts`](../packages/core/src/domain/status.ts) |
| `StorytellerAnswer` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `StorytellerDecider` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `StorytellerQuestion` | 说书人 | [`storyteller/decision-point.ts`](../packages/core/src/storyteller/decision-point.ts) |
| `Team` | 游戏状态与时钟 | [`domain/alignment.ts`](../packages/core/src/domain/alignment.ts) |
| `TruePlayer` | 身份与座位 | [`perception/player-ref.ts`](../packages/core/src/perception/player-ref.ts) |
| `TrueStatusResolver` | 真 vs 假 | [`status/status-resolver.ts`](../packages/core/src/status/status-resolver.ts) |
| `validateCharacterContract` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `validateCharacterContracts` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `validatePluginState` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |
| `validateUsesRemaining` | 契约校验 | [`plugin/contract.ts`](../packages/core/src/plugin/contract.ts) |

---

## 附：`@ticktale/characters` 里的名字

不在 core 的 106 个里，但写角色时会撞上，一并列出。

| 名字 | 一句话 | 什么时候用 |
|---|---|---|
| `defineCharacter(id, name, definition)` | 声明一个官方角色，顺带过契约校验、登记 id↔中文名。 | 每加一个新角色。 |
| `CharacterDefinition` | 角色定义的类型：除了 `id` 之外，跟 `CharacterPlugin` 一样。 | `defineCharacter` 的第三个参数。 |
| `characterName(id)` | 角色 id → 中文名。 | 要显示名字时。 |
| `characterId(name)` | 中文名 → 角色 id（就是用文档表里的原文查）。 | 从文档表反查 id 时。 |
| `createCharacterRegistry(plugins?)` | 造一个通用注册表。 | 测试或自定义角色集。 |
| `createOfficialRegistry()` | 造官方注册表；造的时候整份清单先过一遍契约校验。 | 宿主装配时。 |
| `officialCharacters` | 官方角色静态清单（目前是空数组，随角色逐批加）。 | 查看当前官方角色。 |

---

## 还卡住的话

如果某个名字在这份文档里还是没讲清楚，多半是因为它牵扯到一段完整流程。
那种情况建议直接看对应源文件的头部注释——本项目的注释是按"这是在做什么、
为什么要这样"写的，比逐个名字解释更连贯。
