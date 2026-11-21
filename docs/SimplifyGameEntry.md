# 合并单人对局方案

## 结论

入口本身是把 `LobbyPages.tsx:19` 的"开始游戏"从 `game-modes` 改去 `identity`，连带收窄页面联合类型（`LobbyHome` 的 `onNavigate`、`AccountPage`/`HubPage`，见阶段 2）。真正的工作量在"共享房间里的 AI 座位"——单人对局已经证明了全部 AI 机制（[solo-game.ts](../apps/server/src/application/services/solo-game.ts) + [room-ai-players.ts](../apps/server/src/application/services/room-ai-players.ts)），但它是私有的独立运行时，座位是"join 进来的假账号"，而共享房间需要：AI 成员标记、原子补位命令、开局/终局生命周期、非战绩口径。

MVP（阶段 1）只做共享房间 AI 补位，**暂不改入口、不删单人对局**；等 AI 补位通过验收，阶段 2 再把入口切到 `identity` 并下线 solo，避免入口先断、替代方案未验证。

公聊打字信号（`chat.typing`）是 AI 座位的配套：没有 AI 座位时它没有消费者，所以并入阶段 1，约半天，不单独排期。

四个未拍板决策，计划按以下默认假设推进（均可推翻）：

| 决策 | 默认假设 |
| --- | --- |
| 哪种房间可补 AI | 两种都允许：AI 主持房由房主补，真人主持房由说书人补（复用 `requirePreparationController`） |
| 是否计入战绩 | 不计入**仅 1 名真人玩家**参与的对局（典型的真人补 AI 房）；2 名及以上真人的对局即使有 AI 座位也正常记录 |
| 谁的模型付费 | 开局时的房主（`startGame` 瞬间的 `hostId`）。开局前转让房主则跟着新房主；开局后转让不改变本局付费者 |
| 真人加入后是否自动顶替 AI | 不自动。v1 由房主/说书人手动"移除 AI"或"清除全部 AI"后再入座 |

---

## 阶段 1：共享房间 AI 座位（MVP）

### 1. 协议层（只增不改）

| 文件 | 改动 |
| --- | --- |
| [packages/protocol/src/dto/room.ts:11](../packages/protocol/src/dto/room.ts#L11) | `roomMemberSchema` 增加 `ai: z.literal(true).optional()` |
| [packages/protocol/src/dto/room.ts:43](../packages/protocol/src/dto/room.ts#L43) | `superRefine` 增加两条不变量：AI 成员必须 `seat !== null`；AI 成员的 `accountId !== hostId` |
| [packages/protocol/src/rest/rooms.ts:48](../packages/protocol/src/rest/rooms.ts#L48) | `preparationRequestSchemas` 增加 `room.fillAiSeats` / `room.clearAiSeats`，payload 均为 `roomRequestSchema`（无参数）；`chat.typing` 直接复用 `roomRequestSchema` |
| [packages/protocol/src/envelope.ts:25](../packages/protocol/src/envelope.ts#L25) | `clientRequestSchema` 注册以上三个类型 |

不需要动 `snapshotSchema`：房间成员随 `roomView` 一起下发，可选字段天然向后兼容。

### 2. 房间领域（权威状态 + 原子命令）

**状态**：[packages/room/src/room.ts:102](../packages/room/src/room.ts#L102)

```ts
export interface RoomMember extends RoomActor {
  seat: number | null;
  joinedAt: number;
  ai?: true;               // 新增
}
```

不需要给 `Room` 加字段：付费者就是开局瞬间的 `room.hostId`，由 `onGameStarted(room)` 直接读取；与 `aiOwnerId`（AI 说书人）无关，切换说书人也不影响。
[room.ts:191](../packages/room/src/room.ts#L191) 的 `roomView` 逐字段投影时带上 `...(member.ai ? { ai: true } : {})`；`cloneRoom` 已是成员浅拷贝，自动保留。

**管理器**：[packages/room/src/room-manager.ts:141](../packages/room/src/room-manager.ts#L141)

新增两个方法：

```ts
fillAiSeats(roomId, actorId): Promise<RoomView>;
clearAiSeats(roomId, actorId): Promise<RoomView>;
```

`fillAiSeats` 的写入在**一次 `change()` 内**完成（[room-manager.ts:381](../packages/room/src/room-manager.ts#L381)，单次 CAS、单次 notify）；异步检查放在 `change` 外，与 `chooseStoryteller`（[room-manager.ts:826-831](../packages/room/src/room-manager.ts#L826)）同构：

1. `change` 外预检：`loadLobby` → `requirePreparationController(room, actorId)`（AI 房即房主，真人房即说书人，见 [lobby.ts:25](../packages/room/src/lobby.ts#L25)）→ `room.status === 'lobby'` → `await deps.aiAvailable?.(room.hostId)`，否则抛 `ai-model-unavailable`（沿用 [room-manager.ts:831](../packages/room/src/room-manager.ts#L831) 的检查与文案）。校验的是付费房主而不是补位操作者，真人主持房里说书人补位不要求自己配置模型；预检与写入之间房主被转让的，以开局时的复核为准。
2. `change` 回调内复核 `requirePreparationController` 与 `status`，再从 1 到 `seatCount` 找空座，逐座直接 push 成员：`{ accountId: deps.aiMemberId(), displayName: 'AI 玩家 N号', seat, joinedAt, ai: true }`；**不调用 `room.join`**——假账号没有密钥、不该走 `joinThrottle`，而且一次写入才能保证原子性。生成的 `accountId` 若与房内现有成员重复，直接抛 `invalid-configuration` 并放弃整次补位（投影要求成员 id 唯一，先落库再在投影校验时报错会留下坏房间）。
3. 每座前检查 `members.length < memberLimit`（默认 32，座位最多 20，正常不会触发；自定义小上限时填到上限为止）。

`clearAiSeats`：移除所有 `ai` 成员，幂等 no-op，不涉及付费者记录（付费者只在开局时确定）。它只删除已有座位，不依赖 `aiMemberId`：无生成器的运行时也能清理载入的 AI 房间。

一旦存在 AI 成员，`roomViewSchema` 的两条新不变量就生效：下列守卫（尤其 leave / kick / removeSeat / setSeatCount）必须与 `fillAiSeats` 在同一次提交落地，否则普通房间操作就可能产出无法通过投影校验的房间（宿主表现为 500）。

**依赖端口**：[room-manager.ts:98](../packages/room/src/room-manager.ts#L98) 增加

```ts
readonly aiMemberId?: () => AccountId;        // 未提供时 fill 报 forbidden（隔离运行时收紧）；clear 只删除已有 AI，不受此限
readonly onGameStarted?: (room: Room) => void; // 开局后启动 AI 控制器
readonly onRoomEnded?: (roomId: RoomId) => void;  // 终局清理
readonly onRoomDisposed?: (roomId: RoomId) => void; // 关房/回滚/回收清理
```

`aiMemberId` 缺失时 `fillAiSeats` 抛 `forbidden`：单人对局/单人模拟的隔离运行时复用同一 `createRoomManager`（[create-application.ts:52](../apps/server/src/application/create-application.ts#L52)），不能让模拟接口凭空造出永不行动的 AI。`clearAiSeats` 不做这项检查——删除不需要生成账号，隔离运行时仍可清理从其他运行时载入的带 AI 房间。

**守卫补充**（都只是几行）：

| 位置 | 规则 |
| --- | --- |
| [transferHost:815](../packages/room/src/room-manager.ts#L815) / [transferStoryteller:853](../packages/room/src/room-manager.ts#L853) | 目标是 AI → `forbidden` |
| [assignSeat:805](../packages/room/src/room-manager.ts#L805) / [removeFromSeat:810](../packages/room/src/room-manager.ts#L810) | 目标是 AI → 拒绝（AI 座位只经 fill/clear/kick 变更） |
| [ban:874](../packages/room/src/room-manager.ts#L874) | 目标是 AI → 拒绝（不写假 id 进黑名单） |
| [kick:865](../packages/room/src/room-manager.ts#L865) | 目标是 AI → 允许，等价"移除这个 AI 座位"，权限从 `requireHost` 放宽为 `requirePreparationController`（否则真人主持房里能补 AI 的说书人无法单个移除）；人类目标维持 host-only |
| [leave:744](../packages/room/src/room-manager.ts#L744) | 先算"剩余真人"：移除本人后没有真人 → 直接 `close` 并清空成员（否则房主会被 AI 卡住："must-transfer-host" 却无法转给 AI）；删房后与 `close` 共用清理入口释放 AI 控制器 |
| [removeSeat:962](../packages/room/src/room-manager.ts#L962) | 命中的座位是 AI → 删除该成员；不能沿用"退回旁观"，否则违反"AI 必须占座"不变量、投影直接失败。人类维持现状：退回旁观 |
| [setSeatCount:983](../packages/room/src/room-manager.ts#L983) | 超出新范围的 **AI** 自动移除；有人类占用超范围座位时维持现状，报 `invalid-player-count` |

**生命周期钩子落点**：

- [startGame:1003-1094](../packages/room/src/room-manager.ts#L1003)：创建会话前若存在 AI 成员，按开局房主校验 `await deps.aiAvailable?.(prepared.hostId)`（:1026），失败抛 `ai-model-unavailable`（覆盖"补位后房主被换成没有模型的账号"）；`session.start` 成功后、终局判断前调用 `onGameStarted(cloneRoom(playing))`（:1087，钩子收到已落库的 playing 状态快照，且改动不会污染本次返回的视图）；失败分支用 `onRoomDisposed`。
- [finishRoom:483-520](../packages/room/src/room-manager.ts#L483)：`save + notify` 后先 `onRoomEnded(id)`（:495），再走 `onGameFinished`（先取消在途模型请求，再做副作用）。
- [reclaimSession:444-450](../packages/room/src/room-manager.ts#L444)：内部调用 `onRoomDisposed(id)`，覆盖 `close`（:900）、`forceClose`（:573）、TTL 回收（:455-469）、最后真人离开（:744）和开局失败回滚。

### 3. 应用层（复用现有 AI 玩家控制器，不重写）

**新文件** `apps/server/src/application/services/room-ai-seats.ts`：

```ts
createRoomAiSeats({ application, createPlayer, now?, random?, onFailure? }): {
  start(room: Room): void;
  stop(roomId: RoomId): void;
  noteTyping(roomId: RoomId, accountId: AccountId): void;
  tick(): void;
  dispose(): void;
}
```

- `start(room)`：仅当 `room.members.some(m => m.ai)` 时创建 `createRoomAiPlayers({ application, roomId: room.id, players, player: createPlayer(room.hostId) })`——开局瞬间的房主即付费者，开局后转让房主不影响已经创建的控制器；同一房间幂等。
- `players` 由 AI 成员就地构造 `AccountProfileDto`（`id/username` 用同一 `ai_<12hex>`，`email: '${id}@ai.invalid'`，`createdAt: joinedAt`，`recordsVisibility:'private'`, `role:'user'`）——`room-ai-players` 只把它当 actor，不查账号表。
- `noteTyping(roomId, accountId)`：找到该房控制器调 `noteHumanTyping()`；per-(room, account) 2 秒服务端节流，`stop` 时清理节流表。没有控制器时静默 no-op。
- `tick()`：遍历在跑的控制器，`void controller.tick().catch(onFailure)`；控制器自身已有 `ticking` 重入保护（[room-ai-players.ts:772](../apps/server/src/application/services/room-ai-players.ts#L772)）。
- `stop/dispose`：调用 `controller.dispose()`，从 Map 删除；终局、关房、进程退出都会走到。

**接线** [create-application.ts](../apps/server/src/application/create-application.ts)：

- `ApplicationOptions` 增加可选 `aiSeats?: { createPlayer(ownerId): LlmPlayer; onFailure?(): void }`。
- `createRoomManager` 传入：`aiMemberId: options.aiSeats ? () => \`ai_${randomUUID().replaceAll('-', '').slice(0, 12)}\` : undefined`，以及三个钩子。
- `application` 构造完成后延迟绑定：`let seatsService; ... onGameStarted: room => seatsService?.start(room)`（`startGame` 只可能在 `createApplication` 返回后由请求触发，变量此时已赋值）。
- 定时器 [create-application.ts:202](../apps/server/src/application/create-application.ts#L202) 改为 `setInterval(() => { manager.tick(); seatsService?.tick(); }, 250)`，并把返回的 `tick()` 同样包成两步——单人/单人的隔离运行时不传 `aiSeats`，行为不变。
- `dispose()` 里加 `seatsService?.dispose()`。

**只在主运行时启用**：[server.ts:34](../apps/server/src/server.ts#L34) 的 `createApplication` 传 `aiSeats: { createPlayer: ownerId => createLlmPlayer({ loadCredentials: () => container.aiSettings.credentials(ownerId), now: options.now }), onFailure: logger.warn }`（`ownerId` 为开局瞬间的房主）；solo 的 `createRuntime`（:44-45）和 single-player 不传。solo 自己造的 bot 成员没有 `ai` 标记，也不会被这套钩子接管，互不干扰。

**战绩口径**：

- [game-outcome.ts:4](../packages/room/src/game-outcome.ts#L4) `FinishedGamePlayer` 增加 `ai?: true`；[room-manager.ts:507](../packages/room/src/room-manager.ts#L507) 从 `member.ai` 映射。
- [create-application.ts:73](../apps/server/src/application/create-application.ts#L73) 的 `onGameFinished` 开头：按 `!player.ai` 统计真人玩家，少于 2 名时跳过落库并记日志。
- 结果：仅 1 名真人的对局不写 `game_records`（AI 参与者与这名真人都不留历史）；2 名及以上真人的对局正常记录，AI 座位只占座、不进入账号统计。这是 MVP 的显式取舍——现有表没有"ranked"列，只跳过统计但仍写历史需要改 schema + 历史接口，不做。

### 4. 打字信号（chat.typing）

链路与 solo 相同，只是换成共享房间的通用通道：ChatPanel 公聊输入已会触发 `onPublicTyping`（[ChatPanel.tsx:145](../apps/web/src/features/game/panels/ChatPanel.tsx#L145)），前端节流后发 `chat.typing`；服务端只把它转给该房的 AI 控制器，不改任何游戏状态、不写库、不广播。

| 层 | 改动 |
| --- | --- |
| 协议 | 见 §1：`chat.typing`，payload 只有 `roomId`（公聊专用） |
| 路由 [create-application.ts:120](../apps/server/src/application/create-application.ts#L120) | `case 'chat.typing':` 用 `manager.get(id, aid)` 做成员校验并拿 `status`，`playing` 时 `seatsService?.noteTyping(id, aid)`，返回 `{ accepted: true }`。**不进房间命令队列** |
| 服务 | 见 §3：`noteTyping(roomId, accountId)` + 服务端 2 秒节流 |
| [transport.ts:4](../apps/web/src/features/game/chat/transport.ts#L4) | `RoomChat` 加可选 `noteTyping?(): void` |
| [createRemoteAdapter.ts:42](../apps/web/src/features/game/adapter/createRemoteAdapter.ts#L42) | `chat.noteTyping`：3 秒节流、吞掉错误、**不走 `send()`**（避免 `inFlight++` 误显示"忙"并阻塞发送）；未开局或房间没有 AI 成员时直接 return |
| [GameRoom.tsx:441](../apps/web/src/features/game/GameRoom.tsx#L441) | `onPublicTyping ?? (() => adapter.chat?.noteTyping?.())`；solo 传入的仍优先，ChatPanel 不用改 |

语义：

- 任意真人公聊输入 → 该房 `typingQuietUntil = now + 5s`，并通知发言调度器（[room-ai-players.ts:771](../apps/server/src/application/services/room-ai-players.ts#L771)）。
- 只压主动/开场公聊与多气泡连发；对真人问题的直接回复和 `defense` 不受影响（[room-ai-players.ts:752-757](../apps/server/src/application/services/room-ai-players.ts#L752)）。AI 的决策、提名、投票完全不受影响。
- 多真人房是全局静默：任何一人打字都会压住所有 AI 的公聊。持续打字理论上能饿死 ambient 发言，但 5 秒窗口 + 仅限主动发言，影响有界；v1 接受。
- 全程 best-effort：丢包、断线、无 AI 房间都静默 no-op；恶意成员只能让 AI 少主动发言，不能改状态或泄密。
- solo 自己的 `typing` 操作保持不变；隔离运行时没有 `seatsService`，该请求自然是 no-op。

明确不做：向其他成员广播"某某正在输入…"——需要新的 WS 推送事件，是独立功能；私聊 typing 也不需要（AI 私聊回复本来就不走静默分支）。

### 5. 前端

| 文件 | 改动 |
| --- | --- |
| [model.ts:17](../apps/web/src/features/game/model.ts#L17) | 无需改，`aiControlled?` 已存在 |
| [model.ts:57](../apps/web/src/features/game/model.ts#L57) | `Command.type` 增加 `'fillAiSeats' \| 'clearAiSeats'` |
| [projectSnapshot.ts:33-35](../apps/web/src/features/game/adapter/projectSnapshot.ts#L33) | `aiControlled: member.ai === true \|\| isAiPlayer?.(member.accountId)` |
| [createRemoteAdapter.ts:182](../apps/web/src/features/game/adapter/createRemoteAdapter.ts#L182) 附近 | 增加两个 case：`requirePublicSetup()` 后发 `room.fillAiSeats` / `room.clearAiSeats` |
| [RoomMembersPanel.tsx:5](../apps/web/src/features/game/room/RoomMembersPanel.tsx#L5) | 新 props：`canFillAi`、`canRemoveAi`、`aiSeatCount`、`onFillAi`、`onClearAi` |
| [PublicSetupPanel.tsx:29](../apps/web/src/features/game/preparation/PublicSetupPanel.tsx#L29) | "已入座 X/Y" 旁加一行提示，指向成员面板的 AI 补位 |

`RoomMembersPanel` 的具体表现：

- 新增小节"AI 玩家"：说明"AI 会占用玩家座位，使用房主的模型配置（以开局时的房主为准）；本局不计入战绩"，按钮"用 AI 填满空座位 / 清除全部 AI"。
- AI 行显示 `AI` 徽标；隐藏"个人主页"和房主/说书人转让；"移出房间"改文案为"移除 AI"（沿用现有 `kick`，见守卫表）；不渲染"安排入座/移出座位"。AI 行的移除按钮用 `canRemoveAi`（与 `canFillAi` 相同的控制器判定），人类行的 `canKick` 维持 host-only。

`GameRoom.tsx:447` 传参处计算：

```ts
const canFillAi = roomManagement && preparing &&
  (snapshot.storytellerKind === 'ai' ? roomHost : host);   // host = isStoryteller(snapshot)，见 :155
```

错误提示沿用现有 `ai-model-unavailable` 文案。校验对象是房主的模型配置：真人主持房里说书人点按钮、而房主未配置时，面板需要说明"房主尚未配置可用模型"，避免说书人误以为自己缺配置。

### 6. 测试

**房间域**（新 `packages/room/test/ai-seats.test.ts`，复用 `room-manager.test.ts` 的装配）：

- AI 房房主补位：1..N 空座被填、`ai` 标记出现在 `roomView`、`version` 只加一次。
- 真人主持房由说书人补位；非控制者 → `forbidden`。
- 无模型 → `ai-model-unavailable`。
- `clearAiSeats` 只删 AI；`setSeatCount` 自动丢超范围 AI、人类超范围仍报 `invalid-player-count`；`removeSeat` 命中 AI 时删除成员而非留空座。
- AI 不可被 transferHost/transferStoryteller/assignSeat/removeFromSeat/ban；可被 kick，真人主持房中由说书人 kick AI 成功，房主踢人类仍按原规则。
- 只剩真人房主 + AI 时离开 → 房间关闭，不报 `must-transfer-host`。
- 开局：AI 占满后 `startGame` 成功；`onGameStarted` 收到带 `ai` 的 `Room`；终局 `onRoomEnded` 触发；`close/forceClose` 触发 `onRoomDisposed`。
- `roomViewSchema.parse` 接受并校验 AI 成员（含 hostId 冲突的负例）。

**应用层**（新 `apps/server/test/room-ai-seats.test.ts`）：

- 伪造 `Application` 验证 `start/stop/tick` 的构造与清理、profile 字段合法、无 AI 成员不启动、控制器用开局房主创建（开局前转让房主跟新房主，开局后转让不变）。
- 复用 [room-ai-players.test.ts](../apps/server/test/room-ai-players.test.ts) 覆盖 AI 行动本身，不重复写。
- 一条集成：含 AI 的对局结束后 `gameStats` 未写入（mock 计数为 0）。
- `chat.typing`：playing 房成员触发 `noteTyping`；非成员、大厅、无 AI 房间不触发；同账号 2 秒内第二次被忽略。

**Web**：成员面板按钮的可见性（fill/clear/移除 AI 按控制器判定，人类 kick 仍 host-only）、点击派发命令、AI 徽标、无"个人主页"；`projectSnapshot` 映射 `ai`；打字信号 3 秒节流、请求不置 busy/error、纯真人房不发请求。

**回归**：`apps/server/test/solo-game.test.ts`、single-player 测试、只含真人的多人开局测试必须全绿。

### 7. 工期与验收

约 **3 人日**：协议+领域 0.5，应用服务 1，前端 0.5，打字信号 0.5，测试与修复 0.5。

验收标准：

1. 5 座 AI 主持房：真人坐 1 号 → 补 4 个 AI → 开局 → 正常走到规则终局；AI 提名/投票/公私聊正常；真人只收到自己的私密信息。
2. 真人主持房：说书人配好角色预设 → 补 AI → 开局 → 同样自然结算。
3. 含 AI 的局在个人战绩与历史中不出现（所有参与者）。
4. 关房/终局/强制关闭后，AI 控制器 Map 清空，250ms 周期里没有残留任务。
5. 真人公聊输入后 5 秒内 AI 不主动开新话题；针对真人的直接回复和 `defense` 不受影响。
6. 模型付费随开局房主：A 补 AI 后把房主转给 B，开局使用 B 的模型配置；开局后再转让房主不改变本局使用的模型；开局房主没有可用配置时开局被拒绝并提示配置模型。
7. 单人对局、真人多人局零回归。

---

## 阶段 2（MVP 验收后，单独提交）

- [LobbyPages.tsx:19](../apps/web/src/features/lobby/LobbyPages.tsx#L19)：`onNavigate('game-modes')` → `'identity'`，文案改为"创建或加入房间"；同时收窄 `onNavigate` 类型（:15）、`AccountPage`/`pages`/`protectedPages`/`HubPage`（[AccountLobby.tsx:26](../apps/web/src/app/shell/AccountLobby.tsx#L26)）、`App.tsx:41` 的页面判定，并移除 `game-modes` 分支（[AccountLobby.tsx:148](../apps/web/src/app/shell/AccountLobby.tsx#L148)）。
- 删除 `GameModePage`（[GameModePage.tsx](../apps/web/src/features/solo-game/GameModePage.tsx)）、`App.tsx` 的懒加载与 `soloGame` 分支、`AccountLobby` 的 `game-modes`/`onEnterSoloGame`。
- 下线 `solo-game` 服务与路由（[server.ts:42](../apps/server/src/server.ts#L42)），或先保留一个版本观察，再删。
- 文档：[ProjectStructure.md:354](../docs/ProjectStructure.md#L354) 中"AI 由服务端代表房间主持，不创建账号或占用座位"按新语义改写（共享房间的 AI 座位是服务端成员，占用玩家座位）；[SoloGame.md](../docs/SoloGame.md) 边界一节说明共享房间 AI 补位取代 solo。

---

## 明确不做（MVP 外）

- 真人加入时自动顶替 AI（手动清除为先）。
- AI 局的历史详情与"非排名"历史记录（需要 schema 加 `ranked`）。
- 每个 AI 座位单独配置模型/人设/昵称；全房共用一个模型，即开局时房主的配置。
- 向其他成员广播"某某正在输入…"（`chat.typing` 只服务 AI 发言调度，不做 UI 指示器）。
- 座位环上的 AI 徽标、AI 头像资源、AI 之间私聊可视化。
- 共享房间重开/再来一局。
- 公开房间列表区分 AI 座位：AI 计入 `memberCount`/`occupiedSeats`，与真人相同，列表不额外标记；进房后靠 `ai` 字段区分。
