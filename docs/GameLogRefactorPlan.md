# 对局日志改为「送达数组 + offset 游标拉取」

## Context

当前每个 `session.updated` 都携带该查看者**完整可见日志**（[view-mapper.ts](file:///D:/Program/The-TickTale/apps/server/src/view-mapper.ts#L34)）：房间任何变化都会把 `GameDto.log` 整段重新序列化推送，日志随对局线性增长，WS 帧体积与序列化成本一路上升。

已拍板的方向：**服务端为每类查看者维护一条「送达顺序」的 append-only seq 数组，快照只下发该数组长度，客户端用 `afterOffset` 按位置分页拉取，再按全局 `seq` 排序去重。** 统一走拉取——首次加载、断线重连的 `session.get` 也不再携带日志。

目标：快照体积与日志长度解耦；单次拉取响应有固定条目上限；重连后客户端按本地 offset 补齐；拉取失败可重试；服务端不为每条连接保存日志状态。

顺带修掉投影里唯一依赖日志的字段：非说书人的 `players[].alive` 目前是从公开公告重放出来的（[projector.ts:117-129](file:///D:/Program/The-TickTale/packages/core/src/view/projector.ts#L117-L129)），每次快照 × 每个连接都要扫整本日志。本次改成在提交边界 `commitBaseline()` 用新增条目录维护，投影只查表；快照路径因此不再需要合并/复制整份日志。

写路径也顺带降一档：每个行动在 [game-session.ts:132-136](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L132-L136) 深拷贝整份状态（含整本日志），成本是 O(条目 × data)。日志条目「只增不改」，`baseline.log.entries` 只需复制数组、共享条目对象，这部分从深拷贝降为 O(条目) 指针拷贝（见 step 2）。

与旧草案的区别：不再有 `logCursor`（已提交水位），不再要求页内 seq 严格递增，不再有「整轮分页完成后才推进水位」的限制。位置（offset）本身是 append-only 的，每一页成功后都可以安全推进。

## 契约（protocol v4）

### 快照只带送达长度

[game.ts:42-73](file:///D:/Program/The-TickTale/packages/protocol/src/dto/game.ts#L42-L73) 的 `gameSchema`：

- **删除** `log: z.array(logSchema)`（[:55](file:///D:/Program/The-TickTale/packages/protocol/src/dto/game.ts#L55)）与 superRefine 里「日志 seq 严格递增」的判定（[:66](file:///D:/Program/The-TickTale/packages/protocol/src/dto/game.ts#L66)）；保留其余一致性校验。
- **新增**（必填）`logHead: sequenceSchema` —— 该查看者**已送达的可见条目数（count）**，不是 seq。玩家自己的临时 learn 在送达时就会让 head +1。
- **不新增 `logCursor`**：offset 是位置而不是 seq 水位，前一页取回多少就推进多少，不存在「临时 learn 让 seq 水位越过未提交条目」的缺口；因此不需要「已提交安全水位」这个第二字段，也不需要 `logCursor <= logHead` 约束。

> 命名沿用 `logHead`，但语义从「最大可见 seq」变成「可见送达条数」。实现与文档里都要按 count 使用；旧客户端由版本号拦下。

### 新增拉取请求与响应

```ts
// requestPayloadSchemas
'session.log': z.strictObject({ roomId: roomCodeSchema, afterOffset: sequenceSchema })

// 页大小由服务端固定，客户端不传 limit：避免把分页参数变成新的滥用面。
export const DEFAULT_LOG_PAGE_SIZE = 500;

export const logViewSchema = z.strictObject({
  entries: z.array(logSchema).max(DEFAULT_LOG_PAGE_SIZE), // 按送达顺序，seq 可以倒序
  head: sequenceSchema,                                  // 当前送达条数（count）
  hasMore: z.boolean(),                                  // 位置 afterOffset + entries.length 之后是否还有
}).superRefine((view, ctx) => {
  // 页内 seq 只要求唯一，不要求递增，也不要求 <= head：
  // 一次 checkpoint 可能先送达 learn 6、随后补提交公开 5，页就是 [6,5]；
  // 而 head 是位置数，seq 6 远大于 head=1 是合法的。
  if (new Set(view.entries.map(entry => entry.seq)).size !== view.entries.length) {
    ctx.addIssue({ code: 'custom', message: 'log entries must be unique' });
  }
  // hasMore=true 时 entries 不能为空，否则客户端无法推进下一页。
  if (view.hasMore && view.entries.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'hasMore requires entries' });
  }
});
export type LogViewDto = z.infer<typeof logViewSchema>;
```

- **为什么固定页大小**：[ws.ts:38-44](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L38-L44) 在 `bufferedAmount > 1MB` 时直接以 1013 关闭连接，客户端 `request` 还有 20 秒超时（[network.ts:137](file:///D:/Program/The-TickTale/apps/web/src/shared/network.ts#L137)）。500 条只约束条目数，不约束单条 `data` 体积（见「风险与取舍」）。
- **分页规则**：服务端取可见送达数组的 `[afterOffset, afterOffset + DEFAULT_LOG_PAGE_SIZE)` 位置切片；`head = 数组长度`；`hasMore = afterOffset + entries.length < head`；客户端下一页用 `afterOffset + entries.length`。每页都返回**当前** head。
- **映射口径保持现状**：`mapLogEntry` 沿用当前 [view-mapper.ts:34-36](file:///D:/Program/The-TickTale/apps/server/src/view-mapper.ts#L34-L36) 的字段白名单（`seq/day/phase/type/data/sourceSeat`），不要顺手补 `sourceRoleId`。客户端 [remoteAdapter.ts:111](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L111) 的 `receipt()` 会读 `entry.sourceRoleId`，但服务端现在从不填它——这是既有失效字段，另案处理。
- [envelope.ts](file:///D:/Program/The-TickTale/packages/protocol/src/envelope.ts)：`clientRequestSchema` 增加 `roomCommand('session.log', requestPayloadSchemas['session.log'])`（[:24-61](file:///D:/Program/The-TickTale/packages/protocol/src/envelope.ts#L24-L61)）；`serverResponseSchema.ok=true` 的 `result` union 增加 `logViewSchema`（[:68](file:///D:/Program/The-TickTale/packages/protocol/src/envelope.ts#L68)）。
- [version.ts](file:///D:/Program/The-TickTale/packages/protocol/src/version.ts)：`PROTOCOL_VERSION` 3 → 4。`strictObject` 会让旧 bundle 拒绝新快照，版本号让旧客户端明确失配；部署后要求硬刷新。

## 服务端送达索引（关键不变量）

索引挂在 `GameSession` 内（与 [game-session.ts:108](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L108) 的 `deliveredInformation` 同层，进程内、随会话销毁）：

```ts
let fullStream: number[] = [];                     // 说书人 / fullTruth 旁观者；也是封卷后所有人的流
let publicStream: number[] = [];                   // 公开观众
const seatStreams = new Map<number, number[]>();   // 每个座位：公开 + 本座位私密 + 本座位临时 learn
let baselineMaxSeq = 0;                            // 已提交基线最大 seq
let capturedThrough = 0;                           // captureDeliveredInformation 的增量游标
const provisionalSeqs = new Map<number, number>(); // 临时 learn seq -> 座位，checkpoint 时跳过重复追加
```

### 三条流的内容

- `fullStream`：说书人可见的一切——**所有**已提交条目（公开、`storyteller`、每个 `player:seat`），加上所有临时 learn（learn 也是说书人可见的）。封卷后它也成为玩家/公开观众的流。
- `publicStream`：只含已提交的 `visibility.scope === 'public'` 条目。
- `seatStreams.get(seat)`：已提交的公开条目 + 该座位的 `player:seat` 条目 + 该座位在未提交期间送达的 learn。
- 流里存的是全局 `seq`，不存条目对象；条目按 `seq` 从基线或临时表解析（见下）。

### head 与 offset

`head(viewer)` 直接返回对应流的 `length`：

- 玩家（`seat`）→ `seatStreams.get(seat)!.length`；
- `spectatorVisibility: 'public'` 的旁观者 → `publicStream.length`；
- 说书人 / `spectatorVisibility: 'storyteller'` 的旁观者 → `fullStream.length`；
- 封卷（`baseline.log.sealed === true`）后所有人都用 `fullStream.length`；
- 没有基线（尚未发牌）→ `0`。

一次拉取返回 `stream.slice(afterOffset, afterOffset + limit)` 对应的条目。因为流只追加，`afterOffset` 是稳定位置；客户端每成功取回一页就把它推进 `entries.length`，不需要等整轮结束，也不会跳过稍后才提交进流的条目。

### 为什么按送达顺序而不是 seq 顺序

一次 busy 操作里可能先追加公开条目 seq 5（未提交、不可见），再送出 learn seq 6（立即可见）。如果数组保持 seq 有序，提交 seq 5 时就得插到 6 前面，位置发生移动，offset 失效，还会引入二分插入。

送达数组直接 `push(5)` 得到 `[...,6,5]`，位置不动，代价是页内 seq 可能倒序。客户端本来就按全局 seq 归并去重（条目按 seq 不可变），所以这个代价落在读侧一次排序/归并，而不是写侧插入。

### 索引维护点

- **只在 checkpoint 提交**：`checkpoint()`（[game-session.ts:132-136](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L132-L136)）与 `onDealt` 里直接赋 baseline（[:174-178](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L174-L178)）都改走同一个 `commitBaseline()`：`baseline = cloneBaseline(engine.state)` 后，对 `seq > 旧 baselineMaxSeq` 的每条新提交条目按可见性追加——`fullStream` 收全部，`publicStream` 收 public，对应座位流收 public + 自己的 `player` 条目；`provisionalSeqs.has(seq)` 的条目跳过（它送达时已经进过座位流/`fullStream`）。然后 `baselineMaxSeq = 基线最后一条的 seq`、`deliveredInformation.clear()`、`provisionalSeqs.clear()`、`capturedThrough = baselineMaxSeq`。同一轮新条目里 `public` 的 `deathAnnounced` / `revivalAnnounced` 顺带更新 `publicAlive`（见 step 2）。
- **基线克隆共享日志条目**：`cloneBaseline()` 只复制日志数组，条目对象与 `engine.state.log.entries` 共享：

  ```ts
  function cloneBaseline(state: GameState): GameState {
    const entries = state.log.entries;
    // 其余状态照旧深拷贝，只把 log.entries 换成空数组，再挂回共享条目
    const copy = structuredClone({ ...state, log: { ...state.log, entries: [] } });
    copy.log.entries = entries.slice();
    return copy;
  }
  ```

  依据：[log-entry.ts:21-34](file:///D:/Program/The-TickTale/packages/core/src/log/log-entry.ts#L21-L34) 的字段与 [json.ts:11-18](file:///D:/Program/The-TickTale/packages/core/src/domain/json.ts#L11-L18) 的 `LogData` 递归只读，唯一写入点是 [game-log.ts:46-63](file:///D:/Program/The-TickTale/packages/core/src/log/game-log.ts#L46-L63) 的 `push`（承认「只增不改」，[game-log.ts:19-24](file:///D:/Program/The-TickTale/packages/core/src/log/game-log.ts#L19-L24)）；`visibleLogEntries` / `copyLogEntry` 对条目只读，投影在写出时逐条复制。因此每次 action 的克隆从 O(条目 × data) 降到 O(条目) 指针拷贝。基线拿到的是独立数组，引擎之后 `push` 只增长自己的数组，不会让基线多出未提交条目；条目对象本身无人就地改写，共享是安全的。这与下面「临时 learn 进流」存引用是同一条不变量，不需要新增测试（行为与协议均不变）。
- **临时 learn 在送达时进流**：[game-session.ts:110-120](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L110-L120) 的 `captureDeliveredInformation()` 改成增量：只看 `seq > capturedThrough` 的新条目，遇到 `type === 'learn' && visibility.scope === 'player'` 就记入 `deliveredInformation`（存条目引用即可，条目不可变，不必 `structuredClone`），同时把 seq 追加到该座位的流和 `fullStream`，并记入 `provisionalSeqs`；最后 `capturedThrough` 前移。不能每次变化全量扫描，否则索引会重复追加。
- **绝不挂在 `appendLogEntry` 上**：未提交的公开条目在投影里是被扣住的（`projectedState()` 只合并 baseline + 临时 learn），提前进流会直接泄露当前行动的结果。
- 座位流在 `commitBaseline()` 里按 `baseline.players` 懒建空数组；learn 的座位一定在局内，直接 `get(seat)` 即可。

### 条目解析

```ts
// seq 从 1 连续（game-log.ts:46-63），基线条目可直接下标。
const resolve = (seq: number) => seq <= baselineMaxSeq
  ? baseline!.log.entries[seq - 1]!
  : deliveredInformation.get(seq)!;
```

解析不到说明流与基线/临时表失配，按内部错误抛出（正常不可达）。若将来支持日志裁剪，这里的下标查找必须换成 Map。

### 封卷

封卷只改变可见性、不新增/删除条目：`baseline.log.sealed` 置位后，`head(viewer)` 与流选择都切到 `fullStream`。客户端保留已缓存条目、`offset` 归零后从 0 重拉，按 seq 去重补齐此前看不到的私密条目。服务端不需要搬动任何数组。

## 实施步骤

### 1. core：投影可选跳过日志，暴露查看者映射与单条复制

- [projector.ts:26-29](file:///D:/Program/The-TickTale/packages/core/src/view/projector.ts#L26-L29)：`GameProjectionOptions` 增加 `withLog?: boolean`。[projectFields](file:///D:/Program/The-TickTale/packages/core/src/view/projector.ts#L92-L115) 的第三参类型要从 `VisibleLogOptions` 改为 `GameProjectionOptions`——否则 `options.withLog` 读不到；函数体改为 `log: options.withLog === false ? [] : visibleLogEntries(...).map(copyLogEntry)`。
- [projector.ts:76](file:///D:/Program/The-TickTale/packages/core/src/view/projector.ts#L76) / [:117-129](file:///D:/Program/The-TickTale/packages/core/src/view/projector.ts#L117-L129)：`GameProjectionOptions` 再增加 `publicAlive?: ReadonlyMap<number, boolean>`；`projectPublicPlayers(state, publicAlive?)` 在收到该表时按 `state.players` 的座位序输出 `{ seat, alive: publicAlive.get(seat) ?? true }`，**不再扫描 `state.log`**；缺省时保留现有重放逻辑（core 自包含，既有投影测试不变）。维护责任归宿主，见 step 2。
- [projector.ts:52-54](file:///D:/Program/The-TickTale/packages/core/src/view/projector.ts#L52-L54)：把内联的 `viewer -> LogViewer` 映射抽成 `export function resolveLogViewer(viewer, setup)`，`projectGameView` 内部改用它；room 用它决定 `spectator` 是否 `fullTruth`，避免两套映射漂移。
- [projector.ts:132-146](file:///D:/Program/The-TickTale/packages/core/src/view/projector.ts#L132-L146)：把私有的 `copyLogEntry` 导出。room 的窄路径拉取只克隆当前页，不能为复制几十条而投影整份日志。
- [index.ts:38-39](file:///D:/Program/The-TickTale/packages/core/src/index.ts#L38-L39)：导出 `resolveLogViewer` 与 `copyLogEntry`。
- [log-view.ts:14-20](file:///D:/Program/The-TickTale/packages/core/src/log/log-view.ts#L14-L20)：`afterSeq` 的宿主路径不再使用（改由 room 的送达索引承担），但 core 内工具仍可保留；只把指向不存在的 `communication/reliability/resume.ts` 的注释改为指向本方案，避免误导。

### 2. room：送达索引、head 与分页视图

- [game-session.ts:24-40](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L24-L40)：`GameSessionSnapshot` 增加必填 `logHead: number`。
- 新增导出类型：

  ```ts
  export interface GameLogView {
    readonly entries: readonly GameLogEntry[];
    readonly head: number;
    readonly hasMore: boolean;
  }
  export interface GameLogViewOptions {
    readonly afterOffset?: number;
    /** 单次返回上限；缺省不截断（HTTP 入口固定传 DEFAULT_LOG_PAGE_SIZE）。 */
    readonly limit?: number;
  }
  ```

- [game-session.ts:76](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L76)：接口增加 `logHead(viewer: GameViewer): number` 与 `logView(viewer: GameViewer, options?: GameLogViewOptions): GameLogView`。
- `GameSession` 闭包内新增 `publicAlive = new Map<number, boolean>()`（与 `deliveredInformation` 同层），作为**非说书人座位的公开生死唯一来源**：
  - 只在 `commitBaseline()` 维护：首个基线先把 `baseline.players` 全部置 `true`，再按 seq 顺序应用基线里的全部公开公告；之后只处理 `seq > 旧 baselineMaxSeq` 的条目，`visibility.scope === 'public'` 且 `type` 为 `deathAnnounced` / `revivalAnnounced` 时改表，其余忽略。成本 O(本次新增条目)，与日志长度无关。
  - **绝不能挂在 `appendLogEntry` 或临时 learn 送达路径上**：夜死只写 storyteller 条目（[death-resolver.ts:87-101](file:///D:/Program/The-TickTale/packages/core/src/death/death-resolver.ts#L87-L101)），公开公告要等黎明；即便 busy 中写入了公开公告，也必须等 checkpoint 才对查看者可见。与送达流的"只在提交时更新"是同一条不变量。
  - 通过 `GameProjectionOptions.publicAlive` 传给投影；`project()` 也要传（它仍用 `projectedState()` 输出含临时 learn 的日志）。
- [game-session.ts:370-396](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L370-L396) `snapshot()`：
  - 先 `captureDeliveredInformation()`，再**直接从 `baseline` 投影**：`baseline ? projectGameView(baseline, viewer, { playerKnowledge: knowledge, withLog: false, publicAlive }) : null`。快照不再调用 `projectedState()`——公开生死查表、日志又不下发，没必要合并/复制整份 entries；这同时消掉了每个查看者一次 O(日志长度) 的数组拷贝。
  - `logHead = logHeadFor(viewer)`（上文的流长度）；`baseline` 为 `null` 时 `view: null`、`logHead: 0`，不能拿 `engine.state` 现算。
- `logView()` 实现（**不要**为拿日志去调 `projectGameView`，那会顺带构建 players/decisions 并整份克隆）：
  - `if (!baseline) throw new RoomError('game-not-started', ...)`（无基线时没有任何已送达条目）；
  - 取流，`const start = options.afterOffset ?? 0`；`start >= stream.length` 时返回 `{ entries: [], head: stream.length, hasMore: false }`；`afterOffset > head` 由客户端做防御性重置，服务端不报错；
  - `const page = stream.slice(start, options.limit === undefined ? undefined : start + options.limit)`；`entries: page.map(seq => copyLogEntry(resolve(seq)))`；`head: stream.length`；`hasMore: start + page.length < stream.length`。
  - 只克隆当前页，不能先整份 `structuredClone` 再切片。
- [game-session.ts:262-265](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L262-L265) `projectedState()`：利用「baseline 是已提交前缀、`deliveredInformation` 的 seq 都大于 `baselineMaxSeq`」这一不变量，改成 `entries: [...baseline.log.entries, ...[...deliveredInformation.values()].sort((a, b) => a.seq - b.seq)]` 后再浅拷贝数组；删掉全量 `Map` + 全量 `sort`。这是索引设计顺带修掉的每帧 O(n log n)。快照路径已改成直接投影 `baseline`，它只剩 `project()`（完整视图，非推送热路径）一个调用方。
- [room-manager.ts:156](file:///D:/Program/The-TickTale/packages/room/src/room-manager.ts#L156)：接口增加 `getGameLog(roomId, actorId, options?: GameLogViewOptions): Promise<GameLogView>`；实现置于 [getGameSnapshot](file:///D:/Program/The-TickTale/packages/room/src/room-manager.ts#L947-L953) 旁，必须走 [loadSession](file:///D:/Program/The-TickTale/packages/room/src/room-manager.ts#L317-L329)（`assertRoomAction('read')` + `requireMember`），不能只 `find()`——否则非成员、已关闭房间会拿到日志。
- 把 [room-manager.ts:949-950](file:///D:/Program/The-TickTale/packages/room/src/room-manager.ts#L949-L950) 与 [1003-1010](file:///D:/Program/The-TickTale/packages/room/src/room-manager.ts#L1003-L1010) 重复的 `room/member -> GameViewer` 映射抽成局部 helper，三处共用（说书人 → storyteller；`member.seat === null` → spectator；否则 player）。
- [room/index.ts:13-14](file:///D:/Program/The-TickTale/packages/room/src/index.ts#L13-L14)：导出 `GameLogView`、`GameLogViewOptions`。

### 3. server：映射与路由

- [view-mapper.ts:5-42](file:///D:/Program/The-TickTale/apps/server/src/view-mapper.ts#L5-L42)：
  - `mapGameSnapshot` 删除两处 `log` 映射（空视图分支 [:7-12](file:///D:/Program/The-TickTale/apps/server/src/view-mapper.ts#L7-L12)、正常分支 [:34-36](file:///D:/Program/The-TickTale/apps/server/src/view-mapper.ts#L34-L36)），两处都改为输出 `logHead: snapshot.logHead`。空视图分支没有会话状态，写 `0`。
  - 抽出 `mapLogEntry(entry: GameLogEntry): LogDto`（沿用原字段白名单）。
  - 新增 `mapLogView(view: GameLogView): LogViewDto`，直接构造 DTO（含 `head/hasMore`），**不要**再 `logViewSchema.parse`：唯一的 schema 校验发生在 [ws.ts:41](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L41) 的 `send`；这里再 parse 一次等于每页做两遍 zod 遍历。
- [application.ts:88-144](file:///D:/Program/The-TickTale/apps/server/src/application.ts#L88-L144)：增加
  `case 'session.log': return mapLogView(await manager.getGameLog(id, aid, { afterOffset: request.payload.afterOffset, limit: DEFAULT_LOG_PAGE_SIZE }));`；`DEFAULT_LOG_PAGE_SIZE` 从 `@ticktale/protocol` 导入，保证路由与 schema 的 `.max()` 是同一个值。
- [ports.ts](file:///D:/Program/The-TickTale/packages/communication/src/ports.ts)：无需改动（`request` 已是 `Promise<unknown>`）。

### 4. communication：拉取请求绕过整段请求缓存

- [ws.ts:48-74](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L48-L74) `perform()`：**在函数开头（TTL 清理扫描与重复键查找之前）对 `request.type === 'session.log'` 直接执行并返回**，不做 `fingerprint`、不查缓存、不写缓存、也不触发 10,000 上限检查。
- **必须返回完整响应信封，不能只返回 `app.request()` 的 result**。调用方 [ws.ts:176-177](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L176-L177) 把 `perform` 的返回值原样交给 `send`，而 [send](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L38-L44) 用 `serverMessageSchema` 校验；裸 result 没有 `version/kind/requestId/ok`，会校验失败并以 1011 关闭连接。把 [ws.ts:66-69](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L66-L69) 的成功/失败包装抽成局部 `execute(actor, request)`，缓存路径与绕过路径都调它。
- **不能写成「在 `cache.set` 前返回」**：`cache.size >= 10_000` 的上限检查在 [ws.ts:65](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L65)，早于 `cache.set`；TTL 过期扫描又在 [ws.ts:51](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L51)。只在 `cache.set` 前分流，共享缓存攒满后每次拉取都会直接返回 `rate-limited`，且每次仍做一次 O(cache) 扫描。
- 因此也**不需要**把 `'session.log'` 加入 [ws.ts:55-57](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L55-L57) 的「重复 requestId 重投影」列表——绕过整段缓存后该分支是死代码。
- 日志只增不减：缓存键是 `actor.id:requestId` 且跨连接共享，客户端每次拉取都换新 UUID（[network.ts:132-142](file:///D:/Program/The-TickTale/apps/web/src/shared/network.ts#L132-L142)），缓存条目不会被复用，只会在 10 分钟内按「变化次数 × 日志长度」堆积——这才是必须绕过的原因。
- 拉取是只读且幂等，重放同一 requestId 重新执行即可，不需要缓存去重；入站 16KB 限制对 `session.log` 请求无影响。
- 限流仍在绕过之前：拉取同样计入 [ws.ts:153-154](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L153-L154) 的 180 条/60 秒，且 `resolveSession`（[ws.ts:164](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L164)）照常执行——绕过的是缓存，不是鉴权或限流。

### 5. web：客户端 offset 拉取、seq 归并与去重

[remoteAdapter.ts](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts)：

在 `createRemoteAdapter` 函数体内、与 `latest` 并排新增实例状态（不放模块级，避免多个适配器实例共享日志缓存）：

```ts
let logEntries: LogDto[] = [];  // 始终按 seq 升序
const logSeen = new Set<number>();
let logOffset = 0;              // 已消费的送达位置数（不是 seq）
let logDirty = false;           // 上一次拉取失败：即使 head 没动也要重拉
let logError: string | undefined;
let logGameId: string | null = null;
let logViewerKey = '';
let logLifecycle: string | null = null;
let logGeneration = 0;
let logPull: Promise<void> | null = null;
let logPullAgain = false;
```

- `viewerKeyFor(next)` 必须与服务端流选择一致：`next.room.storytellerId === room.profile.id` → `storyteller`；否则按 `next.room.members` 中本人的 `seat` → `player:<seat>`；未入座 → `spectator:<next.room.spectatorVisibility>`。旁观者的键必须带可见性——同为旁观者，`storyteller` 与 `public` 的流不同。
- [receiveSnapshot](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L389-L405) **在 `latest = next` 之前**判定重置，分三类：
  - **换局/换身份**（`game` 消失、`game.id` 变化、`viewerKey` 变化）：清空 `logEntries`、`logSeen`、`logOffset = 0`、`logDirty = false`、`logError = undefined`、`logGeneration++`、`logPullAgain = false`，记录新的 id/key/lifecycle。旧条目属于另一份可见性流，必须丢弃。
  - **封卷**（`lifecycle` 首次变为 `ended`）：**保留 `logEntries`/`logSeen`**，只把 `logOffset = 0`、`logDirty = false`、`logError = undefined`、`logGeneration++`、`logPullAgain = false`，并把 `logLifecycle` 记为 `'ended'`；本轮拉取由末尾的 `syncLog()` 从 offset 0 触发。封卷只扩大可见性、不删除条目，客户端按 seq 去重合并即可补齐历史；若清空，复盘首屏会在拉取返回前出现一拍空白时间线。
  - **head 回退**（`game.logHead < logOffset`，正常不应出现，防会话/索引重建）：`logOffset = 0`，保留 `logEntries`/`logSeen`（同局 seq 稳定），`logGeneration++` 后重拉。
  - 其余情况只更新 lifecycle。
- `syncLog(): Promise<void>` 必须是**异步且永不抛出**：它可能在 [Connection.onopen 的 `.then` 链](file:///D:/Program/The-TickTale/apps/web/src/shared/network.ts#L62-L75) 里被 `receiveSnapshot` 同步调用；一旦同步抛错，会被当成「恢复房间失败」而关掉 socket。
  - 前置：`disposed || !latest?.game || connectionState !== 'connected'` → 返回。
  - `!logDirty && game.logHead <= logOffset` → 返回（不产生空拉取）。
  - 已有 `logPull` → `logPullAgain = true` 并返回（合并，保证同一时刻只有一个在途）。
  - **直接用 `connection.request`，不要走 `send()`**：`send()` 会 `inFlight++`、清空 `error`、`publish()`，日志拉取不需要这些副作用。
  - 分页循环：`let offset = logOffset`；每页 `connection.request({ type: 'session.log', payload: { roomId: room.id, afterOffset: offset } })`；响应已被 [network.ts:81](file:///D:/Program/The-TickTale/apps/web/src/shared/network.ts#L81) 的 `serverMessageSchema` 校验过，直接断言为 `LogViewDto`，不要 `safeParse` 第二遍。
  - **合并与去重**：先把本页按 `seq` 排序，再与 `logEntries` 线性归并；`logSeen` 里已有的 seq 丢弃（临时 learn 会在提交后再次出现，条目不可变，按 seq 去重即可）。页内 seq 可能倒序（`[6,5]`），绝对不能假设页内有序。
  - **逐页推进**：每页成功后 `offset += page.entries.length`，可立即写回 `logOffset`。位置是 append-only 的，推进到 `head` 不会越过稍后提交进流的条目——这正是去掉 `logCursor` 与「整轮完成才推进」的原因。
  - 每页返回后、写入任何状态前检查 `generation !== logGeneration || disposed`：换局/封卷后旧响应必须整轮丢弃，不合并、不推进 offset。
  - `hasMore === false` 时结束本轮并清 `logDirty`/`logError`。不设 `MAX_LOG_PAGES`：每页有 500 条上限，`hasMore=true` 且空页被 schema 拒绝，循环必然终止；长历史只是多几个 RTT（封卷重拉时最明显）。
  - 失败路径：`catch` 里再次检查 generation，然后 `logDirty = true`，`logOffset` 保留在最后一页成功的位置，仅在 `connectionState === 'connected'` 时设置 `logError = '日志同步失败，请刷新重试'`（断开时提示会误导，重连后的 `connected` 触发点会重拉）。
  - `finally` 里 `logPull = null`、`publish()`；若 `logPullAgain` 则清位并再跑一轮 `syncLog()`。不做定时重试。
- [project()](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L163-L230) 改用 `logEntries` 替代 `game.log`（`logs`、`information`）；[actionFor 的 drunkDisguise](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L85) 与 [secretSeats 的 perceivedRole](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L184) 同样改读 `logEntries`。
- 错误展示：[project() 的 network.error](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L227) 改为 `error ?? (connectionState === 'connected' ? logError : undefined) ?? game?.error`。[send()](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L251-L264) 在请求开始时会清 `error`，因此 `logError` 必须是独立变量。
- 触发点：`receiveSnapshot()` 末尾 `publish()` 之后；以及在 [connect 的状态回调](file:///D:/Program/The-TickTale/apps/web/src/features/game/remoteAdapter.ts#L406-L409) 收到 `connected` 时。首次 `session.get` 的 `receiveSnapshot` 发生在 `onStatus('connected')` 之前，此时 `syncLog` 因 `connectionState !== 'connected'` 直接返回，连接回调是首拉的必要触发点。
- 不引入任何定时器/轮询；拉取只由快照 head、连接恢复或 `refresh` 请求驱动。一个 RTT 内日志/信息/伪装可能暂缺，拉取完成后 `publish()` 刷新。
- [network.ts](file:///D:/Program/The-TickTale/apps/web/src/shared/network.ts) 不改：`sequence` 去旧包、重连退避、ack 与日志增量正交；adapter 瞬时重连时保留 offset，因此只拉缺口。

### 6. 文档与清理

v3→v4 与「完整快照」的表述散落在多处，不能只改 Logging / Architecture：

- [Logging.md:215](file:///D:/Program/The-TickTale/docs/Logging.md#L215)：改写为「投影器的 `withLog:false` 只用于快照；`session.log` 按 `afterOffset` + 固定页大小拉取」；同时删掉「WS 扇出（`bridge/projection-broadcaster.ts`）仍待接线」——该文件在仓库里不存在，扇出早已由 `apps/server/src/application.ts` 的订阅与 `ws.ts refresh()` 完成。
- [Logging.md:217](file:///D:/Program/The-TickTale/docs/Logging.md#L217)：「封卷或权限变化后宿主应请求完整快照」改为拉取模型——封卷保留已缓存条目、offset 归零后从 0 重拉。
- [Logging.md:213](file:///D:/Program/The-TickTale/docs/Logging.md#L213)、[:332](file:///D:/Program/The-TickTale/docs/Logging.md#L332)：两处指向的 `communication/reliability/resume.ts` **在仓库里不存在**（`packages/communication/src` 只有 errors/index/ports/ws），改为 `session.log` + offset；[log-view.ts:17](file:///D:/Program/The-TickTale/packages/core/src/log/log-view.ts#L17) 的同名注释一并修正。
- [Architecture.md:3](file:///D:/Program/The-TickTale/docs/Architecture.md#L3)：「RoomManager / GameSession 与协议 v3」→ v4。
- [Architecture.md:1005-1011](file:///D:/Program/The-TickTale/docs/Architecture.md#L1005-L1011)：更新「封卷后应不带 afterSeq 拉完整快照」为拉取模型（offset 归零后从 0 重拉），并把 protocol v3 改为 v4。
- [Architecture.md:1123](file:///D:/Program/The-TickTale/docs/Architecture.md#L1123)：「浏览器重连取完整快照」改为重连取快照 head、日志按 offset 补齐（房间/准备仍是完整快照）。
- [Runtime.md:97](file:///D:/Program/The-TickTale/docs/Runtime.md#L97)：「通过 `session.get` 恢复本人可见的完整快照」改为快照只含 `logHead`、日志另行拉取（房间/准备仍是完整快照）。
- [Runtime.md:99](file:///D:/Program/The-TickTale/docs/Runtime.md#L99)：「协议信封为 **v3**」→ v4。
- [CommunicationAndStorytellerDevelopment.md:3](file:///D:/Program/The-TickTale/docs/CommunicationAndStorytellerDevelopment.md#L3)、[:66](file:///D:/Program/The-TickTale/docs/CommunicationAndStorytellerDevelopment.md#L66)、[:70](file:///D:/Program/The-TickTale/docs/CommunicationAndStorytellerDevelopment.md#L70)：v3 与「`session.get` 返回完整快照 / 重连后取完整快照」的表述。
- [ui/frontend.md:31](file:///D:/Program/The-TickTale/docs/ui/frontend.md#L31)：「`@ticktale/protocol` v3」→ v4。
- [apps/web/README.md:35](file:///D:/Program/The-TickTale/apps/web/README.md#L35)、[:50](file:///D:/Program/The-TickTale/apps/web/README.md#L50)：「协议 v3」「断线后重新获取完整快照」也要同步。
- [IMPLEMENTATION.md:3](file:///D:/Program/The-TickTale/apps/web/src/features/game/IMPLEMENTATION.md#L3)、[:7](file:///D:/Program/The-TickTale/apps/web/src/features/game/IMPLEMENTATION.md#L7)：同上。
- [ProjectStructure.md:505](file:///D:/Program/The-TickTale/docs/ProjectStructure.md#L505) 的 `resume.ts` 是规划稿，现状说明应改为 `session.log` 增量拉取。
- **不要全局替换 `.v3`**：`apps/web/src/shared/types.ts:8`（`ticktale.active-room.v3`）与 `apps/web/src/shared/session.ts:3`（`ticktale.profile.v3`）是浏览器存储键，`docs/SetupRequirements.md:267` 的 v3→v4 是另一套迁移；协议版本号只改上述文档/常量与 `PROTOCOL_VERSION`。
- **保留本文件**：`docs/GameLogIncPlan.md` 目前未被 git 跟踪（`git status` 显示 `??`），但它是本次唯一的设计记录。实现落地后在这里补一条「已实施」小节约结果即可；若确需清理，移入 `docs/TaskLog/`，不要直接删除。

## 测试计划

1. **protocol**（[unified.test.ts:26](file:///D:/Program/The-TickTale/packages/protocol/test/unified.test.ts#L26)、:57）：
   - 游戏夹具把 `log: []` 换成 `logHead: 0`。
   - 新增：`session.log` 请求可解析；`logViewSchema` 接受正常响应与**倒序页**（`entries: [seq 6, seq 5]`、`head: 2`）。
   - 拒绝用例：页内重复 seq、未知字段、条目数超过 `DEFAULT_LOG_PAGE_SIZE`、`hasMore:true` 但 `entries` 为空。
   - 明确**不**拒绝：`entry.seq > head`（head 是 count）、页内 seq 递减。
2. **room / server 投影**（扩展 [view-mapper.test.ts](file:///D:/Program/The-TickTale/apps/server/test/view-mapper.test.ts#L37-L49)）：
   - **迁移既有断言**：[view-mapper.test.ts:49](file:///D:/Program/The-TickTale/apps/server/test/view-mapper.test.ts#L49) 的 `projected.log` 改成 `manager.getGameLog(...)` 的条目断言。
   - `manager.getGameLog(id, actor)` 返回完整可见条目（未传 `limit`），`head === 条目数`，`hasMore === false`。
   - **offset 分页**：`limit: 2` 时第一批 2 条且 `hasMore: true`；以 `afterOffset + entries.length` 继续直到 `hasMore: false`，总条目与一次性拉取一致；`afterOffset >= head` 时 `entries: []`、`head` 仍为当前值、`hasMore: false`。
   - **busy 空洞回归**（关键）：busy 期间先追加公开 seq 5、再送达 learn seq 6。断言玩家 1 的 `snapshot.logHead === 5`（基线 4 + 临时 learn 1），`getGameLog(afterOffset: 4)` 只返回 `[6]`；提交后再拉 `afterOffset: 5` 返回 `[5]`，`head === 6`。玩家 2 在此期间 `logHead === 4`、无新增。说书人的 full 流同样是先 `[6]`、提交后补 `[5]`。这个用例验证「页可以是 `[6,5]` 且不会漏 5」。
   - **封卷**：`lifecycle: 'ended'` 后所有查看者的 `head` 都等于 full 流长度；玩家 `afterOffset: 0` 能取到此前只有说书人可见的条目；保留的旧条目按 seq 去重后不重复。
   - **公开生死增量（不扫日志）**：夜晚死亡只写 storyteller 条目，`enterDay` 之前玩家的 `players[].alive` 仍为 true，黎明后变 false；白天处决在 execution 检查点立即生效；`revivalAnnounced` 能把座位改回 alive；封卷后 `players[].alive` 与真相一致（`announcePublicLifecycle` 已对齐）。
   - **表优先**：给 `projectGameView` 传一个与日志公告冲突的 `publicAlive`，断言以表为准（证明快照路径不再重放日志）；不传时保持现有重放结果。
   - **鉴权与隔离**：非成员调用 `getGameLog` 返回 `not-member`；已关闭房间返回 `room-not-found`；玩家视角不含他人座位的私密条目；`spectatorVisibility: 'public'` 与 `'storyteller'` 的条目集合不同。
   - 现成锚点：集成测试 [:340](file:///D:/Program/The-TickTale/apps/server/test/server.integration.test.ts#L340) 的「邪恶互认在投毒者行动前送达」就是 busy 期间的临时 learn，在其后补 offset 拉取断言即可。
3. **WS 端到端**（[server.integration.test.ts](file:///D:/Program/The-TickTale/apps/server/test/server.integration.test.ts)）：
   - [BrowserPeer](file:///D:/Program/The-TickTale/apps/server/test/server.integration.test.ts#L13-L52) 增加 `logs: LogDto[]`、`logOffset`、`seen: Set<number>`；收到 `session.updated` 或 `session.get` 结果后，若 `game.logHead > logOffset` 则循环发送 `session.log`（直到 `hasMore=false`），**按 seq 排序合并去重后**再 `events.emit('change')`，让 `snapshot(predicate)` 能看到累积日志（predicate 改读 `peer.logs`）。这个「先拉完再发 change」的屏障是必要的。
   - [BrowserPeer](file:///D:/Program/The-TickTale/apps/server/test/server.integration.test.ts#L26) 用 `'game' in message.result` 识别快照；`logView` 响应没有 `game` 字段，这条判定无需改，但自动拉取里避免覆盖 `this.latest`。
   - 重置规则与客户端一致（换局清空；封卷保留旧条目、offset 归零后从 0 拉）。
   - 更新 :340-341、:363-365、:546 的日志断言为 `peer.logs`；:580、:589 的 `log: []` 改断言 `logHead: 0`。
   - 新增：直接发一条 `session.log`，断言响应无 `game`/`log` 字段、`head` 为可见送达条数、`hasMore` 与 `afterOffset + entries.length` 自洽；非成员发起时收到 `not-member` 而不是空日志。
4. **WS 效率**（[websocket-efficiency.test.ts](file:///D:/Program/The-TickTale/apps/server/test/websocket-efficiency.test.ts)）：
   - 现有「一次变更一帧」「恢复一次快照」的计数断言保持不变；补充断言快照 payload 不含 `log`、含 `logHead`。
   - 现有夹具只建房/加入、**不真正开局**，无法覆盖「日志增长后快照仍小」。补一个真实开局的用例：连续若干次行动后，`session.updated` 的 JSON 字节数不随日志条目线性增长，且每次变化后客户端只多发一次 `session.log`（小日志 `hasMore=false`）。
5. **客户端**（[remote-adapter.test.ts](file:///D:/Program/The-TickTale/apps/web/test/remote-adapter.test.ts)）：
   - [live()](file:///D:/Program/The-TickTale/apps/web/test/remote-adapter.test.ts#L18-L24) 去掉 `log: []`，补 `logHead: 0`。
   - [beforeEach](file:///D:/Program/The-TickTale/apps/web/test/remote-adapter.test.ts#L25) 的 `transport.request` 改为按类型返回：`session.log` → `{ entries, head, hasMore: false }`，其余 → `{ accepted: true }`。
   - :62、:103、:326 的日志用例改为「快照只带 head → 模拟 `session.log` 响应 → `await vi.waitFor(...)` 后断言」；覆盖倒序页合并后按 seq 升序、重复 seq 去重。
   - 新增：**busy 两页场景**——先返回 `{ entries: [learn 6], head: 5 }`，提交后再返回 `{ entries: [public 5], head: 6 }`，断言缓存按 seq 为 `[...4,5,6]`、offset 逐页推进。
   - 新增：在途拉取合并（连续两帧只多一次拉取）；`game.id` 变化清空并从头拉取；`spectatorVisibility` 变化触发换身份重置；`lifecycle: 'ended'` 保留旧条目、offset 归零后从头拉取，断言响应到达前旧日志仍可渲染、到达后按 seq 去重无重复。
   - 新增分页：两页响应（第一页 `hasMore:true`）时 offset 在第一页后即可推进；第二页失败时 offset 停在第一页末、`logDirty` 置位，下一次快照从该 offset 重拉且不跳条。
   - 新增失败重试：拉取失败 → `network.error` 出现提示；随后成功拉取 → 错误清除、日志补齐（覆盖终局后无后续快照的场景）。断线期间失败不显示日志错误；`send()` 的其他请求不会清掉 `logError`。
   - 新增 head 回退：`logHead < logOffset` 时 offset 归零并重拉，不崩溃、不重复渲染。
6. **组件**（[projected-role-information.test.tsx:25-49](file:///D:/Program/The-TickTale/apps/web/test/projected-role-information.test.tsx#L25-L49)）：
   - `projected()` 不再把 learn 放进 `game.log`，改为 `logHead: 1`；`open()` 用异步 `act`/`vi.waitFor` 等拉取完成后再断言信息弹窗。
   - [投影信息测试的 mock](file:///D:/Program/The-TickTale/apps/web/test/projected-role-information.test.tsx#L9-L13)：`request = vi.fn()` 现在返回 `undefined`，新增拉取后对 `undefined` 调 `.then` 会致命，必须改成按请求类型返回 `Promise.resolve({ entries, head, hasMore: false })`；测试通过闭包变量把构造 `projected()` 时的 learn 条目交给 mock。构造器目前只声明 3 个参数（该测试不依赖 `error`/`removed` 回调，多传会被 JS 忽略）；若要断言 `logError`，再补第 4 个 `error` 回调。

## 验证

- `pnpm typecheck`
- `pnpm test:server`、`pnpm test:web`（必要时 `pnpm test` 全量）
- 手工（`pnpm dev` 后 DevTools → WS）：
  - 开局后多次夜晚行动/投票：`session.updated` 帧体积不随日志增长，payload 无 `log`，只有 `logHead`；每次变化后客户端发一次 `session.log`。
  - 玩家断线重连：本地 offset 保留，只补发缺口；整页刷新：从 0 拉全量。
  - 说书人 `forceEnd`：`lifecycle` 变 `ended` 触发 offset 归零后的整本重拉，期间旧条目仍可见，封卷后的全部历史分批取回（玩家能看到此前私密条目）。
  - busy 夜晚：临时 learn 与随后提交的公开条目可能以 `[6,5]` 的页到达，UI 按 seq 排序后不重复、不漏条。
  - **大日志**：把日志灌到 1,200+ 条，确认首屏/封卷重拉分成 3 页、每页条目数 `≤ DEFAULT_LOG_PAGE_SIZE`，单帧不超过 1MB，也没有 20 秒超时。
  - **离线恢复**：断开 WS 期间发生多次变更，重连后只补缺口；断线时拉取失败不应显示「日志同步失败」，重连后自动补齐。
  - 非成员用开发者工具直接发 `session.log`：收到 `not-member`，不返回任何条目。

## 成本与限流

这次把「快照下发字节」和「读取日志的 CPU」都从日志长度上解耦了，代价是索引内存与客户端排序。

- **快照与日志长度解耦**：`logHead` 直接读数组长度；`withLog:false` 省掉了每个查看者的 `visibleLogEntries(...).map(copyLogEntry)` 整份克隆与序列化；`snapshot()` 不再调用 `projectedState()`，公开生死查 `publicAlive`。每个查看者剩余的成本只有 O(座位数)（players/self/decisions/投票）与 O(1) 的 head，不随条目数增长。`project()`（完整视图）仍走 `projectedState()`，但不在推送热路径上。
- **拉取是 O(页大小)**：`stream.slice` + 每条 `copyLogEntry`，不再为几十条而投影整份日志。`mapLogView` 不再调用 `logViewSchema.parse`，zod 只在 [ws.ts:41](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L41) 校验一次。
- **索引维护是 O(新增条目 × 座位数)**：每次 checkpoint 把新提交条目按可见性追加到 full/public/各座位流；临时 learn 在送达时 O(1) 追加。12 座、单次行动新增个位数条目，成本可忽略。
- **基线克隆不再随日志体积增长**：`cloneBaseline()` 对日志只做 `entries.slice()` 指针拷贝，深拷贝只剩 players/decisions 等结构化较小的部分；这一段的成本从 O(条目 × data) 降到 O(条目)。注意同一路径的失败判定仍会用 `JSON.stringify(engine.state)` 序列化整本日志（[game-session.ts:188](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L188)、[:201](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L201)），这是另一处写路径成本，本次不改。
- **公开生死索引是 O(新增公告)**：`commitBaseline()` 只扫本次新增条目里 `public` 的 `deathAnnounced` / `revivalAnnounced`，投影侧每个查看者一次 Map 查表。原来的「每连接每帧重放整本日志」是 O(日志长度 × 连接数)，现在是 O(新增 + 座位数)。
- **内存换 CPU**：流里只存 `seq` 数字。最坏情况约为 `(座位数 + 2) × 公开条目数` 个指针/数字（10k 条 × 12 座 ≈ 12 万，约 1–2MB 量级），换来 head O(1) 与读路径无归并。相对 1.6G 宿主可接受，但要在容量评估里记一笔。
- **排序搬到客户端**：送达顺序可能倒序，客户端每页做一次「页内排序 + 线性归并」。页 ≤ 500，成本远低于服务端每帧为所有查看者全量投影。
- **入站消息翻倍**：[ws.ts:153-154](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L153-L154) 的 180 条/60 秒上限**把 ack 也算在内**；每次变化现在是 ack + `session.log` 两条入站。单飞合并能压住突发；分页只在大日志/封卷时每 500 条多一次请求；投票密集场景仍需实测确认不触顶。
- **每次拉取是两次存储读取**：`session.log` 先走 [ws.ts:164](file:///D:/Program/The-TickTale/packages/communication/src/ws.ts#L164) 的 `app.resolveSession`，再在 `loadSession` 里 `repository.find`（[room-manager.ts:322](file:///D:/Program/The-TickTale/packages/room/src/room-manager.ts#L322)）。拉取频率 = 快照频率；封卷整本重拉的查询数是 `ceil(条目数/500) × 2`。
- **分页上限是条目数，不是字节数**：500 条只保证一般对局的单帧远小于 1MB；若单条 `data` 极大（如长 fake info），理论上仍可能撞 1MB。真遇到时再按字节切页或下调页大小，本次不预先复杂化。

## 风险与取舍

- **页内无序（新语义）**：`entries` 可能 `[6,5]`。服务端若复用旧模板、客户端若假设递增，都会出错；测试必须显式覆盖倒序页，`logViewSchema` 只校验唯一性。
- **offset 稳定依赖 append-only**：任何未来的日志裁剪、索引重建、会话恢复若让流变短，旧 offset 就会指向错误位置。当前会话纯内存、随房间销毁，不存在跨重启偏移；客户端仍保留 `logHead < logOffset` 的防御性归零。
- **head 是 count 不是 seq**：命名容易误读。凡是判断「是否还有新日志」都用 `head > offset`，不要与条目 `seq` 比较。
- **公开生死是宿主派生值**：core 在缺省 `publicAlive` 时回退到日志重放，所以漏传不会崩，但非说书人可能看到错误生死，且失去了「表与日志互相校验」这层兜底。room 必须始终传入，并保证只在 `commitBaseline()` 更新；挂到 `appendLogEntry` 或送达路径会让未公告的夜晚死亡提前泄露。快照若将来新增依赖日志的字段，也必须按同样方式在提交边界派生，不能回退到每帧扫描。
- **基线日志是共享条目**：`cloneBaseline()` 让 `baseline.log.entries` 与 `engine.state.log.entries` 共享条目对象，正确性依赖「条目连同 `data` 都不可变」。将来若需要改写已追加条目（补字段、洗数据、就地排序），必须先复制该条目再写，否则会同时改掉历史基线与已经送达的页。`readonly` 只约束编译期，`data` 内部仍是普通对象，写入侧纪律要跟着这条不变量走。
- **索引与基线一致性**：索引只在 `commitBaseline()` 中推进，失败路径（[:202-205](file:///D:/Program/The-TickTale/packages/room/src/game-session.ts#L202-L205) 置 `lifecycle='failed'`）不会产生新的基线，因此也不会推进索引。若 checkpoint 后追加索引过程中出现异常，会话状态已不可信，按内部错误处理即可。`publicAlive` 与各流共用这个提交点：失败的 busy 操作不会改动任何索引。
- **拉取失败**：`logDirty` 参与触发条件，head 不动也会重拉；`logOffset` 停在最后一页成功处，重试不会漏条。终局房间没有后续快照，失败时必须挂 `network.error` 提示。
- **首次加载多一次 RTT**：快照不再带日志，需一次（大日志时多次）`session.log`。
- **缓存内存**：`session.log` 不进 WS 请求缓存，避免拉取响应堆积。
- **旧客户端**：`strictObject` 拒绝新快照，`PROTOCOL_VERSION` 升到 4 后明确失配，部署后硬刷新。
- **重连瞬时缺口**：日志与快照不在同一帧到达，UI 可能短暂缺少新条目/信息，一个 RTT 后补齐；不引入 loading 状态。
- 日志本身无上限/裁剪，本次不改变该语义。
