# The TickTale · 日志系统设计

> 配套文档：[`Architecture.md`](./Architecture.md)（游戏核心架构）、[`ProjectStructure.md`](./ProjectStructure.md)（工程目录结构）、[`CharacterSkills.md`](./CharacterSkills.md)（角色能力清单）

本文设计两套互相独立的日志：

1. **对局行动日志**（`core/log/`）：游戏过程中记录"谁做了什么、谁得知了什么"，供对局未结束时按查看者权限过滤阅览。内容由引擎与角色插件**主动调用**写入——是"推"出来的叙事，不是从事件流"拉"出来的推导。
2. **服务器运行日志**（`apps/server/src/observability/`）：服务端运行期产生的运维日志，只给开发与运维看，绝不进协议。

## 目录

1. [两个日志的边界](#1-两个日志的边界)
2. [对局行动日志](#2-对局行动日志)
3. [服务器运行日志](#3-服务器运行日志)
4. [与既有文档的对应](#4-与既有文档的对应)

---

## 1. 两个日志的边界

一句话：**对局日志记录游戏里发生了什么，运行日志记录服务器上发生了什么**。两者零依赖——对局日志是领域状态，持久化走事件溯源，不经运行日志；运行日志不解析游戏内容的任何语义。

| | 对局行动日志 | 服务器运行日志 |
|---|---|---|
| 回答的问题 | 这局游戏里发生了什么 | 这台服务器上发生了什么 |
| 归属 | core 领域状态（`GameState.log`） | `apps/server` 观测设施 |
| 读者 | 玩家 / 说书人 / 旁观者，按可见性过滤 | 开发者 / 运维 |
| 离开服务器的通道 | 协议投影下发；history 持久化 | stdout / 文件，绝不进协议 |
| 时间 | 不存真实时钟（`seq` + day/phase 定序，core 是确定性的） | 存真实时间戳 |
| 持久化 | 随命令提交为领域事件，或随快照落盘 | 交给部署侧收集，与对局数据无关 |

注意区分三个"日志"，它们不是一回事：

| 名字 | 是什么 | 落在哪 |
|---|---|---|
| 对局行动日志 | 数据：玩家叙事，按人裁剪 | `core/log/` → `GameState.log` |
| 领域事件日志 | 机制：事件溯源的持久化载体 | ProjectStructure.md `core/events/`（另行落地） |
| 服务器运行日志 | 遥测：运维排障 | `apps/server/src/observability/`（本文 §3） |

对局行动日志与 history 事件溯源**互补不重叠**：history 负责"证据链"（真相时间线、假信息与真信息、回放重建），对局日志负责"叙事"（各方在游戏里看到的过程记录）。写入条目的内容由写入方决定，不由事件形状决定；条目将来作为领域事件持久化，那是持久化层的实现细节。

---

## 2. 对局行动日志

### 2.1 定位与权限需求

- 追加发生在游戏进程内，由两类写入者**主动调用**：引擎在关键动作点写，角色插件经 `ctx.log` 写。
- 对局未结束时的查看权限：

| 查看者 | 能看到什么 |
|---|---|
| 说书人 | **全部**条目 |
| 所有玩家 + 旁观者 | 白天的**公开声明**、**死亡记录**（`scope: 'public'` 的条目） |
| 某个玩家 | 上述公开条目 + **自己的**行动条目（`scope: 'player'` 且座位是自己） |

- 对局结束后**封卷**：日志对所有人放行全部条目（复盘语义）。

### 2.2 条目模型

日志是领域状态的一部分：`GameState` 增加一个字段，随命令提交、随快照持久化，投影层按查看者裁剪后才离开服务端（与 §15-4"只有投影可以离开服务端"同一条纪律）。

```ts
// core/log/log-entry.ts
export interface GameLogEntry {
  /** 局内序号，从 1 起单调递增 —— 条目身份、排序键、增量拉取游标。 */
  readonly seq: number;
  /** 追加时刻的 dayNumber 快照（夜晚时是"这一夜算第几天"）。 */
  readonly day: number;
  /** 追加时刻的阶段。 */
  readonly phase: Phase;
  readonly visibility: LogVisibility;
  readonly source: LogSource;
  /** 条目类型判别符：'learn' / 'death' / 'publicClaim' / 插件自定义……须匹配 `LOG_TYPE_PATTERN`。 */
  readonly type: string;
  /** 类型自己的载荷。core 不解释内容 —— 与 `LearnQuery` 同一哲学；须为 JSON 值。 */
  readonly data: LogData;
}

/** 载荷的取值词汇（core/domain/json.ts）：可 JSON 表示的值。 */
export type LogData = { readonly [key: string]: JsonValue };
export type JsonValue =
  | string | number | boolean | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type LogVisibility =
  | { readonly scope: 'public' }                          // 所有人可见
  | { readonly scope: 'storyteller' }                     // 仅说书人
  | { readonly scope: 'player'; readonly seat: number };  // 该座位玩家可见（说书人当然也可见）

export type LogSource =
  | { readonly actor: 'engine' }
  | { readonly actor: 'plugin'; readonly seat: number };
```

关键取舍：

- **不存真实时间戳**。core 是确定性领域层（不依赖真实时钟），排序权威是 `seq` + day/phase 快照；界面要展示时间，由服务端在投影/持久化时补。
- **`source` 不带角色**。公开条目的来源一旦携带 `role`，插件公开行动时就把自己（或被顶替者）的真实角色泄给了所有人。说书人渲染条目时从真相状态补角色即可——说书人本来就看得见真相。
- **不存夜序 `nightNumber`**。`phase` + `dayNumber` 快照足够 UI 解释"哪一夜"，不提前占坑。
- **载荷必须是 JSON 值，而不只是可深拷贝**。Date、Map、Set、undefined、BigInt、循环引用都能过 `structuredClone`，却过不了投影交给 protocol 时的 `gameLogEntrySchema`（`z.record(z.string(), z.json())`）；函数、Symbol 连 `structuredClone` 也拒绝。core 用 `LogData`（`domain/json.ts`）把约束前移到写入处的类型层，`LearnQuery` 与 `ctx.log` 的载荷同步收窄；投影仍用 `structuredClone` 深复制这些 JSON 值。
- **`type` 有共用字符集**。日志 `type` 与 protocol 的 `gameLogTypeSchema` 共用 `^[a-z][A-Za-z0-9_-]{0,63}$`（core 的 `LOG_TYPE_PATTERN`），`appendLogEntry` 在写入处断言、不合规抛 `LogEntryError`。协议对未知 type 放行，但整份视图里只要有一条条目的 type 不合规，投影就过不了校验；插件自定义 type 因此也必须落在这个字符集里。
- **条目一经追加，即视为对可见范围公开**。过滤层不洗数据（载荷对 core 不透明），所以有一条**写侧纪律**：公开条目的载荷只能装桌上人人都看得到的内容（座位号、声明原文这类），绝不能装真实角色 / 阵营 / 登记裁定。`scope: 'player'` 的条目可以装该玩家的私密信息，`scope: 'storyteller'` 的条目可以装机制细节（如死亡 tags）。这是写入者的责任，先靠 code review 守，将来可在契约层补公开条目的载荷键白名单。

```ts
// core/log/game-log.ts
export interface GameLog {
  /** 只增不改。追加是唯一合法写法，`appendLogEntry` 是唯一入口。 */
  entries: GameLogEntry[];
  /** 对局结束封卷：封卷后对一切查看者放行全部条目。引擎在胜负结算时置位。 */
  sealed: boolean;
}

export interface LogEntryInput {
  readonly source: LogSource;
  readonly visibility: LogVisibility;
  /** 须匹配 `LOG_TYPE_PATTERN`（与 protocol 的 `gameLogTypeSchema` 同一字符集）。 */
  readonly type: string;
  readonly data: LogData;
}

/** 盖 seq / day / phase 戳后追加，返回落好的条目。 */
export function appendLogEntry(state: GameState, input: LogEntryInput): GameLogEntry;

/** 对局结束封卷。 */
export function sealLog(log: GameLog): void;
```

### 2.3 写入面（一）：引擎的记录点

引擎在已有或规划中的关键动作点追加条目，全部集中记录如下：

| 记录点 | 条目 | 可见性 | 接缝状态 |
|---|---|---|---|
| 死亡结算管道阶段 3（`applyDeath` 落实后，含连锁逐条） | `death { seat, tags }` | storyteller | **已具备**：`createDeathResolver` 持有 `state`，直接追加 |
| 复活落实（`ctx.revive` 背后，`createRevivalActions`） | `revival { seat }` | storyteller | **已具备**：翻面成功才追加；对活人复活是空操作，不落条目 |
| `learn` 送达点（引擎拼上下文时的包装，见下） | `learn { info }` | player(self) | **已具备**：上下文构建是唯一咽喉点 |
| 公开声明分发 | `publicClaim { seat, claim: PublicClaim }` | public | **已具备**：白天总线在分发前落账 |
| 提名 / 逐票 / 计票结果 | `nomination { nominator, nominee }`、`vote { voter, nominee, inFavor }`、`voteResult { nominee, votes, result, tied, invalidated, adjustments }` | public | **已具备**：`day/nomination.ts` 经总线落提名条目，`day/voting.ts` 在指针定格时逐票落账；`passive.voteSettlement` 改写票数或作废后，`voteResult` 写结算后的票数与 `invalidated`，并把所有 `votes !== 1` 的票记进 `adjustments`（逐票条目仍是定格时的 +1，复盘按 `adjustments` 还原）。整项作废时 `votes` 归零而 `adjustments` 可能为空，复盘需先看 `invalidated` 再还原 |
| 死亡宣布（黎明宣布夜死、处决即刻） | `deathAnnounced { seat }` | public | **已具备**：处决与连锁由 `day/execution.ts` 逐条落账；黎明、白天命令与终局收场由 `engine/game-loop.ts` 对齐公开生死时补齐 |
| 复活公开宣布 | `revivalAnnounced { seat }` | public | **已具备**：`engine/game-loop.ts` 在黎明、白天命令与终局收场对齐公开生死时补发 |
| 处决公告、入夜 / 天亮 | `execution { seat }` 及其余阶段条目 | public | **已具备**：处决公告走白天总线；入夜 / 天亮由 `engine/game-loop.ts` 在迁移完成后落 `dawn` / `dusk` 条目 |
| 登记裁定（可选） | `registration { ... }` | storyteller | 随 `perception/perceive-resolver.ts` 落地 |

补充说明：

- **日志 `data` 按 `type` 分型，不复用命令 DTO**。`publicClaim` 条目存 `{ seat, claim }`，其中 `roleGuess.guesses[].target` 是 core 的 `PlayerRef { seat, alive }`；网络命令 DTO 只收座位号。协议为此单独提供 `publicClaimLogDataSchema` / `publicClaimLogClaimSchema`，前端不得拿 `publicClaimCommandSchema` 解析日志载荷。插件自定义 type 的载荷仍对协议不透明。

- **死亡双轨**。死亡落实时管道只写一条 storyteller 条目（带机制 tags，说书人实时可见）；玩家的公开"死亡记录"由**宣布动作**另写一条 public 条目——夜里死了人，天亮宣布才对玩家可见。这样"日志显示新死亡"不会把夜里的死讯提前漏给查日志的玩家，与《染·钟楼谜团》"黎明宣布死亡"的信息结构一致。
- **公开生死投影**。`projectGameView` 按完整日志顺序折叠 `public/deathAnnounced`、`public/revivalAnnounced`，开局座位默认存活；私密 `death` / `revival` 不改变公开标记。公告载荷的座位必须存在，否则抛 `GameProjectionError`。宣布死亡/复活的宿主必须写对应公告，仅改变 `Player.alive` 不会更新公开视图。
- **公开生死对齐**。`engine/game-loop.ts` 在黎明、白天改生死的命令（公开声明 / 说书人下刀）之后以及终局收场时，从完整日志重放两类公开公告（开局全活）并与真相比较，只补差；因此宣布责任集中在宿主循环，插件不自己宣布。终局必须先对齐再封卷 —— 封卷只放宽日志可见性，不会替投影补座位标记。
- **`learn` 自动记录**。引擎在拼 `PluginContext` 时包一层 `learn`：每次送达都追加一条 player(self) 条目，载荷就是 `LearnQuery` 原样。理由："玩家查看自己的行动"最完整的形态包含"收到过什么"，而逐个角色的插件手动 `log` 一定会漏；上下文构建是唯一咽喉点，一处包装全场生效。与状态修饰层（Architecture.md §7）的交互天然正确：醉酒/中毒玩家的 `learn` 被装饰器替换后，**实际送达的假信息**才是被记录的那条——对局日志记录"玩家视角发生了什么"，真假对照的真值时间线归 history。

### 2.4 写入面（二）：插件的 `ctx.log`

`PluginContext` 增加一个方法：

```ts
export type PluginLogScope = 'self' | 'public' | 'storyteller';

/** 判别符 + JSON 值字段表，整条原样落进日志的 `data`。`type` 须匹配 `LOG_TYPE_PATTERN`。 */
export type PluginLogPayload = { readonly type: string; readonly [key: string]: JsonValue };

interface PluginContext<TState extends PluginState = PluginState> {
  // …… 既有成员不变 ……

  /**
   * 往对局行动日志写一条。默认只有本人（和说书人）看得到；
   * 要公开必须显式声明，公开载荷不得携带超出桌面公共信息的内容。
   */
  log(payload: PluginLogPayload, scope?: PluginLogScope): Promise<void>;
}
```

- 默认 `'self'`——宿主映射为 `{ scope: 'player', seat: ctx.self.seat }`。契约默认安全：插件随手记一条，不会把只有自己该看的内容漏给全场；要公开（猎手开枪、月之子公开选择）必须显式 `'public'`。
- `payload.type` 与引擎条目共用字符集 `^[a-z][A-Za-z0-9_-]{0,63}$`；不合规的 type 在 `appendLogEntry` 处抛 `LogEntryError`，不会悄悄产出整份投影都校验不过的日志。
- 插件不能指定别人的座位：API 形状上就不给越权入口，记录一律以行动者本人身份落账。信任模型与 `kill` 一致（第一方插件可信），但约束写进形状而不是口头约定。
- `Promise<void>` 与上下文其他动词一致；追加是内存操作，返回即刻已落账。
- 醉酒/中毒的状态修饰层**不拦截** `log`——`log` 不是能力输出，是行动记录。玩家"以为自己做了"，日志记下的恰是行动者视角的事实（选了谁、发起了什么）；没发生的副作用（静默失败的 `kill`）自然不会有结果条目。

```ts
// 猎手：公开开枪，全员可见
onPublicClaim: async (ctx, event) => {
  // …… 既有判定 ……
  await ctx.log({ type: 'slayerShot', target: event.claim.target }, 'public');
  await ctx.log({ type: 'slayerShotReasoning', note: '……' });   // 默认仅自己可见
},
```

### 2.5 查看面：按查看者过滤与封卷

```ts
// core/log/log-view.ts
export type LogViewer =
  | { readonly kind: 'storyteller' }
  | { readonly kind: 'player'; readonly seat: number }
  | { readonly kind: 'spectator'; readonly fullTruth: boolean };

export function visibleLogEntries(
  log: GameLog,
  viewer: LogViewer,
  options?: { readonly afterSeq?: number },
): readonly GameLogEntry[];
```

过滤规则：

1. `log.sealed` → 对一切查看者放行全部。
2. 说书人 → 全部。
3. 玩家（座位 n）→ `public` + `player(n)`。
4. 旁观者 → `fullTruth: true` 等同说书人视图；否则仅 `public`。`fullTruth` 来自开局设置里的旁观者可见性（ProjectStructure.md §6），由宿主映射进 `LogViewer`——core 只认查看者形状，不认房间角色。
5. `afterSeq` → 只返回 `seq > afterSeq` 的条目。core 保留这个过滤能力；网络增量同步不再使用 seq 游标，而是按送达顺序 offset 分页（§2.6），因为页内 seq 可能倒序。

投影集成：`core/view/projector.ts` 用 `visibleLogEntries` 过滤后组装视图的 `log` 段，元数据按字段白名单复制、载荷用 `structuredClone` 深复制（载荷是 `LogData` 限定的 JSON 值），返回对象不共享权威状态引用。条目的载荷语义不再裁剪，公开信息安全仍取决于写侧纪律。`GameViewer` 的旁观者不接受 `fullTruth` 参数，投影器从 `state.setup` 映射到 `LogViewer`。WS 扇出不再下发日志内容：快照用 `withLog: false` 投影，内容由客户端按 §2.6 拉取。

`afterSeq` 只过滤输出日志；投影器仍可读完整日志重建公开生死，宿主也可以在提交边界维护公开生死表并通过 `options.publicAlive` 直接查表。封卷后可见性扩大，若沿用封卷前的游标，会遗漏此前被过滤的旧私密条目；客户端应保留旧条目、把送达位置归零后从 0 重拉，按 `seq` 去重补齐。

### 2.6 网络同步：快照只报长度，日志按页拉

对局日志不再随快照整份下发。`session.get` / `session.updated` 的 `game` 段只带一个必填标量 `logHead`：该查看者**已送达的可见日志条数**。客户端需要内容时发：

```ts
type SessionLogRequest = {
  type: 'session.log';
  payload: { roomId: string; afterOffset: number };
};
type LogView = { entries: GameLogEntry[]; head: number; hasMore: boolean };
```

- **页大小由服务端固定**（协议 `LOG_PAGE_SIZE = 500`），客户端只能给 `afterOffset`，不能指定 `limit`。
- **`afterOffset` 是送达顺序数组里的位置下标（从 0 开始），不是 `seq`**。`logHead` 是条数，不是日志序号；判断有没有新日志永远用 `head > offset`。
- **送达顺序不是 seq 顺序**。一次行动里可能先写下公开条目（seq 5，提交前对其他人不可见），随后送达私密 `learn`（seq 6，立即可见）。索引只按实际送达先后追加，因此页内 seq 可能倒序；客户端按 seq 归并去重。页内 seq 只要求唯一，不要求递增或小于 `head`。
- 客户端下一页用 `afterOffset + entries.length`，直到 `hasMore === false`。

`GameSession` 在内存里为每个查看者维护一条只追加的 seq 数组：

| 流 | 内容 |
|---|---|
| `fullStream` | 说书人 / 全真相旁观者可见的全部条目（含临时 learn）；封卷后所有人共用 |
| `publicStream` | 已提交的公开条目 |
| `seatStreams[seat]` | 公开条目 + 该座位的私密条目 + 该座位收到的临时 learn |

索引只在 `commitBaseline()` 更新；唯一的提前入口是临时 `learn` 送达。**不能挂到 `appendLogEntry` 上**——未提交的公开条目在投影里仍被扣住，提前进流会泄露当前行动结果。

投影路径相应改为：`snapshot()` 用 `withLog: false` 直接投影 `baseline`，公开生死查 `commitBaseline()` 增量维护的 `publicAlive` 表（core 缺省时仍回退到按日志重放）；`cloneBaseline()` 只复制数组、共享不可变的日志条目。`logView()` 只切片并逐条复制当前页，返回 `head / hasMore`。

拉取入口必须走 `loadSession`（鉴权 + 成员校验），非成员返回 `not-member`。`session.log` 在通信层绕过请求缓存（不生成指纹、不读写缓存、不触发缓存条数上限），但**不绕过鉴权和限流**，并始终返回完整响应信封。

### 2.7 持久化与复盘

- 追加发生在命令内部，随命令一起提交：`events/` 落地后，"追加日志条目"作为领域事件持久化（载荷即条目）；在那之前随命令提交的领域状态快照持久化（网络快照不携带日志内容）。
- history 回放按事件流重建 `GameState.log`，`fog-of-war.ts` 复用同一个 `visibleLogEntries`；复盘视图 = 封卷语义，全员全见。
- 对局结束后的"真相时间线"（Architecture.md 开放问题 7）仍归 history 事件流——真假信息的对照在证据链里，不在叙事日志里。

### 2.8 模块落位

```text
packages/core/
├─ src/
│  ├─ log/                          # 新目录：对局行动日志
│  │  ├─ log-entry.ts               # GameLogEntry / LogVisibility / LogSource
│  │  ├─ game-log.ts                # GameLog 聚合 + appendLogEntry / sealLog
│  │  └─ log-view.ts                # LogViewer + visibleLogEntries
│  ├─ domain/json.ts                # JsonValue / LogData：日志载荷的 JSON 词汇
│  ├─ domain/game-state.ts          # GameState 增 readonly log: GameLog
│  ├─ plugin/plugin-context.ts      # PluginContext 增 log(payload, scope?)
│  ├─ death/death-resolver.ts       # 阶段 3 落实死亡后追加 storyteller 条目
│  └─ index.ts                      # 导出上述类型与函数
```

随 `day/` / `game-loop` / `events/` 落地再接线的点见 §2.3 表格。测试：`test/log-view.test.ts`（过滤矩阵：说书人 / 玩家 / 旁观者两态 / 封卷 / afterSeq）、`test/log-view` 外的追加单测（seq 单调、day/phase 快照）、`packages/room/test/game-log.test.ts`（临时 learn 先送达、提交后补公开条目、offset 分页、封卷重拉、公开生死增量、`not-member`）、death-resolver 测试补条目断言、night-test-kit 测试桩补 no-op `log`。

### 2.9 开放问题

1. **`ctx.choose` 是否自动记录**。倾向记录（行动者视角），但醉酒玩家"以为自己成功"的呈现细节需要跟夜晚命令落地一起拍板。
2. **公开条目载荷键白名单**是否进契约校验（防插件把真相塞进公开条目）——先靠写侧纪律，出现第一例违规再上机制。
3. **条目 type 的 UI 渲染目录**（protocol 层的枚举与前端渲染映射）随 `protocol/dto/game.ts` 落地时固化。
4. **提名 / 投票条目粒度**——已拍板为**逐票公开**（Architecture.md §5「投票流程」：指针逐个计票、每票过账即公开），随 `day/voting.ts` 落地。

---

## 3. 服务器运行日志

### 3.1 定位与边界

- 只服务于开发与运维：排障、审计运行行为、观察性能。**绝不进协议**，绝不进 `GameState`，也绝不进 history。
- core 永不引入（工程约束 1：core 禁止 I/O）。各领域包**需要时**才在各自 `ports.ts` 声明一个最小 `Logger` 接口（结构化兼容，见 §3.2），缺省 no-op，由组合根绑定真实现——没有绑定时测试安静、包零依赖。
- 运行日志**不知道游戏内容**：不记录真实角色、阵营、登记裁定内容、假信息内容、说书人决策载荷。运行日志永远不可能因为被截图、共享、被支持人员阅读而毁掉一局——这是"只有投影可以离开服务端"（ProjectStructure.md §15-4）在运维侧的延伸。

### 3.2 结构与接口

落位 `apps/server/src/observability/`（ProjectStructure.md §11 已规划）：

```text
apps/server/src/observability/
├─ logger.ts          # pino 实例：环境分级、redaction、child 绑定
└─ request-context.ts # AsyncLocalStorage：requestId / accountId / roomId / gameId 贯穿一次请求
```

技术选型：**pino**。结构化 JSON、性能好、redaction 内建，Fastify 生态原生集成；开发期配 `pino-pretty` 人类可读输出。

组合根之外的包用端口注入：

```ts
// 例：packages/room/src/ports.ts —— 需要日志的包各自声明最小接口（结构化兼容 pino 适配器）
export interface Logger {
  child(bindings: Record<string, unknown>): Logger;
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}
```

`request-context.ts` 用 `AsyncLocalStorage` 保存 `{ requestId, accountId, roomId, gameId, decisionId }`，HTTP 中间件（`request-id.ts`）与房间命令队列写入，`logger.ts` 据此自动 child 绑定——一次请求 / 一条命令内的每行日志都自动带上关联 id，调用方不需要手工传。

### 3.3 记录内容清单

| 层 | 事件 | 级别 | 关键字段 |
|---|---|---|---|
| http | 请求完成 | info | method, path, status, durationMs, requestId |
| http | 5xx / 未捕获异常 | error | + stack |
| ws | 连接建立 / 断开 / 认证失败 / 断线恢复 | info / debug / warn | accountId, logHead / afterOffset |
| application | 命令收到 → 完成 | info | roomId, gameId, commandType, durationMs |
| application | 命令校验拒绝 | warn | 稳定错误码 |
| application | 说书人决策挂起 / 恢复 | info | decisionId, decisionType, 等待时长（**不记载荷**） |
| engine | `dispatch()` 抛错 | error | stack, gameId |
| jobs | 房间回收 / 历史落盘 / 令牌清理 | debug / info | — |
| infra | DB / Redis 连接、重连、池耗尽 | info / warn | — |
| process | 启动（配置摘要，去密钥）/ 优雅退出 / unhandledRejection | info / fatal | — |

原则：记**标识与结果**（id、类型、时长、错误码），不记**内容**（载荷、决策内容、游戏真相）。

### 3.4 脱敏红线

- **密码与令牌永不入日志**：pino `redact` 固化 `req.headers.authorization`、`*.password`、`*.token` 等路径，作为 `logger.ts` 的固定配置，不靠调用方自觉。
- **游戏真相不入运行日志**：见 §3.1。要排查一局游戏的过程，用 history 包的领域事件流（有权限边界管着），不是翻服务器日志。
- 说书人决策只记 `decisionId` + 类型 + 等待时长——决策内容（比如"登记 P5 为恶魔"）是真相。

### 3.5 环境与输出

- 开发环境：pretty 输出，级别 `debug`。
- 生产环境：JSON lines 写 **stdout**（12-factor），由部署侧（容器 / systemd）收集与轮转；裸机部署兜底 `pino-roll` 按天轮转。级别经 `LOG_LEVEL` 环境变量调整。
- 进程级兜底：`unhandledRejection` / `uncaughtException` → fatal 日志 + 优雅退出，交给部署侧重启。

### 3.6 测试

logger 是基础设施，测试保持轻量：redaction 规则单测（内存 stream 断言敏感字段被剔除）、`request-context` 传播单测、一条集成用例（跑一条命令，断言日志行携带 `gameId` 绑定）。

---

## 4. 与既有文档的对应

| 本文概念 | 落地位置 | 关联既有设计 |
|---|---|---|
| 对局行动日志状态 | `core/log/` → `GameState.log` | ProjectStructure.md §3（core 目录树） |
| 插件写入面 | `PluginContext.log` | Architecture.md §3（插件上下文）、§7（状态修饰层不拦截） |
| 引擎记录点 | 死亡管道阶段 3、`learn` 包装、白天总线、game-loop | Architecture.md §5/§6 |
| 查看面 | `visibleLogEntries` + `core/view/projector.ts` | Architecture.md §8（信息隔离）、ProjectStructure.md §3 view 树 |
| 封卷与复盘 | `GameLog.sealed` + `history/fog-of-war` | Architecture.md 开放问题 7 |
| 运行日志 | `apps/server/src/observability/` | ProjectStructure.md §11 |
| 网络日志分页 | `logHead` / `afterOffset` | `packages/room` 的 `GameSession.logView` 与 server 的 `session.log` |
| core 本地过滤 | `afterSeq` | `packages/core/src/log/log-view.ts` |

**刻意未包含**（不在本文落地）：`core/events/` 领域事件层本体；`day/` 白天总线与 `game-loop` 的公开条目接线；metrics / tracing（observability 其余两项）；前端日志视图组件（`apps/web features/game/components/event-log`）。
