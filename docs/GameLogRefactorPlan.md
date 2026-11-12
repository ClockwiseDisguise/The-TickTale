# 对局日志增量同步：简明版

> 本文是 [GameLogIncPlan.md](./GameLogIncPlan.md) 的通俗摘要，只讲「为什么改、改成什么、怎么改、要注意什么」。实现细节、字段清单、测试用例以原文为准。

## 一、现在的问题

每次房间有任何变化，服务端都会把**当前查看者能看到的整本日志**塞进 `session.updated` 推给客户端。日志只增不减，所以：

- 推送的数据量随对局时间线性增长；
- 每个连接、每一帧都要重新序列化整本日志；
- 非说书人的 `players[].alive` 还要靠「重放整本日志」算出来，每帧每个连接都扫一遍；
- 每次行动克隆游戏状态时，连日志条目一起深拷贝，成本是「条目数 × 单条数据大小」。

一句话：**日志越长，越慢越卡**，而日志本来就会一直变长。

## 二、新做法：快照只报长度，日志单独按页拉

打个比方：以前每次通知都附上整本账本；现在通知里只写「账本已经写到第 37 页」，需要内容的人再按页码来取。

- **快照（`session.updated` / `session.get`）不再带日志**，只带一个必填字段 `logHead`：该查看者**已送达的可见日志条数**（是「条数」，不是日志序号 seq）。
- **新增请求 `session.log { roomId, afterOffset }`**：从第 `afterOffset` 条开始，返回接下来的一页。
  - 页大小由服务端固定为 **500 条**，客户端不能传，避免分页参数变成滥用入口。
  - 响应 `logView` 包含 `entries`、`head`（当前总送达条数）、`hasMore`（后面还有没有）。
  - 客户端下一页用 `afterOffset + entries.length` 继续，直到 `hasMore === false`。
- **协议版本 v3 → v4**：旧客户端会被版本号拦下，部署后要求硬刷新。

### 三个核心概念

| 概念 | 含义 |
| --- | --- |
| `logHead` | 该查看者已经「送达」多少条可见日志。玩家自己的临时 learn 一送出就会让它 +1。 |
| `afterOffset` | 在「送达顺序」数组里的**位置下标**（从 0 开始），不是 seq。数组只追加，所以位置永远稳定。 |
| `seq` | 日志条目的全局唯一编号，是条目的身份。客户端最终按它排序、去重。 |

### 为什么按「送达顺序」而不是 seq 顺序

一次行动里可能先写下一本公开日志（seq 5，还没提交、别人看不到），随后又送达一条私密 learn（seq 6，立刻可见）。

- 如果数组按 seq 排，seq 5 提交时就得插到 seq 6 前面，位置变了，客户端的 offset 全部失效。
- 现在直接按「实际送达的先后」往后追加，得到 `[... , 6, 5]`。位置稳定了，代价是**一页里的 seq 可能倒序**。客户端反正要按 seq 归并去重，这点排序成本放在读侧即可。

因此新语义里：**页内 seq 只要求唯一，不要求递增，也不要求小于 head**。

## 三、服务端怎么记「谁该看到什么」

服务端在 `GameSession` 内存里维护几条「送达顺序」数组，数组里只存 seq 数字：

- `fullStream`：说书人（以及 `storyteller` 旁观者）能看到的全部内容，包含所有临时 learn。**封卷后所有人共用这条流**。
- `publicStream`：只有已提交的公开日志。
- `seatStreams`：每个座位一条 —— 公开日志 + 自己座位的私密日志 + 自己收到的临时 learn。

`logHead` 就是对应数组的长度，O(1)。拉取就是对这个数组做切片。

### 两条铁的纪律

1. **只有 checkpoint 提交时才更新这些数组**（`commitBaseline()`）。临时 learn 是唯一的例外：它在「送达时」立刻进流，因为它本来就该马上被看到。
2. **绝不能挂在 `appendLogEntry` 上**。未提交的公开日志在投影里是被扣住的，提前进流等于把当前行动的结果泄露出去。

### 顺带修掉的两个热点

- **公开生死改为查表**：room 在 `commitBaseline()` 时增量维护 `publicAlive: Map<座位, 生死>`，只处理本次新增的公开 `deathAnnounced` / `revivalAnnounced`；快照投影直接查这张表，不再重放日志。core 缺省时仍回退到原来的重放逻辑，既有测试不受影响。
  - 必须尽早死亡只写说书人日志、黎明才公开。所以更新点只能在提交边界，也不能挂在临时 learn 路径上，否则会提前泄露夜死。
- **基线克隆改为共享条目**：日志条目「只增不改」，`cloneBaseline()` 只复制数组、共享条目对象，把每次行动的成本从「条目数 × 数据大小」降到「条目数」个指针拷贝。
  - 前提是日志是已经发生过的行动记录，不会被更改。

### 快照与拉取路径

- `snapshot()` 直接对 `baseline` 投影：`withLog: false`（不生成日志）+ `publicAlive`（查表），不再合并临时 learn、不再复制整本日志。每个查看者的剩余成本只与座位数有关。
- `logView()` 只克隆当前这一页，不会为了几十条去投影整份日志。
- 拉取入口 `getGameLog()` 必须走 `loadSession`（鉴权 + 成员校验），不能只 `find()`，否则非成员或已关闭房间也能拿到日志。

## 四、通信层：拉取请求绕过请求缓存

WS 的请求缓存键是「谁 + requestId」，跨连接共享。日志每条都是新请求、响应又大，缓存只会在 10 分钟里不断堆积。

所以 `session.log` 在 `perform()` **开头直接执行并返回**：不生成指纹、不查缓存、不写缓存、不触发 10000 条上限检查。

但注意：

- 必须返回**完整响应信封**（含 `version/kind/requestId/ok`），否则校验失败会以 1011 关连接。把成功/失败包装抽成一个公共 `execute()`，缓存路径和绕过路径都用它。
- 绕过的是缓存，**不是鉴权和限流**。180 条/60 秒的限制照常计入。

## 五、客户端：单飞拉取 + 按 seq 归并

在 `remoteAdapter` 内维护日志缓存：`logEntries`（始终按 seq 升序）、`logSeen`（已见过的 seq）、`logOffset`（已消费的送达位置）。

- **触发时机**：收到快照后 `head > offset` 就拉；连接恢复时也拉。**不引入任何定时器/轮询**。
- **单飞**：同一时刻只允许一个拉取在途，后来的请求只置一个「再跑一轮」标记，合并掉。
- **合并**：每页先按 seq 排序（页内可能倒序），再与已有缓存线性归并，`logSeen` 里已有的丢弃。
- **逐页推进**：每页成功就推进 offset，不必等整轮结束——位置是 append-only 的，不会跳过稍后提交的条目。
- **重置规则**：
  - 换局 / 换身份（如旁观可见性变化）：清空缓存，从头拉。
  - 封卷（`lifecycle` 变为 `ended`）：**保留**旧条目，offset 归零后从 0 重拉，靠 seq 去重补齐此前看不到的私密内容；这样复盘首屏不会出现空白。
  - `head < offset`（正常不该发生，防会话重建）：offset 归零重拉，保留缓存。
- **失败处理**：不清 offset（停在最后一页成功处），置 `logDirty`，下次即使 head 没变也重拉；只在连接在线时提示「日志同步失败」，断线时不提示，避免误导。
- **异步且永不抛出**：它可能被连接回调同步调用，一旦抛错会被当成恢复失败而关闭 socket。

## 六、实施步骤（按依赖顺序）

1. **core**
   - 投影选项增加 `withLog`（可跳过日志）和 `publicAlive`（公开生死查表）；缺省行为不变。
   - 导出 `resolveLogViewer` 和 `copyLogEntry`，让 room 复用同一套查看者映射和单条复制。
2. **room**
   - `GameSession` 内建立 `fullStream / publicStream / seatStreams` 和 `provisionalSeqs`，只在 `commitBaseline()` 与临时 learn 送达时增量维护。
   - 快照增加 `logHead`，直接对 `baseline` 投影（`withLog:false` + `publicAlive`）。
   - 新增 `logHead(viewer)` 与 `logView(viewer, { afterOffset, limit })`：切片、逐条复制、返回 `head/hasMore`。
   - `commitBaseline()` 同时维护 `publicAlive`；`cloneBaseline()` 改为共享日志条目。
   - `RoomManager.getGameLog()` 走 `loadSession` 鉴权，并抽出共用的 `room/member → viewer` 映射。
3. **server**
   - `mapGameSnapshot` 去掉两处 `log`，改输出 `logHead`；新增 `mapLogEntry`、`mapLogView`。
   - 路由加 `session.log`，`limit` 固定传 `DEFAULT_LOG_PAGE_SIZE`。
   - `mapLogView` 不再自己 `parse` 一遍 schema —— 校验只在 `ws.send` 发生一次。
4. **communication**
   - `perform()` 开头对 `session.log` 直接执行并返回完整信封；抽公共 `execute()`；不动限流和鉴权。
5. **web**
   - `remoteAdapter` 实现 offset 拉取、单飞、按 seq 归并去重、三类重置规则、失败重试（无轮询）。
   - `project()` 及依赖日志的字段改用 `logEntries`；`network.error` 合并展示 `logError`。
6. **文档与测试**
   - 更新 Logging / Architecture / Runtime / CommunicationAndStorytellerDevelopment / 前端文档中所有「v3」「重连取完整快照」的表述。
   - 注意**不要全局替换 `.v3`**：浏览器存储键（`ticktale.*.v3`）和 SetupRequirements 的 v3→v4 是另一回事。
   - 测试覆盖：协议倒序页与非法页、offset 分页、busy 空洞（先 `[6]` 后补 `[5]`）、封卷重拉、公开生死增量、非成员的 `not-member`、客户端单飞/去重/失败重试/head 回退。

## 七、必须记住的约束（踩了会出事）

1. **索引只在提交边界更新**（临时 learn 送达是唯一例外）；挂到 `appendLogEntry` 会泄露未公开结果。
2. **`publicAlive` 必须始终传入**；漏传不会崩，但非说书人可能看到错误生死。
3. **`logHead` 是条数，不是 seq**。判断「有没有新日志」永远用 `head > offset`。
4. **offset 稳定依赖 append-only**。未来若做日志裁剪或索引重建，必须同步处理偏移失效；客户端已有 `head < offset` 的防御归零。
5. **基线共享条目要求条目不可变**；要改历史条目必须先复制。
6. **页内可能倒序**，服务端和客户端都不能假设递增。

## 八、代价与取舍

- 首屏多一次 RTT（大日志分多页），重连后只补缺口。
- 每次变化多一条入站请求（ack + `session.log`），计入 180/60 秒限流，靠单飞压突发。
- 服务端多一份索引内存，最坏约「(座位数 + 2) × 公开条目数」个数字（1–2MB 量级）。
- 500 条限制的是**条数不是字节**；单条数据极大时理论上仍可能撞 1MB 上限，真遇到再按字节切页。
- 日志本身仍不裁剪、不上限，本次不改这个语义。

## 九、验收标准

- `pnpm typecheck`、`pnpm test:server`、`pnpm test:web` 全绿。
- 实测：`session.updated` 体积不随日志增长，payload 无 `log`、只有 `logHead`；每次变化后客户端只发一次 `session.log`。
- 断线重连只补缺口；整页刷新从 0 拉全量。
- 封卷后旧日志仍可见，能看到此前私密的条目，且无重复。
- 1200+ 条日志首屏/封卷重拉分成 3 页，单帧不超 1MB、不超时。
- 非成员直接发 `session.log` 收到 `not-member`。
