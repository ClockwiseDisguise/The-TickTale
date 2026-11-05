# 五人联机 demo 实施约定

分支：`codex/demo-minimal-connect`。依据 `Architecture.md` 和 `ProjectStructure.md`；用户要求尽快联通，测试集中在集成完成后执行。沿用当前目录，新分支隔离修改。

范围：一个说书人、五名真实浏览器玩家；洗衣妇、图书管理员、调查员、投毒者、小恶魔。单进程内存存储，浏览器刷新和 WS 断线可恢复；服务重启后对局清空、六个演示账号自动重建。按用户后续确认，真实服务接入原 AccountLobby / GameRoom，使用原双面板、页签、座位环、队列和行动卡。`#demo` 兼容进入原登录页，原本地预览继续可用。

用户已确认：计票从被提名者下一位开始，本人最后；新增独立 `execute` 命令，后端结算处决与胜负，入夜是后续独立操作；首夜维持同卡组合两人和角色，所有可选范围和有效组合由后端生成。

依赖边界：web 仅依赖 protocol；communication 仅依赖 protocol 和传输库；room 依赖 core；characters 依赖 core；apps/server 是唯一组合根。房间队列只有 room 一处；决策答案、举手、逐座定票走旁路，不进入被决策挂起的写队列。只有按查看者投影后的 DTO 可以离开服务端。`question.schema` 等函数绝不序列化。

共享契约：`packages/protocol/src/dto/live.ts`，类型从 protocol 主出口导出。角色 id 统一后端小写，icon 单独提供以兼容现有资产。房间状态扩展 `starting | in-game | finished`。WS 原信封版本保持 1，新增消息族是兼容扩展。

HTTP：`POST /api/auth/register` 原 registerRequest；`POST /api/auth/login` 原 loginRequest（新增可选 `browserId`：同一浏览器标签页组共享的登录来源标识；提供时最新浏览器顶替其他浏览器的旧会话，同浏览器多标签页继续有效），JSON 原 loginResponse，令牌只进 HttpOnly SameSite Cookie；被顶替的旧 Cookie 调用受保护接口返回 401 `session-replaced`，前端在下一次请求被拒时回到登录页显示提示（无定时校验；WebSocket 每次请求与房间刷新都复核 Cookie，失效时以 1008 关闭，前端再用一次请求确认原因）；`GET /api/auth/me` 返回资料（`id / username / email / displayName / avatar / createdAt`，`avatar` 可为 `null`）；`PATCH /api/accounts/me` 以 `{ displayName }` 修改昵称（规范化后 1–24 个可见字符，否则 `invalid-display-name`）；`POST /api/accounts/me/avatar` 以 `{ avatar }` 上传 JPG/PNG/GIF/WebP Data URL（解码上限 2MB，校验文件头，否则 `invalid-avatar`；请求体上限 3MB）；`POST /api/auth/logout`；`POST /api/rooms` 创建；`GET /api/rooms` 列表；`POST /api/rooms/:id/join`；`GET /api/rooms/:id`。房间密钥和邮件不在此最小在线 demo 表单里冒充可用功能。

WS `/ws`：原有 room.* 请求，另增 `session.get`, `game.start`, `game.command`, `decision.answer`, `vote.set`, `vote.advance`。载荷见 liveRequestPayloadSchemas。写游戏请求先回应 `{accepted:true}`，命令完成/决策挂起后经 `session.updated` 发送 LiveSnapshotDto；失败经本人 game.error 展示。客户端发送 session.get 即订阅该房间；断线重连重新认证和发送 session.get，得到包含全部本人可见日志及待决策的完整快照。服务端逐连接过滤，不广播同一份真相。requestId 去重并检查同 id 不同载荷，防止重复命令。

通信端口：`LiveApplication` 提供 `resolveSession(cookieHeader):Promise<AccountProfileDto|undefined>`、`request(actor, request):Promise<unknown>`、`snapshot(actor,roomId):Promise<LiveSnapshotDto>`、`subscribe(listener:(roomId:string)=>void):()=>void`。`createLiveServer()` 在 apps/server 组装，返回 node http Server，默认 8787；Vite 代理 /api 与 /ws。

房间会话：room 导出 `createGameSession({room,registry,random,queue,gameId,now,onChange})`，实现 start(actorId,seats)、command(actorId,command)、answer(actorId,id,answer)、setVote(actorId,voteId,raised,useDeadVote)、advanceVote(actorId,voteId)、tick()、snapshot(actorId)、dispose()。snapshot 是领域快照，由 server bridge 映射 LiveSnapshotDto；room 不导入 protocol。所有身份由 room.members / storytellerId 映射。默认每座计票 5 秒，说书人可提前推进；举手可撤回，指针经过时定格与消耗死亡票。

工作任务与验证：

- [x] 引擎：独立 execute、入夜守卫、新计票顺序；信息组合候选和假信息均由后端计算。
- [x] 协议与会话：新 schema、生命周期、身份认知、待决策授权、定票旁路、提交快照。
- [x] 宿主与通信：内存账号/会话适配器、HTTP/Cookie、WS 信封、去重、逐用户投影与恢复。
- [x] 前端：在线账号/房间准备、角色配置分发、同卡信息组合、夜行动、投票、处决、入夜、结算、错误和断线恢复。
- [x] 集中验收：九包类型检查通过；861 项测试通过、1 项外部 Redis 测试按原配置跳过；Vite 生产构建通过。六身份真实 HTTP+WS 整局覆盖越权、首夜互认先于投毒行动、隐藏死亡、重复请求、重连、死亡票和独立处决获胜。浏览器实测注册登录、建房、双面板与刷新恢复；375px 窄屏使用响应式样式，未单独做浏览器尺寸模拟。

不实现其余角色、AI 说书人、复杂聊天、邮件、战绩持久化、多节点租约或事件重放。已知最小范围不冒充完整暗流涌动规则。用户已确认本轮补齐游戏内首夜互认与三张伪装信息，增加插件目标信息通道与首夜信息行动槽并同步架构约定；完整角色目录用于伪装选项，不代表这些角色的能力已经实现。

## 原前端接入（2026-10-30 后续确认）

用户要求使用原前端，并跳过账号扩展、保留演示账号。原登录页提供 traveler、player1–player5（密码 Ticktale2026），以真实 Cookie 会话进入原大厅、身份选择、六位房号创建/加入、原游戏工作台。浏览器登录来源标识保存在 localStorage，同浏览器标签页一致；换设备或换浏览器会顶掉旧会话，但不会影响本人同浏览器的其他标签页。邮箱、验证码与房间密钥不伪装成功；未接入控件明确禁用。

remoteAdapter 仅把服务器 DTO 映射为既有 RoomSnapshot，并维护尚未提交的界面选择；GameRoom 异步等待请求结果再报成功。夜晚沿原选人/选角色联动、组合卡与收件回执；后端问题附带明确 actorSeat/roleId，避免浏览器从文案猜来源。连接在订阅时懒加载并在离开时释放，兼容 StrictMode；remote.busy 仅表示本客户端写请求等待，不能与引擎等待决策的 busy 混淆。

白天的 chat/nominations/debate/vote/execution/complete 是 room 会话状态。提名先由 core 校验资格，保存会话中的待投票提名，结束对话后才提交核心 nominate 命令并开票；并行提名被拒绝。阶段期限由服务器维护，支持最后提名、延长公聊、计票和独立处决。恢复房间前校验 Cookie 与成员身份，不信任本地说书人声明。

最新验收：878 项测试通过、1 项外部 Redis 测试按原配置跳过；九包类型检查与生产构建通过。浏览器实测原登录→大厅→身份选择→加入真实五人房间→随机预设→原分发弹窗→三伪装选择→原两人一角色卡候选联动及发送→黎明确认进入白天。真实 HTTP+WS 整局还覆盖提名对话、投票、独立处决获胜、重连与越权拒绝。

## 个人主页（2026-11-05）

在线模式复用原 `ProfilePage`。个人信息页读取联机资料；昵称经 `PATCH /api/accounts/me`、头像经 `POST /api/accounts/me/avatar` 写回，成功后同步刷新会话缓存中的资料。头像仍在前端裁剪后以 Data URL 上传，服务端做体积与文件头校验。邮箱只做脱敏展示。联机对局回顾与胜率统计保留占位 UI，不伪造记录；本地演示继续展示原记录与统计。
