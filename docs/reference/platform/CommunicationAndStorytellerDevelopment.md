# 通信契约与说书人接入

联机协议为 **v19**。客户端从 [version.ts](../../../packages/protocol/src/version.ts) 导入 `PROTOCOL_VERSION`，按[信封](../../../packages/protocol/src/envelope.ts)、[DTO](../../../packages/protocol/src/dto/) 和 [REST schema](../../../packages/protocol/src/rest/) 构造消息。服务端按 `Cookie → 操作者 → 房间成员 → 当前职务或座位 → 本次窗口` 逐层授权。`targetId`、`peerAccountId`、席位和问题编号都不能声明操作者身份。

## 选择通道

| 任务 | 使用入口 | 成功后还需要做什么 |
| --- | --- | --- |
| 登录、建房、邀请、好友、账号资料和档案 | [HTTP 路由](../../../apps/server/src/interfaces/http/routes/) | 保留会话 Cookie。进入房间要单独建立 WS 订阅 |
| 联机准备、开局、待答、投票和聊天 | [游戏 WS](../../../packages/communication/src/ws.ts) `/ws` | 读最新快照，按查看者补 Journal 和聊天页 |
| 模拟与线下说书 | [单设备路由](../../../apps/server/src/interfaces/http/routes/single-player.ts) | 从响应取得本实例的状态、操作结果及存档版本 |
| 音频 | `/ws/voice` 信令和 WebRTC 媒体 | 单独授权、协商与释放，见[语音指南](../../guides/operations/PublicVoice.md) |

[HTTP handler](../../../apps/server/src/interfaces/http/handler.ts) 对非 GET 请求检查来源，允许同主机或配置的完整 Origin。通用同源函数允许无 Origin 的非浏览器请求，语音升级另要求 Origin。浏览器跨源调用要同时满足允许列表和 Cookie 策略。JSON 业务失败形如 `{error:{code,message,retryAfterMs?}}`，有等待时间时另发按秒向上取整的 `Retry-After`。按 `code` 分支，保留 `message` 供用户阅读。请求体按对应 schema 构造，避免附带界面私有字段。

### 账号与大厅 HTTP

| 方法和路径 | 契约 |
| --- | --- |
| `GET /api/health`、`GET /api/config` | 前者返回健康与存储状态，后者返回当前 `admissionPlugins` 和 `captchaEnabled` |
| `GET /api/auth/captcha`、`POST /api/auth/register`、`POST /api/auth/login` | 注册、登录各自核销验证码。注册成功后须登录。入参、插件和错误见[注册准入](RegistrationAdmission.md) |
| `POST /api/auth/guest` | `{displayName}`，返回 201 与 `guest: true` 的临时身份。有效账号会话不能直接切换为游客 |
| `GET /api/auth/me`、`POST /api/auth/logout` | 前者读取当前联机身份，后者撤销账号会话并清 Cookie。联机游客、线下游客的恢复凭据各自独立 |
| `POST /api/auth/socket-ticket` | 仅供游戏或语音握手未完成时恢复。要求同源 Origin 和有效联机会话，传入 `{"channel":"game"}` 或 `{"channel":"voice"}`，返回 15 秒内可用一次的 `{ticket}` |
| `PATCH /api/accounts/me`、`POST /api/accounts/me/avatar`、`GET /api/accounts/:id/profile` | 资料编辑、头像及公开资料。好友、统计和个人设置使用正式账号鉴权 |
| `GET /api/ai-presets`、`GET/PUT/DELETE /api/accounts/me/ai-settings` | 模型配置另有 `POST …/test` 与 `PUT …/mode`。凭据只交给设置接口，禁止放进房间载荷 |
| `GET/POST /api/scripts`、`GET/PATCH/DELETE /api/scripts/:id` | 另有 `POST /api/scripts/:id/import`、`GET/PUT /api/scripts/preferences`。自定义剧本最多 100 个角色，见[剧本契约](../rules/scripts.md) |
| `POST /api/rooms` | `{title,roomKey?,seatCount?,memberLimit?}` 返回 201 和房间视图。标题规范化后 1–64 码点，默认 5 席、容量 32，座位数 1–20、容量 2–64。能建房不保证配置能开局 |
| `GET /api/rooms`、`GET /api/rooms/mine`、`GET /api/rooms/:id` | 列表 `offset` 默认 0、`limit` 默认 20 上限 100。仅列有密钥、处于准备期、未封禁查看者的房间。`mine` 返回 `{activeRoom}`，可为 `null`。详情校验成员 |
| `POST /api/rooms/:id/join` | 正文 `{roomKey?,inviteToken?}`，房号只取路径。WS `room.join` 在 payload 中另带 `roomId`。已有成员可重入，新增成员要求准备期、未封禁、有容量且无其他活跃房间 |

[房间路由](../../../apps/server/src/interfaces/http/routes/rooms.ts)把常规大厅操作转为内部联机请求，HTTP 调用者不传 WS 信封。房号是六位数字字符串。密钥为 4–16 位无空格的可见 ASCII，准备期房主用 `room.setKey` 改密钥或传 `roomKey: null` 移除。[失败节流](../../../packages/room/src/memory/in-memory-join-throttle.ts)按房间和账号计算，60 秒窗口内连续失败达到 5 次触发 60 秒锁定，成功清除失败状态。

### 房间链接与好友邀请的区别

[邀请表](../../../packages/room/src/invitations.ts)按房间实例在内存中保存凭证，快照不含 token。链接和好友邀请各自有独立失效条件。

1. 准备期房主 `POST /api/rooms/:id/share`，提交 `{kind:"normal"}` 或 `{kind:"bypass"}`，返回 `{token}`。每种复用自己的 8 位码。普通链接保留房间密钥检查，免密链接仅能在有密钥时生成。协议兼容历史长度，格式合法仍须有服务端记录。
2. 访问者用 `POST /api/room-invites/preview` 发送 `{token}`，无需登录。只返回 `id/title/status/memberCount/memberLimit/hasKey/allowGuests/bypass`，不会入房。加入时重新验证 token、房间实例及准入状态。普通链接缺密钥返回 `room-key-required`，失效链接返回 `invitation-not-available`。
3. 准备期房主 `POST /api/rooms/:id/access`，至少提交一项 `allowGuests`、`linksEnabled`、`resetBypass: true`。禁游客只挡新增游客。关闭链接撤销两类凭据，重置免密、房主变化或密钥变化只撤销免密码，成功保存才生效。回收房间后全部失效。
4. 带 `inviteToken` 的入房尝试按身份在 HTTP 和 WS 共用 20 次/60 秒，超限 `join-cooldown`。只输房号不占这项额度。好友邀请通过验证后由服务端走 `joinByInvitation` 免密入房，同样受成员、房态、容量和封禁检查。

## 游戏 WS v19

游戏和语音首连仍使用浏览器 Cookie。若连接在 `open` 之前关闭，网页可用已认证的同源 HTTP 请求取得一次性票据，再以子协议列表 `['ticktale.v1', 'ticket.' + ticket]` 重连原地址。服务端只回显 `ticktale.v1`，校验签发来源与通道，拒绝与现有身份冲突的票据，随后仍以原会话复核权限。票据不写入 URL、日志或持久存储。已发出的语音指令不重放。

握手路径 `/ws`。非法来源或路径返回 403，缺有效身份返回 401，会话解析异常可返回 503。只收 JSON 文本，每帧载荷上限 16 KiB，每连接 60 秒窗口最多 180 条入站消息，含 ACK。二进制关闭码 1003，超频或会话失效可见 1008，非法服务端投影为 1011，发送缓冲超过 1 MiB 时按慢连接关闭 1013。

以下为同一连接上可以发送的两条独立 JSON 消息。第二条只在收到对应有序事件后发送。

```json
{"version":19,"kind":"request","requestId":"room-read-1","type":"session.get","payload":{"roomId":"123456"}}
```

```json
{"version":19,"kind":"ack","roomId":"123456","sequence":1}
```

线上 `clientRequestSchema` 和 `ackSchema` 都要求当前版本。非法 JSON、版本、额外字段或载荷会得到 `invalid-request`，尽量沿用合法的 `requestId`，否则用 `invalid-request` 作关联 ID。标识符匹配 `[A-Za-z0-9_-]{1,128}`。**只有读存档回放**的 `storedClientRequestSchema` 接受省略版本或任意正整数历史版本，并变换到当前版本。其他字段仍按当前联合类型解析，不能靠改版本号修复不兼容正文。

| 服务端消息 | 字段和处理 |
| --- | --- |
| `kind: "response"` | `version/requestId/ok`，成功携带 `result`，失败携带 `error`。用本地挂起请求表确定结果类型，响应不复述请求 `type` |
| `session.updated`、`room.updated` | `kind: "event"`、版本、`roomId/sequence/payload`。协议定义两类，当前网关以完整 `session.updated` 推送变化。忽略仅 `serverTime` 有差异的重复快照 |
| `chat.message` | 有序事件，`payload: {channel,entry}`。按频道维护进度 |
| `room.removed` | 有序事件带 `reason: kicked / closed`，无可投影快照。清除订阅、缓存和房间入口，Web 直接结束此连接 |
| `operation.failed` | `roomId/requestId/error`，只发给发起者账号的有效连接。无 `sequence`、无 `payload`，不 ACK。客户端按请求去重并重读快照 |
| 好友与邀请事件 | 账号级 `type/payload`，无房号、序号或 ACK。离线不补推 |

`sequence` 在**每条连接、每个房间**内从 1 递增，有序事件共享计数。重连后重新建立基线。当前 Web 对常规有序消息发送 ACK，网关校验 ACK 后即返回，没有基于 ACK 的持久化补发。它不能证明某个席位已经收件或某条操作已完成。

### 去重与完成时点

- 网关按 `actor.id + requestId` 共享进程内缓存，保存类型和规范化 payload 指纹。在途复用同一 Promise，完成后默认保留 10 分钟，上限 10,000 项。相同键换内容返回 `invalid-request`。跨进程或过期后没有这项保障。
- `session.get`、`session.journal`、`chat.history`、`grimoire.*` 直接执行，绕过缓存和指纹。`room.get/list/mine/getSetup/getConfiguration` 在同指纹重试时也重新投影。每个业务请求仍然复核 Cookie 并计入限流。
- [应用分派](../../../apps/server/src/application/create-application.ts)对 `game.start`、`game.command` 先等待 `receipt.accepted`，随后返回 `{accepted:true}`。受理前失败走响应，受理后 `completed` 失败走 `operation.failed`。成功推进看当前快照、声明回执或阶段结果。存在原操作等待玩家、说书人或投票的时段。
- `decision.answer` 等返回受理只说明该次提交处理完毕，后续引擎还可能提出新问题。实际信息到达看本席正式收件和送达游标。聊天成功也只返回 `{accepted:true}`，正文从推送或历史读取。
- [Web 客户端](../../../apps/web/src/shared/network.ts)的请求超时为 20 秒。超时先核对当前游戏、意图回执、问题或票轮。重发同一意图保留相应标识，不可换 ID 盲发。`session-replaced` 结束旧会话，不能在旧连接上延续授权。

### 恢复快照与重新授权

1. 连接后调用 `session.get {roomId}`。`room.get` 也建立房间订阅，但先返回房间视图再触发会话投影。网关先登记正在读取的订阅，成功后确认，失败回退。读取期间变化会重新投影，迟到的读取不能覆盖更新的推送。
2. [快照](../../../packages/protocol/src/dto/game.ts)包含 `room/setup/roles/personas/game/serverTime`，`roles` 上限 200。只有绑定的真人说书人可得 `configuration`。`game` 可为空，生命周期有 `starting/ready/running/ended/failed`。`starting` 即使玩家表为空也可能有待答问题。
3. 按 `game.id`、本人身份、席位和本次投影替换状态。重查 `decisions[].canAnswer`、截止时间、委托、群体选择、行动卡、`self`、投票光标和魔典授权。旧弹窗、过期候选、管理员权限和房主身份均不能代替新授权。
4. 依据 `journalEpoch/journalHead` 调用 `session.journal {roomId,epoch,afterOffset}`，响应 `{entries,epoch,head,hasMore}`。按条数前移，改变流时清空，详见[日志同步](Logging.md)。再读各获准聊天流。两种读取均不能单独代替房间订阅。
5. 失去成员资格或房间消失时同时停止房间与聊天推送。不要把上一局、上一席、上一条连接的序号交给新流。

## 房间动作与席位决策

[房间管理器](../../../packages/room/src/manager/)按状态校验动作。房主 `hostId` 和 `storyteller` 是两个职务。建房者默认兼任未入座的真人说书人。房主可以转交房主身份，准备期房主或现任真人说书人可把说书人交给其他真人，接任者自动让座。真人说书人不能占玩家席。

| 动作 | 资格与载荷要点 |
| --- | --- |
| `room.sit/stand`、`assignSeat/removeFromSeat` | 准备期自行入座、起身，真人说书人可指定真人席位。目标账号用 `targetId` |
| `room.transferHost/transferStoryteller`、`kick/ban/unban`、`leave/close` | 按对应职务执行。准备期有其他真人时，房主和真人说书人离开前先交接。移除 AI 可由准备控制者执行，不能封禁虚拟玩家。正常进行中的房间须先结束 |
| `room.chooseStoryteller` | 房主提交 `kind: human / ai`。选择 AI 时验证可用模型，绑定当时的选择账号。选择本人真人主持会让座。重复当前选择保持原配置 |
| `room.getSetup/getConfiguration`、`setScript`、`setSeatCount`、`addSeat/removeSeat`、`setTime`、`setDeliveryDelay`、`setRoutineConfirmation` | 真人主持由说书人控制准备，AI 主持由房主控制。公开设置与私有配置分开。`room.setVisibility` 由真人说书人设旁观范围，时间和常规确认另有局中守卫 |
| `room.addAiAtSeat/fillAiSeats/clearAiSeats/setAiPersona`、`room.setAiSpeech` | 准备控制者管理 AI 席位，房主调整发言设置。需要 AI 权限的操作要求操作者和房主都是正式账号。开局重查玩家模型和主持模型 |
| `game.start` | 真人说书人提交 `{roomId,configuration:{seatCount,script,rolePresets,times}}`，每席恰有一个预设，设置选择随预设提交。AI 主持仅接受房主的 `{roomId}`，服务端生成角色 |
| `game.command` | `{roomId,command}`，按 `gameActionSchema` 区分阶段、提名、声明、审核、能力、强制结束等。声明类保留 `intentId`，有回执先核对，不能靠结果卡是否仍显示判断是否执行 |
| `decision.answer/abandon` | 都带 `roomId/decisionId`，回答另带 JSON `answer`。房间复核问题、归属、委托和当前模式，网关验证候选。放弃对已不存在的问题幂等，不能用于替代普通回答 |
| `vote.set/advance` | 都带 `roomId/voteId`。玩家提交非负 `votes` 或成对的 `raised/useDeadVote`，同时提供 `raised` 时须与票数一致。推进由说书人或单设备手动推进所授权的房主执行 |
| `grimoire.open/close/finish/wait` | `{roomId,grantId}`，在原授权上打开、收起、结束或等待。重新连接后按当前展示授权决定是否仍能读 |

普通写入串行。回答、投票、主持控制和特定窗口内的声明中断走受控入口，防止排到等待它们的任务之后。约束见[游戏操作](../../../packages/room/src/manager/game.ts)与[决策投影](../../../packages/room/src/session/decisions.ts)。

## 聊天的三个频道

[聊天 DTO](../../../packages/protocol/src/dto/chat.ts) 和[房间授权](../../../packages/room/src/manager/chat.ts)共用 `chat.send {roomId,channel,body}` 与 `chat.history {roomId,channel,afterOffset}`。只有 `direct` 必须在两种请求中增加 `peerAccountId`。`body` 为 NFC 单行可见文本，1–300 个 Unicode 码点，无首尾空白、控制和格式字符。服务端拒绝不合格原文。[内存日志](../../../packages/room/src/chat-log.ts)按房内账号跨连接限 30 条/60 秒，全房频道合计 20,000 条，耗尽返回 `rate-limited`。

| 频道 | 收件与读写边界 | 条目特征 |
| --- | --- | --- |
| `public` | 当前房间成员含旁观者。准备、对局和终局保留期间可使用，开局初始化中可返回 `game-busy` | 无 `recipient/group` |
| `direct` | 仅本人与对端的无方向线程。不能发给自己，发送时要求对端仍是成员。对端离开后本人仍在房内可回看。说书人无第三方旁听权 | `recipient`，从发送者与接收者推导另一方 |
| `evil` | [会话](../../../packages/room/src/session/journal.ts)按开局配置判断。非旅行者至少 7 人且剧本没有 `recognition.concealsTeam` 角色时，首次提交第 1 天或之后的白天状态时固定当时邪恶阵营的席位成员。名单成员和真人说书人可读写，后续换阵营不动态重算。服务端选收件人 | `group: "evil"`，无 `recipient`。不向其他成员开放名单 |

历史响应为 `{channel,entries,head,hasMore}`，一对一另含 `peerAccountId`。从偏移 0 起每页最多 100 条，按 `entries.length` 前移。频道或线程内 `entry.seq` 从 1 递增，`at/sender/body` 是发送时快照，`game` 可带发送位置。房间日志跨开局保留。对每条连接须先建立房间订阅并成功读过该房的历史，才持续接收获准的 `chat.message`。读历史失败会撤销该房聊天推送资格。重连后补读并按线程序号去重。

`chat.typing` 只发 `{roomId}` 或 `{roomId,channel:"direct",peerAccountId}`。不传草稿，没有邪恶群输入载荷。对局中真人的输入信号可影响 AI 发言调度。房间回收会丢弃内存聊天。正式档案仅接收有 `gameId`、有发布记录且归档器仍在跟踪的 `public` 条目，排除私聊与邪恶群聊。

## 好友与对局邀请

[好友路由](../../../apps/server/src/interfaces/http/routes/friends.ts)均需正式账号，默认每账号 30 次/60 秒。下表相对 `/api/friends`，所有目标与处理方向由服务端复核。

| 操作 | 入参与返回 |
| --- | --- |
| `GET /api/friends`、`GET /search` | 列表 `{friends,total,limit}`，关系上限 100，资料仅列有效账号。搜索 `q` 1–32 码点、`limit` 1–20，结果关系 `none/friend/incoming/outgoing` |
| `GET /requests`、`POST /requests` | 列表分 `incoming/outgoing`，上限 100/20。提交 `{accountId,message?}`，附言最多 80 码点，成功 201 `{request}` |
| `POST /requests/:id/accept` 或 `/decline`、`DELETE /requests/:id` | 接收方同意返回 `{friend}`，拒绝或发送方撤回返回 `{ok:true}` |
| `PATCH /:accountId/remark`、`DELETE /:accountId` | 私有备注 `{remark}`，NFC、去首尾空白、最多 24 码点，空串或 null 清除。备注不通知对方。删除关系同时移除双向备注 |
| `GET /invitations`、`POST /invitations` | 提交 `{accountId}`，返回 201 `{invitation}`。仅在准备期邀请尚未入房的好友，发出上限 10、收到上限 50 |
| `POST /invitations/:id/accept` 或 `/decline`、`DELETE /invitations/:id` | 接受返回 `{room}`，拒绝或撤销返回 `{ok:true}`。接受后撤销本人到该房的其余邀请 |
| `GET /pending-count` | `{requests,invitations}` 只计有效入站项，口径与对应列表一致，不下发正文 |

[好友邀请](../../../apps/server/src/application/friends/friend-invitations.ts)在进程内保存 10 分钟。同一发送方、接收方和房间的重复邀请复用记录。接受时重查好友关系、房间和邀请人。到期按访问清除，不补发解决事件。常见失败包括 404 `friend-request-not-found/invitation-not-found`、409 `already-friends/not-friends/friend-request-exists/friend-request-limit-reached/friend-limit-reached/invitation-limit-reached` 和 429 `rate-limited`。

已有连接可收到 `friend.requested`、`friend.request-resolved`、`friend.removed`、`invitation.received`、`invitation.resolved`。按账号过滤后复核 Cookie。邀请解决状态为 `accepted/declined/cancelled`。离线或漏推后以列表和计数为准。Web 的红点、聚焦刷新和显式搜索见[好友界面](../ui/friends.md)。

## 统计、档案与调试 HTTP

- `GET /api/accounts/:accountId/stats` 返回 `total/byAlignment/byRole` 的局数与胜场。本人始终可查，其他正式账号按 `PATCH /api/accounts/me/records-visibility` 的 `recordsVisibility` 和好友关系判断，取 `public/friends/private`。不可见返回 403，目标无效返回 404。
- 普通 `GET /api/games`、`GET /api/games/:gameId`、`GET /api/games/:gameId/events` 只读本人参与且非游客档案。普通路径上的管理员遵守同一规则。详情不可见按 404 处理。`PUT/DELETE /api/accounts/me/games/:gameId/favorite` 另查战绩引用。
- 管理员把前缀换为 `/api/admin/games`，可读完整时间线。`identity` 省略表示全部，允许 `account/with-guests/guest/mixed`。`roomId/query/period` 也仅管理端可用。`period` 取 `today/yesterday/week/month`。普通列表独有 `favorites`。
- 共同筛选 `source=room/simulation/live-storytelling/legacy`、`roster=human/mixed/ai`、`storytellerType=human/ai/unknown`、`status=running/finished/interrupted`。列表默认 25 项、最大 100，续页同时传 `afterAt/afterGameId`。事件默认 100 项、最大 200，同时传 `scope/afterOrder`，从 `visible` 转 `full` 必须替换整流。
- `GET /api/admin/llm-requests`、`GET /api/admin/llm-requests/:attemptId` 和其 `/export` 子路径分别读调用元数据、详情和单次 JSON。每次重验管理员。档案权限、游客清理、调试正文保留与个人计分详见[生命周期](archives.md)。

## 单设备协议与存档回放

[单设备契约](../../../packages/protocol/src/rest/single-player.ts)使用 HTTP 外层操作和嵌套联机请求。`GET /api/single-player?mode=manual` 读当前实例，`POST /api/single-player` 传 `{mode}` 创建或取得实例，缺省 `manual`。`POST /api/single-player/:id` 提交操作。响应 `{state,result?}` 的 `state` 可空，存在时按 `id/mode/hostId/actors/snapshot/clockNow/tasks` 渲染，实例 ID 与内层房号各有用途。

- `manual` 允许选本实例视角、`snapshot`、`request`、`nightEyes`、`progress`、`advance` 和重开等。模拟者不能指定其他实例的身份。`request` 包含 `actorId` 和完整 v19 `request`，房间必须匹配。夜间观察仅给当前观察者可见内容。
- `live-storytelling` 支持 `prepare` 草稿、`rename`、`lock/unlock`、`reveal`、主持代录 `act`、群体 `group`、`finishVote` 等。使用 `expectedVersion` 及相应阶段、`voteId`、光标，按顺序提交举手变更。展示期间按授权限制操作，不能用 `nightEyes` 或手动快进真实计时。`wakeCues` 只供主持提醒。
- `GET /api/single-player/saves` 返回 `{items}`。同路径 POST 使用 `type: new/open/copy/rename/delete`。除 `new` 外都带 `id/version`，重命名另带 `name`。版本冲突 409 后先重读列表和当前状态。写档移除嵌套请求版本，读档由 `simulationReplayOperationSchema` 归一化。账户存档与模拟实例详见[档案专题](archives.md)。
- `POST /api/guest-storyteller` 必须明确传 `{"mode":"live-storytelling"}`。可传 `hadProgress` 布尔标记辅助统计，不授予权限。响应的 `guestResumed` 表示成功恢复，`guestExpired` 表示携带的凭据未命中有效存档。持独立 Cookie 调用 `POST /api/guest-storyteller/:id`，同路径追加 `/keep` 保留进度退出，追加 `/end` 清除。没有账号存档管理权限。操作和遮屏流程见[线下说书](../../guides/gameplay/live-storytelling.md)。

## 真人监督、AI 主持与故障恢复

[控制器](../../../packages/room/src/storyteller-control.ts)维护 `mode/version/available/status`。`idle/waiting/failed` 描述自动裁决。真人房由说书人看到控制状态，AI 主持房也向其他查看者投影控制状态，但隐藏计算等待，将 `waiting` 映射为 `idle`。这不会开放裁决内容。

| 模式 | 如何接入 | 失败后如何继续 |
| --- | --- | --- |
| 真人说书 | 真人接收可答问题，用原 `decisionId` 回答。可在 `createServer({storyteller: roomId => provider})` 注入实现 `Storyteller.decide` 的适配器 | 已有 provider 且有权限时由真人说书人用 `storyteller.control {roomId,mode:"automated"}` 委托。失败后切回 `human` 接原问题 |
| AI 主持 | 选择 AI 时绑定账号，后续转让房主不更换该绑定。房主负责开局，服务器生成角色，自动主持推进阶段并裁决。AI 玩家模型另按开局房主校验 | 保留原问题，排查模型与预算后由当前有 AI 权限的房主提交 `storyteller.retry {roomId}`。仅对失败的自动主持有效，不能以房主身份读取真相或直接代答 |

开发[说书人桥](../../../apps/server/src/application/storyteller/storyteller-bridge.ts)时以 `DecisionGateway.pending()` 为准。异步处理无玩家归属的说书人问题，以及 `ownerSeat=0` 的主持群体选择。普通问题支持 `choosePlayer/chooseRole/chooseAlignment/registerPlayer/freeform`，群体题按原选项 ID 或单个候选席位还原。外部只传所需的只读投影。`freeform` 可先校验，但仍把原始答案交回网关，避免重复执行非幂等转换。

切换模式、重试或释放会使旧代次结果失效。模型返回前后均检查模式、控制版本、问题仍在待答且归属不变。取消调用不能顺带放弃领域问题。具体模型上下文和恢复见[AI 说书人](../../design/ai/storyteller.md)。验证可从[传输集成](../../../apps/server/test/transport/server.integration.test.ts)、[真人与脚本裁决](../../../apps/server/test/storyteller/scripted-storyteller.test.ts)及[桥接测试](../../../apps/server/test/storyteller/storyteller-bridge.test.ts)入手。
