# 对局、游客、存档与档案的生命周期

需要继续玩时，查运行实例、浏览器凭据或线下存档。需要复盘时，查 `gameId` 对应的正式档案。需要解释胜率或模型消耗时，分别查战绩和请求记录。它们使用不同的权限、时钟和清理条件。

## 八类对象速查

| 对象 | 保存位置和恢复依据 | 失效、清理或统计边界 |
| --- | --- | --- |
| 1. 正在运行的联机房间 | 主服务进程内的房间、席位、队列、会话和待答。原身份重新订阅 | 进程重启中断。终局默认保留 30 分钟后进入可回收范围 |
| 2. 联机游客会话 | 原浏览器的 `_room_guest` 后缀 Cookie 和进程内令牌表 | **24 小时无活动**、撤销或进程退出后不能凭原房号恢复 |
| 3. 游客说书与模拟 | `_guest`、`_simulation` 后缀 Cookie 分别对应 `guest_story_saves` 中的独立存档 | **24 小时无活动**或主动清除后释放。持久存储可跨重启恢复 |
| 4. 账号线下存档 | `story_saves`，按账号、存档 ID 和版本读写 | 支持多档，每账号最多 20 个未结束档。内存存储模式随进程丢失 |
| 5. 正式对局档案 | `game_records` 及参与者、事件、可见投影 | 独立于房间和战绩引用。重启时可恢复的游客说书和模拟局保留原状态 |
| 6. 含游客对局 | 同一正式档案，`guest_archive=true` | 仅管理员路径可读。按**结束时间**清理早于 90 天阈值的记录 |
| 7. 个人战绩 | 终局资格判定后写账号结果、累计统计和角色统计 | 最近 20 场以及最多 20 场收藏是引用窗口，裁剪引用不扣累计值 |
| 8. AI 请求记录 | 按物理 `attemptId` 记录传输、解析和执行。含游客的联机房另用临时请求仓储 | 持久请求正文默认按开始时间保留 7 天。清正文保留元数据，和执行超时相互独立 |

“持久”以实际配置了 PGlite 或 PostgreSQL 等持久后端为前提。`memory` 模式的仓库也支持相应接口，但进程退出后没有跨进程保证。存储选择和迁移见[运行手册](../../guides/operations/Runtime.md)。

## 1. 运行房间和重连

[房间生命周期](../../../packages/room/src/manager/lifecycle.ts)管理房间实例和 `GameSession`。`roomId` 用于定位房间，`gameId` 用于定位本局。房号可复用，不能作为长期记录主键。账号会话、联机房间和 WS 连接也是三个不同对象。

- 断开连接不会自动结束房间。凭有效会话查询 `GET /api/rooms/mine`，经 `session.get` 重新取得当前成员视角，补读 [Journal](Logging.md) 和获准聊天。继续处理的依据是当前决策、回执和票轮。ACK 无法重放游戏。
- 正常终局先按版本保存 `finished`，通知查看者并结束相关模型任务，再向宿主报告结果。按 `updatedAt + finishedRoomTtlMs` 判定到期，默认 30 分钟。[常规应用](../../../apps/server/src/application/create-application.ts)每 900,000 ms 执行一次终局回收检查，实际回收可能晚于阈值，房主也可提前关闭。
- 关闭、到期或异常回收会释放会话、房内聊天和邀请凭据。正常进行中的房间不允许直接关闭。不可继续的缺失会话或已关闭网关另有回收分支。
- 重启会中断联机执行栈。数据库中的账号、Redis 会话或正式事件都无法恢复正在等待的 Promise、房间写队列和随机执行现场。

## 2. 联机游客的 24 小时

[联机游客表](../../../apps/server/src/application/rooms/guest-sessions.ts)使用随机令牌映射游客资料，另按公开成员 ID 追踪活跃状态。`POST /api/auth/guest` 发浏览器会话 Cookie，路径 `/`，`HttpOnly`、`SameSite=Strict`，按部署添加 `Secure`。有效的原 Cookie 复用已有身份。公开成员 ID、昵称、访客编号和房号都不能换回凭据。

成功解析 Cookie 时更新 `lastSeen`，包括需要解析会话的 HTTP、WS 访问。间隔达到 24 小时立即判失效，服务还按分钟清扫。不能从页面仍开着推断令牌持续有效。原浏览器丢失会话 Cookie 可能更早无法恢复。登录账号或登出时，[认证路由](../../../apps/server/src/interfaces/http/routes/auth.ts)会撤销随请求携带的联机游客会话，既有游客记录不会合并到账号。

[游客回收](../../../packages/room/src/lobby.ts)按房态处理。准备期移除过期成员，必要时由剩余真人接任房主，失去说书人时优先找未入座真人，否则由接任者让座。无真人则解散。进行中不重排席位，仍有真人且说书人有效时可以交接房主。若失去真人说书人或全部真人过期，[管理器](../../../packages/room/src/manager/lifecycle.ts)按版本删除房间、释放会话并冲刷档案。发生并发冲突会在后续轮次重新判断。

## 3. 游客说书和模拟的 24 小时

[游客服务](../../../apps/server/src/application/simulator/guest-storyteller.ts)分别用 `POST /api/guest-storyteller` 和 `POST /api/guest-simulation` 打开或恢复线下说书与手动模拟。两个 HttpOnly Cookie 分别限定在对应路径，服务端同时核对存档模式。数据库仅保存令牌摘要，临时存档包含重放步骤和交接锁校验数据。原凭据和实例 ID 必须匹配。同一进程最多同时加载 64 个游客实例，空闲 15 分钟后可卸载，后续请求从原存档恢复。

打开、成功操作和各自的 `POST …/:id/keep` 续期 24 小时。说书快照轮询每分钟最多续期一次，模拟的快照轮询不续期。保留退出时卸载实例，正式档案继续记为进行中。各自的 `POST …/:id/end` 清除该模式的进度和 Cookie。线下游客只能用原 PIN 解锁。清理进度不会删除正式档案，管理员也不能用访客编号恢复浏览器操作权限。见[线下操作路由](../../../apps/server/src/interfaces/http/routes/guest-storyteller.ts)。

## 4. 正式账号的线下存档

`manual` 是手动模拟，运行状态依赖当前实例。`live-storytelling` 使用[存档库](../../../apps/server/src/application/simulator/story-library.ts)和[进度格式](../../../apps/server/src/application/simulator/story-progress.ts)。同一账号的操作串行，初次读取优先返回活动实例，否则尝试最近更新的存档。没有存档时读取可返回空，创建才生成新档。

| 操作 | 持久化效果 |
| --- | --- |
| `GET /api/single-player/saves` | 返回本人的摘要列表。遮屏锁定时禁止列出或管理存档 |
| 同路径 POST `new`、`open` | 新建独立存档或按 `id/version` 恢复所选档。先恢复并确认写入，再替换活动实例 |
| `copy` | 从源档重建排座、昵称及可复用设置，保留剧本草稿并清空 `rolePresets`，生成新存档、游戏、房号和随机种子。不会复制进行中的秘密身份和答题结果 |
| `rename`、`delete` | 带原 `id/version`。名称去首尾空白后限 1–32 字符。删除当前档会释放实例，再读取剩余最近档。删除存档不等于删除关联正式档案 |
| 实例操作 `restart` | 保留存档 ID，用新对局重置内容并递增版本。需要保留原进度时应另建档 |

[存档仓储](../../../packages/persistence/src/postgres/repositories/story-save-repository.ts)按账号分配名额，新建预期版本为 0，每次写入递增 1。新增未完成档或将已结束档重置为未完成会检查 20 档上限。超限返回 409 `room-full`，过期版本返回 409 `version-conflict`。支持 `expectedVersion` 的操作应带上最新版本。收到冲突时重读列表和快照，不能用旧页面覆盖新版本。

`format: 2` 保存种子、局与房间标识、玩家序列、游戏时钟、草稿、锁定状态及带时间的步骤。[0039 迁移](../../../packages/persistence/migrations/0039_story_save_format_2.sql)处理旧格式。新步骤移除嵌套请求的 `version`。回放允许历史正整数或省略版本，统一补到当前 v19，仍校验操作结构。无法解析返回 409 `invalid-game`。完整步骤与线上请求边界见[单设备协议](CommunicationAndStorytellerDevelopment.md)。

只读快照、展示、聊天、部分魔典操作等不写入回放步骤。锁定和准备信息单独保存。离线期间不推进游戏时钟，跨进程不恢复临时展示授权，已结束的魔典展示在回放时重新匹配当时的授权。锁定标志可以恢复，运行实例的 PIN 哈希不随档迁移，账号可用本人密码解锁。部分投票失败会从最近成功版本重建并保留交接状态。存档写入失败会停用未落盘的实例，重新连接回到最后一次成功写入。

## 5. 正式对局档案

### 从登记到终局

[记录器](../../../apps/server/src/application/records/game-archive-recorder.ts)在开局前登记 `gameId` 和参与者。登记失败会阻止继续开局，若落库已经成功但回执失败，会尝试把遗留 `running` 行协调为 `interrupted`。后续写入按局串行，每次最多尝试三次。持续失败会尝试标记 `incomplete`，`flush` 还会重试未完成的终态和缺失标记。`incomplete` 表示记录可能缺失，不能据此推断胜负。

| 表或字段 | 存什么 |
| --- | --- |
| `game_records` | 来源 `room/simulation/live-storytelling/result`，房号、标题、发起人、玩家构成、说书人类型、起止时间、`running/finished/interrupted`、胜方、揭示与完整性标志 |
| `deal`、`progress` | 发牌时确认剧本名、席数及可选游客信息，用首次发牌时间更新开始时间。进度单列保存，恢复存档时不把回放重复记为新事件 |
| `game_archive_participants` | 入座者和说书人，模拟控制者未列入时另行登记。`kind` 为 `player/storyteller/controller`，`actorType` 为 `human/ai/simulated`。AI 和模拟席没有真人账号绑定。普通旁观者不因在场获得参与记录 |
| `game_archive_events` | 正式事件 ID、局内顺序 `order` 和 `journal/chat` 载荷，按同一事件补充投影 |
| `game_archive_event_views` | 非游客局按参与账号记录首次可见事件及其顺序，个人送达投影优先于公共投影 |

[数据库结构](../../../packages/persistence/src/postgres/schema/game-results.ts)和[投影约束](../../../packages/persistence/src/game-archive.ts)分别处理存储和授权。终局确认角色、阵营、胜负和存活字段，已确认值不会被迟到的工作快照覆盖。已结束的对局不会被随后到达的中断覆盖。[主服务](../../../apps/server/src/server.ts)启动时保护仍可恢复的线下游客局，其他残留 `running` 记录标为 `interrupted`。管理员可按清除、过期、重开、切档、删除存档、服务重启和运行异常筛选。旧档原因缺失时显示「原因未记录」。中断本身不揭示真相。

### 聊天只收公开频道

归档需要同时有 `gameId`、`channel === "public"`、会话发布记录 `publication` 和仍受跟踪的该局记录，恢复回放期间不重复写。载荷保留 `seq/at/sender/body`。没有游戏关联的准备期聊天、`direct` 私聊和 `evil` 群聊不写入这条正式聊天时间线。管理员读取 `full` 也不能在此找回未归档的私聊。游戏内临时聊天页和 Journal 是独立数据源。

### 两种查询范围

- 普通账号用 `GET /api/games`、`/api/games/:gameId` 和 `/api/games/:gameId/events`。要求参与绑定且 `guest_archive=false`，不符合时详情按 404 返回。退出房间不抹去绑定。好友关系和统计公开设置都不会扩大复盘权限。
- 未揭示时普通摘要隐藏 winner，详情隐藏角色、阵营、胜负和存活，事件只读 `scope=visible` 的公共或实际送达投影，事件 ID 形如 `visible:1`。揭示后读 `full`，参与者结果仍只显示已确认字段。不能把 `finished` 直接当作 `revealed`。
- [管理员路由](../../../apps/server/src/interfaces/http/routes/admin-game-records.ts)使用 `/api/admin/games` 及同形子路径，允许读取真相时间线和管理摘要。管理员访问普通路径仍受参与权限限制。
- 列表按 `startedAt ?? endedAt ?? 0`、`gameId` 降序，默认 25 项上限 100。沿用筛选并传 `afterAt/afterGameId`。事件按授权范围的 `order` 升序，默认 100 项上限 200，续读传 `scope/afterOrder`。范围改变会从头返回，客户端替换旧流。禁止混用房间 Journal offset、聊天 seq 或 WS sequence。

### 房间管理与对局的对应关系

当前房间来自联机进程，按当下成员筛选。历史房间来自 [房间记录器](../../../apps/server/src/application/records/room-history.ts)，使用建房实例标识，按该次建房的成员峰值、是否曾含游客、是否曾同桌及是否含 AI 筛选。联机房间即使未发牌就关闭，也会保留一条房间记录。单人模拟和线下说书没有联机房间。

- `GET /api/admin/rooms` 返回当前房间，`GET /api/admin/rooms/history` 返回已关闭、中断和仅有对局证据的房间。实例内按发牌顺序收集 `gameId`。解散时校验实例，避免误关已复用同一房号的新房间。
- [0054](../../../packages/persistence/migrations/0054_room_history.sql) 仅在有开局事件、有效开局时间和连续的普通席位时重建缺失的发牌摘要。仅凭房号不能把多局合并为同一次建房。无法确定的房主、峰值和建房起止时间留空。
- 服务重启会将未正常关闭的实例标为中断。含游客且已关闭或中断的实例依最近活动时间清理，期限为 90 天。仅有对局证据的实例随关联游客档案清理。

### 数据中心的统计口径

[管理员统计](../../../apps/server/src/application/records/analytics.ts)使用 `GET /api/admin/analytics`。按首次发牌日和 `gameId` 计数，支持玩法、参与身份、预设时段或成对传入 `fromDate/toDate`，日期包含首尾两天，最长 90 天。最近 7 天包含今天，对比前 7 天时截至前一周的同一时刻。点选指标会把日期与条件带到管理员对局列表。

| 项目 | 依据与局限 |
| --- | --- |
| 参与人数 | 按档案中的真人身份去重，包含说书人及操作员。同一人可能拥有多个游客身份。旁观、AI 和线下虚拟席位不产生参与人数。 |
| 游客编号 | 按所选日期内创建或有成功手动操作的编号去重，联机和线下说书分开。另列有操作的编号，包含未发牌的建房、加入和配置。校验、恢复、重连、快照、回放与失败请求不计入操作。 |
| 独立 IP | 按操作日期统计，覆盖联机和线下说书的游客及账号。按整个时段的完整地址去重。多人同网只计一个 IP，同一编号换网可以有多个 IP。关联不影响人数、编号或对局归属。 |
| 推进和结算 | [0055](../../../packages/persistence/migrations/0055_game_insights.sql) 从事件补最远天数、提名、投票和处决，从完整席位快照补普通玩家存活人数。剩 3 人未结算取最新状态，包含中断与仍能继续的对局。缺少中间快照时无法确认是否曾短暂剩 3 人。 |
| 时长与操作 | 已结算局统计发牌至结算，未结算局量到最后一次有效操作。每 5 分钟记录实际操作次数，等待时间仍在跨度内。没有动作时间戳时不从过期、关闭、重启或轮询推算。 |
| 语音 | 联机发牌后按对局和接入身份去重，语音服务确认接收成功才计数。分母仅含已采集的联机局。该指标不能证明有人发言。 |
| 剧本与角色 | 同名剧本合并，角色按席位最后一次记录计算，每局同一角色只计一次。缺失的剧本名不参与排名。 |

[0056](../../../packages/persistence/migrations/0056_record_sources.sql) 将仅有战绩的记录归为 `result`，保留已有参与关系和结果，不参与发牌统计。无法对应到任何一局的汇总差额被移除。

[0057](../../../packages/persistence/migrations/0057_activity_networks.sql) 保留已有的编号日期，仅在能确认手动操作的日期补记操作标记。历史操作可能少计，IP 从启用后开始记录。[来源识别](../../../apps/server/src/application/records/network-usage.ts)规范化 IPv4、IPv6，使用本库密钥生成完整地址的 HMAC 标识。`usage_networks` 按北京时间日期、玩法、身份、地址标识去重，保存脱敏显示值和最近操作时间，同一组合每分钟最多更新一次。管理员通过 `/api/admin/usage/networks` 按身份或地址标识精确查询。掩码相同的不同地址各自统计，记录超过 90 天后随每日清理移除。

## 6. 含游客档案与 90 天清理

开局登记时，**只要房间成员中有游客**，即使游客没有入座，整场也进入游客档案范围。线下游客由模拟宿主显式标记。记录器保留正式事件与参与快照，跳过普通账号的事件投影。共同参与的注册账号也不能通过个人列表、收藏或详情绕过。

[发牌追踪](../../../apps/server/src/application/records/guest-usage.ts)写入 `deal.guest.codes` 与 `identity`。编号用于后台检索，与恢复 Cookie 分开。发牌后旁观不会改写对局身份，接纳旅行者入座会更新参与构成和档案访问权限。`roster` 只看玩家中的 AI 比例，`identity` 判断真人账号与游客构成。两个 `mixed` 含义不同。

| 管理列表 `identity` | 实际条件 |
| --- | --- |
| 省略 | 路由内部使用 `all`，含非游客档案和已有 `deal.guest` 的游客档案。未产生游客发牌信息的行不会因此出现在列表 |
| `account` | 非游客档案 |
| `with-guests` | 已有游客发牌信息的游客档案 |
| `guest` | 线下游客，或联机参与者中没有非游客真人 |
| `mixed` | 同房既有游客也有非游客真人，AI 不算正式账号真人 |

可用 `query` 检索标题、房号、游戏 ID、发起人、剧本名或游客编号，`@用户名` 精确查发起人。`period` 按 UTC+8 自然日计算，`today/yesterday/week/month` 分别为今天、昨天、含今天的 7 天或 30 天，筛选开始时间。`roomId` 可单独限制房号。见[查询实现](../../../packages/persistence/src/postgres/repositories/game-archive-repository.ts)。

[0043_unified_archive.sql](../../../packages/persistence/migrations/0043_unified_archive.sql)将旧 `guest_games` 合入 `game_records`，缺完整事件的旧摘要按不完整记录保留。冲突只允许合并已有游客行，保护已确认的结果。发现身份、来源或结果不一致会中止。迁移还从管理活动回填最近阶段，建立游客编号索引并移除旧表。不可把缺失的旧事件推算成新事实。

主服务启动时清理一次，此后按分钟检查下一次日清理时间。截止点为 `now - 90 × 86,400,000 ms`。[档案仓储](../../../packages/persistence/src/postgres/repositories/game-archive-repository.ts)要求 `guest_archive=true` 且 `ended_at < 截止点`。未结束、时间为空或恰在阈值的记录不会在这一轮删除。参与者、事件及视图按外键关联清除。该条件不适用于一般账号档案。[访问记录](../../../packages/persistence/src/postgres/repositories/guest-usage-repository.ts)另按已关闭及 `lastSeen` 清理，不能用访问时间替代对局结束时间。

## 7. 个人战绩与收藏

[终局回调](../../../apps/server/src/application/create-application.ts)先执行 `archive.finish`，再判断能否调用 `gameStats.recordGame`。任一条件成立就跳过整局计分，包括 `records.isGuest(gameId)`、`recordGame === false`、存在 `simulationOwner`、结算玩家中任一成员为 AI。

| 已有正式档案的情形 | 普通账号档案 | 计入玩家统计 |
| --- | --- | --- |
| 正式账号真人玩家，真人或 AI 主持，正常终局 | 已登记参与者可读 | 是，仅入座账号 |
| 正式账号房含 AI 玩家 | 已登记参与者可读 | 否，真人也不计 |
| 联机含游客或线下游客 | 仅管理员 | 否 |
| 账号模拟、账号线下说书 | 按参与绑定可读 | 否 |
| 运行中或中断且未取得终局结果 | 按上述身份与揭示规则 | 否 |

[终局映射](../../../packages/room/src/manager/lifecycle.ts)以开局成员与最终席位关联，记录当时昵称、终局真实角色、真实阵营与存活。胜负先取 `verdict.playerVerdicts[seat]` 的个人判定，缺省才比较终局阵营与胜方。酒鬼的认知身份不会写成其真实统计角色。

[战绩仓储](../../../packages/persistence/src/postgres/repositories/game-stats-repository.ts)对结果行加锁，要求真人玩家构成，按 `statsRecorded` 和账号对局键防重。只有新增账号结果才增加累计与角色计数。`GET /api/accounts/:id/stats` 返回 `total/byAlignment/byRole`，两个阵营缺失时补零，角色按场次降序再按角色 ID 升序。胜率由客户端用胜场除以局数，零场需单独显示。`public/friends/private` 只控制他人读取统计的范围。

`PUT/DELETE /api/accounts/me/games/:gameId/favorite` 先验参与资格，再查战绩引用。`canFavorite` 表示已收藏或仍在最近 20 场内，收藏上限 20，超出返回 409 `favorite-limit-reached`。两个窗口可重叠。超窗且未收藏的引用会裁剪，取消收藏也触发裁剪。仍有档案查看权不代表仍能新收藏。

## 8. AI 请求调试记录

[请求记录器](../../../apps/server/src/application/records/llm-request-recorder.ts)把同一逻辑 `requestId` 下的 `initial/repair/fallback` 分为独立 `attemptId`。按 `gameId/actorId/actorKind`、角色、座位、任务、模型和时间定位调用。要分别查看三个状态。

| 字段 | 值 |
| --- | --- |
| `status` 传输 | `pending/succeeded/failed/cancelled` |
| `parseStatus` 解析 | `pending/succeeded/failed/skipped/interrupted` |
| `executionStatus` 执行 | `unknown/accepted/rejected/cancelled/expired/silent` |

`usage=null` 表示没有用量回执，缺少缓存字段不能视为零命中。`cachedInputTokens` 已包含于输入量。`executionStatus=expired` 表示执行时机已过，正文是否清理看独立的 `expired`。

- [管理员接口](../../../apps/server/src/interfaces/http/routes/admin-llm-requests.ts)提供 `GET /api/admin/llm-requests`、`/:attemptId` 和 `/:attemptId/export`，每次重新鉴权。默认每页 25 条，上限 100，续读同时传 `afterStartedAt/afterAttemptId`。详情与导出可能包含未公开游戏信息，应按管理员材料处理。
- [持久仓储](../../../packages/persistence/src/postgres/repositories/llm-request-repository.ts)启动时取消遗留的在途调用，尚未处理的解析按情况标为跳过或中断。启动和每分钟按 `startedAt <= now - 保留时长` 清理正文。`TICKTALE_LLM_TRACE_RETENTION_DAYS` 默认 7。清空请求体、响应体、响应文本、解析结果、执行结果和错误，保留元数据与过期标记。
- [房间记录器选择](../../../apps/server/src/application/records/room-recorders.ts)对含游客成员的联机房仍用正式档案仓储，模型调用则绑定单局内存仓储，随记录器释放。不能因可查游客正式档案就期待从常规管理员接口找回该局模型正文。

排障时先核对存储模式、`gameId`、参与身份和 `source`，再查 `status/revealed/incomplete`、`deal.guest`、战绩引用或调用状态。可用[档案集成测试](../../../apps/server/test/rooms/game-archive.test.ts)、[线下存档测试](../../../apps/server/test/simulator/story-saves.test.ts)和[游客路由测试](../../../apps/server/test/simulator/guest-storyteller-http.test.ts)复核各自边界。
