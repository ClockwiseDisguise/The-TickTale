# 通信与说书人接入开发指南

当前运行方式以 [Runtime.md](../../guides/operations/Runtime.md) 为准。联机协议版本以 [PROTOCOL_VERSION](../../../packages/protocol/src/version.ts) 为准。旧双宿主接线方案的历史记录保留在 `docs/records/development/`。

## 唯一权威链路

```text
Web → HTTP / WebSocket → server application → RoomManager → GameSession → core
                                ↑                    ↓
                         按查看者映射 DTO ← 领域投影与待决策
```

| 模块 | 当前入口与职责 |
| --- | --- |
| 组合根 | `apps/server/src/server.ts` 的异步 `createServer(options)`；`main.ts` 监听并处理退出 |
| HTTP | `apps/server/src/interfaces/http/handler.ts`；生产和 handler 测试共用路由、Cookie、校验、限流与错误映射 |
| WS | `packages/communication/src/ws.ts`；认证、严格信封、请求去重、订阅和按连接推送 |
| 应用端口 | `apps/server/src/application/create-application.ts`；转交 RoomManager，不另存 games map 或直接构造游戏 |
| 房间与对局 | `packages/room/src/room-manager.ts`、`game-session.ts`；准备、权限、唯一命令队列、生命周期与投票旁路 |
| 领域与协议 | core 不依赖网络；server 的 `view-mapper.ts` 把领域投影转为 protocol 的白名单 DTO |
| Web | `features/account/remoteTransport.ts`、`features/lobby/roomsApi.ts`、`shared/network.ts`、`features/game/adapter/createRemoteAdapter.ts`；一个真实服务路径，不导入核心引擎 |
| 自动裁决 | 服务端裁决桥把本局的待决问题交给 `@ticktale/llm` 提供的模型适配器 |

一个账号容器同时供 HTTP 和 WS 使用。`shutdown()` 负责网关、房间管理器/计时器、HTTP 连接与存储清理，即使某个清理步骤失败也继续尝试其余步骤。存储适配器不改变权限、房间行为或网络协议。

## 邀请注册接口

注册邀请与好友邀请入房独立。后台主要创建三类邀请码（契约见 `rest/admin.ts`）：`usage` 请求 `{ kind, maxUses }`、`time` 请求 `{ kind, expiresAt }`、`permanent` 只请求 `{ kind }`。`POST /api/admin/invitations` 创建，`GET /api/admin/invitations?offset&limit` 分页，`POST /api/admin/invitations/:id/revoke` 撤销。分享链接为 `#register?code=…`，注册请求通过 `admission: { pluginId: 'invitation-code', credentials: { code } }` 提交；该通道需在 `TICKTALE_REGISTRATION_PLUGINS` 白名单中装配并启用。

统一管理接口返回 `createdByProfile: { username, displayName } | null`，并可携带 `usedAt`、`usedBy` 和 `usedByProfile` 审计字段。所有记录都有 10 位非空邀请码；此前的单次邀请保留原截止时间、使用次数、使用人及撤销时间，转换为普通 `usage` 码。参与者通过批量查询投影，包含仍存在的停用账号；无法找到时为 `null`，界面不使用账号 ID 作为名称。

旧令牌管理和检查路由已移除，旧令牌链接不能再用于注册。注册准入由插件决定，邀请码是其中一个插件（`invitation-code`），契约与启停接口见[注册准入插件契约](RegistrationAdmission.md)。白名单为空或生效集合为空时注册返回 `403 registration-disabled`；插件不在白名单或已被后台禁用返回 `400 admission-plugin-not-found`；未知请求字段或凭据字段不符合插件描述返回 `400 invalid-request`；无效、用完、撤销或过期的邀请码返回 `400 invitation-invalid`，撤销未知 ID 返回 `404 invitation-not-found`。一次注册只走一个插件，不存在同时提交邀请码与证明码的组合。

所有邀请码均由管理员生成，不能授予管理员权限。成功注册消耗一次；账号校验失败、用户名或邮箱冲突会保留或归还次数。注册成功只返回账号资料，不自动登录。HTTP 保留同源校验、验证码、限流和管理员鉴权。

## 通道与完成语义

账号使用 `/api/auth/*`、`/api/accounts/me` 与 `GET /api/accounts/:accountId/stats`；`GET /api/config` 提供生效准入插件的 `admissionPlugins` 描述。大厅使用 `/api/rooms` 与子路径，好友使用 `/api/friends` 与子路径（申请、计数与邀请）。身份只从 Cookie 推导，不接受客户端声明操作者。注册和登录默认需要一次性图形验证码，开关见 `/api/config` 的 `captchaEnabled`。

`POST /api/auth/guest { displayName }` 签发临时联机身份。本人资料及房间成员用 `guest: true` 标识。游戏与语音使用联机会话，账号专属接口仍需正式账号。创建房间可省略 `roomKey`，准备期房主通过 `room.setKey` 提交新密钥或用 `null` 明确移除。

| 请求 | 用途 |
| --- | --- |
| `POST /api/rooms/:id/share` | 房主提交 `{ kind: 'normal' }` 或 `{ kind: 'bypass' }` 取得 `{ token }`。两种邀请各自复用独立的 8 位随机码。浏览器生成 `#i/<token>`，仍识别旧版 `#invite/<token>` |
| `POST /api/room-invites/preview` | 仅提交 `{ token }`，无需登录。返回房名、房号、容量、人数和准入状态，不加入房间 |
| `POST /api/rooms/:id/join` | 传 `{ roomKey?, inviteToken? }`。服务端决定是否免密，失效凭证拒绝加入。WS 的 `room.join` 另带 `roomId` |
| `POST /api/rooms/:id/access` | 房主提交 `allowGuests`、`linksEnabled` 或 `resetBypass: true`，返回更新后的房间视图 |

同一身份凭邀请链接入房时，HTTP 与 WebSocket 合计每分钟最多尝试 20 次。超限返回 `join-cooldown` 和 `retryAfterMs`。手动输入房号不占用这项额度。

WS `/ws` 请求形状：

```ts
import { PROTOCOL_VERSION, type ClientRequest } from '@ticktale/protocol';

const request: ClientRequest = {
  version: PROTOCOL_VERSION,
  kind: 'request',
  requestId: 'read-room-1',
  type: 'session.get',
  payload: { roomId: '实际房号' },
};
```

`session.get` 建立/恢复订阅并返回当前授权状态快照（不含日志内容，只带 `journalHead/journalEpoch`）。公共 `setup` 与仅真人说书人可见的 `configuration` 均由同一管理器生成。创建房间即由建房者担任未入座的真人说书人；房主可通过 `room.chooseStoryteller` 切换真人或 AI 主持，重复当前选择幂等。房间职务只使用必填的 `storyteller` 判定。真人角色预设及准备期选择保存在浏览器本地草稿，开局必须一次提交 `game.start { roomId, configuration: { seatCount, script, rolePresets, times } }`；服务器校验后原子提交。AI 房仅接受房主的 `game.start { roomId }`，角色由服务器随机生成；公开设置通过 `room.setScript`、座位与 `room.setTime` 命令管理。分步角色预设和准备期选择命令已删除。AI 失败保留原问题，当前房主通过独立的 `storyteller.retry { roomId }` 重试。`game.command`、`decision.answer`、`decision.abandon`、`vote.set`、`vote.advance` 使用协议主出口定义的严格载荷。

推荐先读 [Logging.md](Logging.md) 的完整送达契约。session.journal 请求 { roomId, afterOffset, epoch }，响应 { entries: JournalEntry[], head, epoch, hasMore }；条目直接复用 core schema。服务端每页最多 500 条及 262144 UTF-8 字节页面 JSON，客户端不能传 limit。下一页 offset 加 entries.length，按 hasMore 继续；offset 是送达位置，不是原 seq，truth 页内原 seq 可倒序。game、权限或 epoch 变化立即清空缓存从零读；响应 epoch 不同视为新流第一页，跨代次不合并 ID。普通流的 seq/id/actionId 为查看者局部安全映射。读取绕过响应缓存，但仍鉴权和限流，不建立订阅或广播。

房间内聊天在房间存续期间均可读写：大厅、对局中与结算后共用同一聊天记录，`game.start` 不清空、不重置 `seq`；房间记录删除后返回 `room-not-found` 错误。

- `chat.send` 请求为 `{ roomId, channel: 'public', body }` 或 `{ roomId, channel: 'direct', peerAccountId, body }`，成功只返回 `{ accepted: true }`，不返回新建条目，也不写入快照。`body` 走可见文本规则：1–300 个码点、单行、NFC、禁控制符。私聊对端必须是当前房间成员（否则 `forbidden`），且不能是自己（`invalid-request`）。
- `chat.history` 按频道分页：公聊 `{ roomId, channel: 'public', afterOffset }`，私聊 `{ roomId, channel: 'direct', peerAccountId, afterOffset }`；响应为 `{ entries, head, hasMore }`，私聊另带 `peerAccountId`。页大小由服务端固定为 100 条，客户端只能传 `afterOffset`，翻页方式与 `session.journal` 相同。`afterOffset` 是频道内位置下标，频道内 `seq` 从 1 严格递增。该读请求同样绕过请求缓存，但仍计入鉴权、成员校验与限流。
- 私聊线程按参与者账号对存储且与方向无关，查看者只能读取自己参与的线程；对端离开房间后仍可回看历史，但不能继续发送。
- `chat.message` 事件为 `{ roomId, sequence, payload: { channel, entry } }`，事件 `sequence` 属于房间级事件序，`entry.seq` 才是频道序号。公聊只投递给当前房间成员（观众可收发），私聊只投递给该对参与者；`entry.recipient` 仅私聊携带。
- 推送按连接启用：连接必须先成功执行过一次同一房间的 `chat.history`，之后才会收到该房间的 `chat.message`。成功读取历史后建立该连接的聊天订阅；历史读取失败则不会启用，被踢出、房间移除或会话失效后停止投递，需要重新读历史恢复。
- 每账号跨连接限流 30 条/60 秒（超出返回 `rate-limited`），单个房间所有频道合计最多 20000 条，耗尽后拒写。聊天仅存于内存，随房间记录一并丢弃，不做持久化或重放。

`{ accepted: true }` 表示受理，不能当作命令已完成。接收 `session.updated` 获取实际进度；首夜发牌前也可能已有 `starting` 对局和待决策，不能因为玩家表为空而隐藏答案入口。普通写命令串行，答案、投票和控制权切换通过受控旁路解除等待，避免排在被挂起命令之后。

接受后的失败通过发起者专属 `operation.failed` 返回 `{ roomId, requestId, error }`；它没有 sequence 或 payload，不发送 ACK。其他有序事件按协议 ACK，`room.removed` 应清除房间导航并回大厅，`session-replaced` 应结束被替换会话。重连后先用 `session.get` 恢复状态快照，再按 `journalHead/journalEpoch` / `afterOffset` 补日志页；当前没有按 ACK 持久化重放。稳定 requestId 防止重复写，重连后先核对状态，不能换 ID 盲目重试。

## 好友接口与账号级事件

好友接口都在 `/api/friends` 下，身份只从 Cookie 推导；该前缀按账号限流（`TICKTALE_FRIENDS_RATE_LIMIT`，默认 30 次/分钟），超限返回 `429` 与 `Retry-After`，未登录返回 `401`。请求与响应均使用 `@ticktale/protocol` 的严格 schema。

| 方法 | 路径 | 请求 | 成功响应 |
| --- | --- | --- | --- |
| GET | `/api/friends` | — | `{ friends, total, limit }`，`total` 与 `limit` 同口径，均按好友关系条数计；`friends` 只含仍有效账号的资料 |
| GET | `/api/friends/search?q=&limit=` | `q` 1–32；`limit` 1–20 | `{ results: [{ profile, relation }] }`，`relation` 为 `none` / `friend` / `incoming` / `outgoing` |
| GET | `/api/friends/requests` | — | `{ incoming, outgoing, outgoingLimit, incomingLimit }`；只含双方都仍有效账号的申请 |
| GET | `/api/friends/pending-count` | — | `{ requests, invitations }`；分别与申请列表、邀请列表同一口径 |
| POST | `/api/friends/requests` | `{ accountId, message? }` | `201 { request }` |
| POST | `/api/friends/requests/:id/accept` | — | `{ friend }` |
| POST | `/api/friends/requests/:id/decline` | — | `{ ok: true }` |
| DELETE | `/api/friends/requests/:id` | — | `{ ok: true }` |
| PATCH | `/api/friends/:accountId/remark` | `{ remark: string \| null }` | `{ accountId, remark }`；查询者私有，`null` 清除 |
| DELETE | `/api/friends/:accountId` | — | `{ ok: true }` |

`GET /api/friends/pending-count` 是给红点用的检查点：一次返回待处理的**入站**申请数与对局邀请数，不返回申请人资料、附言或房间信息。`requests` 会批量读取申请人状态，只统计双方都 active 的申请——与 `GET /api/friends/requests` 的 `incoming` 完全同口径，停用账号的申请既不出现在列表也不计入红点；`invitations` 只统计未过期、邀请人仍在可加入房间中的邀请，与邀请列表同口径。账号停用命令会直接删除其双向待处理申请，因此这些申请也不会继续占用 `incomingLimit` / `outgoingLimit` 名额。当前 `incomingLimit` 为 100、`outgoingLimit` 为 20，达到上限时发送返回 `409 friend-request-limit-reached`。常见错误码：`400` 参数错误或自我申请、`404 account-not-found`、`409 already-friends` / `friend-request-exists` / `friend-request-limit-reached`；接受时另有 `404 friend-request-not-found` 与 `409 friend-limit-reached`。

好友备注是**查看者私有**字段：`GET /api/friends` 返回的每一项都带查询者自己的 `remark`（`null` 表示未设置），`PATCH /api/friends/:accountId/remark` 只更新查询者所在的一列。备注按 NFC 规范化、去首尾空白后限 1–24 个码点，空串等同清除；超限或含控制字符返回 `400 invalid-friend-remark`，非好友关系返回 `409 not-friends`。该接口不产生账号级事件，对方无法感知。删除好友行会一并清除两个方向的备注。

对局邀请同在 `/api/friends/invitations`：`GET` 列表、`POST { accountId }` 新建、`POST /:id/accept|decline`、`DELETE /:id`；只有好友可邀请，邀请 10 分钟过期，重复邀请复用原记录且不重复推送。邀请计数并入 `GET /api/friends/pending-count` 的 `invitations`，与列表共用可见性判断，只统计未过期、邀请人仍在可加入房间中的入站邀请。过期邀请在下次访问（列表、计数或任意邀请操作）时被清除，不再返回，也不会产生 `invitation.resolved` 事件；对已过期的邀请执行接受或拒绝按 `404 invitation-not-found` 处理。`invitation.resolved` 的 `status` 只有 `accepted` / `declined` / `cancelled`。

账号级事件通过已有的 `/ws` 连接推送，不带 `roomId`，包括 `friend.requested`、`friend.request-resolved`、`friend.removed`、`invitation.received`、`invitation.resolved`。服务端按建连时解析的账号过滤连接，并在每次投递前复核 Cookie；离线期间不排队、不重放，恢复以 `GET /api/friends/requests`、`GET /api/friends/invitations` 或 `GET /api/friends/pending-count` 的结果为准。

前端接入按“非实时通知”契约：

- 好友搜索不做实时搜索：输入过程中不请求，只在用户显式提交（回车或点击搜索按钮）时用当前关键词请求一次；关键词未变时复用已有结果，不重复请求。
- 不为好友通知单独保持账号级 WS，也不做后台轮询。
- 顶栏只在挂载、窗口重新聚焦（距上次检查不足 30 秒时跳过）及本窗口 `ticktale:friends-changed` 时请求 `GET /api/friends/pending-count`；本窗口写入发出的事件不受间隔限制。只保留组合红点与入口合计，不额外缓存详情。
- 完整申请与邀请列表只在打开好友页时请求。
- 房间内现有 WS 的账号级事件不在前端处理，新邀请与好友申请一样等待上述检查点。
- 不要把待处理计数塞进房间快照，避免每次快照都触发一次计数查询。

## 战绩与胜率接口

`GET /api/accounts/:accountId/stats` 返回该账号已结算的全真人玩家正式对局计数，AI 主持沿用同一口径；身份只从 Cookie 推导，未登录返回 `401`。路径段按账号 id 校验（百分号解码后须为 1–128 位字母/数字/下划线/连字符），格式非法返回 `400 invalid-request`，查无有效账号返回 `404 account-not-found`。响应按 `@ticktale/protocol` 的 `accountStatsSchema` 校验：

```json
{
  "total": { "games": 2, "wins": 1 },
  "byAlignment": {
    "good": { "games": 1, "wins": 1 },
    "evil": { "games": 1, "wins": 0 }
  },
  "byRole": [{ "role": "washerwoman", "games": 1, "wins": 1 }]
}
```

接口只返回原始计数，胜率由前端按 `wins / games` 换算（`games` 为 0 时如何显示由前端约定）；`byAlignment` 两个阵营恒在，`byRole` 只列出实际玩过的角色，按对局数降序、角色 id 升序。每局每名入座玩家只记一条，键为 `(accountId, gameId)`，重复结束同一局不会重复计数；记录的是终局真实角色与阵营（酒鬼的伪装身份不进入统计），胜负按终局阵营判定。累计统计独立保存，不会因为对局引用被保留窗口裁剪而回退。战绩可见性为三档：`public` 对所有登录玩家可见，`friends` 仅好友可见，`private` 仅本人可见。查看者无权读取时返回 `403 forbidden`；本人始终可查看自己的统计。设置接口为 `PATCH /api/accounts/me/records-visibility`，请求体 `{ recordsVisibility }`。

### 对局档案与收藏

`GET /api/games` 读取本人实际参与的档案。列表支持 `source`（room/simulation/legacy）、`roster`（human/mixed/ai）、`storytellerType`（human/ai/unknown）、`status`（running/finished/interrupted），以及普通账号的 `favorites=true`。响应包含 `items` 和可空的 `nextCursor`。默认每页 25 项，上限 100。后续页沿用筛选并同时传 `afterAt`、`afterGameId`。

`GET /api/games/:gameId` 返回摘要和参与者快照，`GET /api/games/:gameId/events` 返回正式事件与开局后公开聊天。进行中和中断时按已公开或实际送达查看者的内容投影，真实终局揭示后才开放全流。事件支持 `limit`（默认 100，上限 200）。续读传 `scope`、`afterOrder`。读到当前末尾后可用最后一个可见序号增量刷新。服务返回的 scope 从 visible 变为 full 时，客户端替换事件列表。普通账号缺少参与关系时返回 404。账号统计可见性、好友关系和退出房间都不改变开局时登记的参与关系。

收藏使用 `PUT` 或 `DELETE /api/accounts/me/games/:gameId/favorite`，每次校验参与关系及账号引用。列表返回 `favorited` 与 `canFavorite`。可收藏最近 20 场战绩引用，收藏最多 20 场，超出返回 `409 favorite-limit-reached`。引用滑出窗口后独立档案仍可读取。

### 管理员对局记录与 AI 调试

`/api/admin/games` 提供同形的列表、详情与事件 GET，按管理员身份读取全部对局和完整时间线。管理员在普通路径上仍按本人参与关系读取。调试接口每次重新鉴权，返回 `Cache-Control: no-store`。未登录返回 401，非管理员返回 403。

| GET 路径 | 内容 |
| --- | --- |
| `/api/admin/llm-requests` | 物理调用元数据，含逻辑 requestId、attemptId、初次/修复/备用类型、用量及三类状态 |
| `/api/admin/llm-requests/:attemptId` | 完整请求、原始响应、回复文本、解析与执行结果、错误分类 |
| `/api/admin/llm-requests/:attemptId/export` | 重新鉴权的单次调用 JSON 附件 |

调试列表支持 `gameId`、`actorId`、`actorKind`、`roleId`、`seat`、`task`、`model`、`status`，以及毫秒时间戳 `startedFrom` 和 `startedTo`。单页默认 25 条，最大 100 条，用 `afterStartedAt` 和 `afterAttemptId` 继续。用量为空表示尚无实际回执。执行超时使用 `executionStatus=expired`，正文清理后使用独立的 `expired=true` 标记。仅选中详情读取正文，迟到的 HTTP 错误正文可在传输失败之后补入。

## 说书人适配器

`createServer({ storyteller: roomId => provider })` 为每局注入独立的 core `Storyteller` 实现，模型实现从 `@ticktale/llm` 导入，用法见 [LLM 接入说明](../../../packages/llm/README.md)。真人房默认人工裁决；AI 房从创建者的账号配置实例化 LLM 适配器并自动主持。真人房配置 provider 后，获授权的监督者可发送 `storyteller.control`，`mode` 为 `automated` 或 `human`。没有 provider 时自动模式不可用。监督者沿用本局绑定的人类说书人，不能把房主权限当作读取真相或接管对局的依据。

`game.storytellerControl` 的 mode/version/available/status 仅对说书人可见。切换递增控制权版本，旧任务迟到结果失效；失败保留原待决策，可切回 human 作答。自动裁决只处理引擎提出的说书人问题。AI 主持房间已接通账号模型、随机发牌、裁决与阶段推进，运行规则见 Runtime 的“房主与说书人”。账号设置页可保存模型并测试连通性，检测与 AI 说书人使用同一套 [LLM 客户端](../../../packages/llm/README.md)。所需环境变量见 [Runtime.md](../../guides/operations/Runtime.md#ai-模型配置)，当前玩家与主持的代码入口见 [AI 文档](../ai/README.md)，早期主持方案见[归档](../../records/plans/AIStorytellerPlan.md)。

继续开发适配器时保留这些边界：

- `DecisionGateway.pending()` 是唯一待决策事实来源；桥只关联原 decisionId，不再建一份权威队列。
- `onOpened` 同步登记并安排异步任务，不在挂点里等待模型；桥必须捕获异常并公布可接管状态。
- characters 信息助手构造的 freeform 信息问题通过通用 `decide` 处理；桥只回答原问题，不重开另一条信息裁定。
- 领域问题可能含函数、schema 与参考真相；发送浏览器或模型前提取必要的只读数据，禁止序列化整个引擎对象。
- 外部答案先做结构/候选校验，再转换成领域答案，经当前控制权检查后交回原网关作最终校验。不能用随机答案掩盖失败。
- 模型调用取消不等于放弃引擎决策。接管时保留问题，由控制权版本拒绝迟到结果。
- 新角色先逐一核对领域问题、DTO、答案转换、投影与控件。静态目录存在角色名称不代表该角色已接通。

## 验证与后续边界

受影响包可分别运行 `pnpm --filter @ticktale/protocol test`、`pnpm --filter @ticktale/room test`、`pnpm --filter @ticktale/llm test`、`pnpm test:server`、`pnpm test:web`；交付时运行 `pnpm typecheck`、`pnpm test`、`pnpm build`。

真实多人整局覆盖在 `apps/server/test/transport/server.integration.test.ts`，涵盖 HTTP/WS、权限、首夜、玩家决策、投票与终局；协议测试在 `packages/protocol/test`，房间队列/生命周期在 `packages/room/test`，脚本裁决在 `apps/server/test/storyteller/scripted-storyteller.test.ts`，真实模型适配器与裁决桥的连接由 `apps/server/test/storyteller/storyteller-bridge.test.ts` 使用模拟响应验证。前端测试记录命令并接收显式快照，不复制领域规则。

浏览器重连与服务重启恢复是不同验收项。当前所有房间和游戏均为进程内状态；若后续实现恢复，需要补齐命令、领域事件、随机结果、已接受答案与确定性重放。只保存 pending 列表无法恢复 Promise 或执行栈。事件溯源、多节点租约、跨节点自动主持属于后续工作，不是现有能力承诺。
