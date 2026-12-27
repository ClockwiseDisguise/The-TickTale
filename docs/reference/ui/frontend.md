# 前端路由、工作台接入与组件导航

运行和构建见 [Web README](../../../apps/web/README.md)。处理一次交互时，先确定当前 URL、身份和页面，再查传输与快照，最后查卡片、焦点和样式。业务操作入口见[用户指南](../../guides/user-guide.md)。

## 入口和路由

[main.tsx](../../../apps/web/src/main.tsx)安装主题与减少动态效果偏好，[bootstrap.tsx](../../../apps/web/src/bootstrap.tsx)从 `#root` 挂载 React 并引入全局 CSS。[App](../../../apps/web/src/app/App.tsx)管理账号外壳、联机房间、单设备工作区三条路径。顶层安装交互反馈、移动端输入处理、会话失效处理、看板娘与通知。进入房间时并行准备组件和校验房间，只有请求序号、原地址和账号仍匹配时才切换。

[AccountLobby](../../../apps/web/src/app/shell/AccountLobby.tsx)负责账号页面、受保护路由、欢迎引导和返回房间。[AppHeader](../../../apps/web/src/app/shell/AppHeader.tsx)承接头像菜单和好友提醒。通过[历史辅助函数](../../../apps/web/src/shared/viewHistory.ts)写入同页导航，同时处理浏览器前进、后退与哈希变化。

| 路径 | 入口与限制 |
| --- | --- |
| `#login`、`#register`、`#register?code=:code` | [AuthForms](../../../apps/web/src/features/account/AuthForms.tsx)按准入插件字段和验证码开关展示表单，成功注册返回登录。右上角可返回原入口 |
| `#i/:token` | [邀请解析](../../../apps/web/src/shared/roomInviteLink.ts)兼容 `#invite/:token`。[RoomInvitation](../../../apps/web/src/features/lobby/RoomInvitation.tsx)先预览，保留当前地址完成认证或游客加入。不要把凭证放进注册参数或浏览状态 |
| `#welcome`、`#about` | 账号首次落到大厅时可进入欢迎引导，已有局和明确深链优先。关于页可独立访问 |
| `#lobby`、`#lobby-2d`、`#lobby-3d` | 按浏览器偏好或本次显式路由选[经典大厅](clock-lobby.md)或[星空大厅](../../../apps/web/src/features/lobby3d/LobbyPage3D.tsx)。游客使用公共经典大厅，五个入口均可进入 |
| `#identity`、`#create`、`#join` | [LobbyPages](../../../apps/web/src/features/lobby/LobbyPages.tsx)承接继续已有房间、房间表单和创建结果。游客首次建房、加入时通过 [GuestEntry](../../../apps/web/src/features/account/GuestEntry.tsx) 填写昵称 |
| `#room/:id` | 先读本标签页与账号匹配的房间入口，再经 `RoomGate` 和服务端确认成员资格。单独粘贴房间地址不能代替邀请或加入请求 |
| `#single-player/manual`、`#single-player/:id` | [单人模拟](../../guides/gameplay/simulator.md)按身份打开。游客使用独立的临时模拟，账号工作区把地址替换为运行实例 ID |
| `#single-player/live-storytelling`、`#single-player/live-storytelling/:id` | [线下说书](../../guides/gameplay/live-storytelling.md)进入账号当前存档。独立游客入口为 [/storyteller/](../../../apps/web/storyteller/index.html)，由 [storyteller.tsx](../../../apps/web/src/storyteller.tsx)挂载 |
| `#profile`、`#settings/:tab`、`#friends` | 个人资料、对局与胜率，[设置分类](../../../apps/web/src/features/account/SettingsNavigation.tsx)支持 `dressup / display / privacy / ai / account`。[好友](friends.md)管理关系和邀请 |
| `#scripts`、`#wiki` 及子路由 | [剧本工坊](../../../apps/web/src/features/scripts/ScriptWorkshopPage.tsx)管理账号库和[本机剧本与草稿](../../../apps/web/src/features/scripts/localScripts.ts)，[百科](wiki.md)独立解析角色、章节、剧本与文章 |
| `#admin/:tab` | [后台](../../../apps/web/src/features/admin/AdminPage.tsx)检查管理员角色，[分类表](../../../apps/web/src/features/admin/AdminNavigation.tsx)解析分类，无效分类回退到账号管理。各接口仍在服务端鉴权 |

`App` 延迟加载账号、游戏组件。资料、设置、好友、后台、工坊、百科和星空大厅按页面加载。[预加载入口](../../../apps/web/src/features/lobby/preloadPages.ts)可预热百科与单设备工作区。模块下载、账号校验和业务数据请求各自可能失败，要区分代码加载重试与写操作重试。

## 会话与传输

[HTTP 和 WebSocket](../../../apps/web/src/shared/network.ts)共用同源服务。HTTP 辅助函数补 `/api`，携带 Cookie，按接口解析成功数据与 `HttpFailure`。登录凭据错误留在表单。已失效或被替换的会话走统一清理，同浏览器标签页同步退出提示。

- [会话资料](../../../apps/web/src/shared/sessionApi.ts)以 `GET /api/auth/me` 为准。`sessionStorage` 中 [profile](../../../apps/web/src/shared/session.ts) 和 [active-room](../../../apps/web/src/shared/types.ts) 只帮助恢复导航。更换账号要清掉旧房间入口。
- [roomsApi](../../../apps/web/src/features/lobby/roomsApi.ts)用 `POST /api/rooms` 创建，可省略 `roomKey`。加入走 `POST /api/rooms/:id/join`，邀请预览走 `POST /api/room-invites/preview`。`GET /api/rooms/mine` 查当前房间，`GET /api/rooms/:id` 复核房间。门禁收到 401、403、404 时不再进入旧房，其他读取错误可重试。
- [浏览状态](../../../apps/web/src/shared/pageState.tsx)按作用域和视图键保存筛选、页码与详情标识。管理页作用域含账号 ID。数据异常或存储不可用时用默认状态。密钥、密码和详情正文不应写进浏览缓存。

### 联机事件顺序

[协议版本](../../../packages/protocol/src/version.ts)当前为 **19**。连接地址为同源 `/ws`，随页面协议使用 `ws` 或 `wss`。每个 `Connection` 只处理自己的房间，接收消息先过 `serverMessageSchema`。

1. 建连后请求 `session.get`。若 `session.updated` 已先到，较早的读取结果不能覆盖事件快照。普通请求带 `version`、`requestId`、`type` 与 `payload`，按标识匹配响应，20 秒超时。
2. 对带序列的快照、聊天等事件回送 ACK。仅用序列更大的 `session.updated` 更新当前快照。`chat.message` 进入聊天订阅。`room.removed` 单独处理，释放连接与房间入口。
3. `operation.failed` 可能晚于成功受理。它按请求 ID 去重，无序列且不回 ACK。显示错误、记录命令失败并重取 `session.get`。只有连接仍有效且序列未前进时才采用补读结果。
4. 断开时拒绝挂起请求、阻止写入。第一次退避 200ms，之后从 1 秒起指数增长，上限 10 秒。关闭码 1008 先查会话，确认 401 后交给登录流程。恢复成功重置退避。旧连接、卸载组件与过期请求不得重新写入快照。

### 单设备与语音

[SinglePlayerPage](../../../apps/web/src/features/single-player/SinglePlayerPage.tsx)先校验真实账号，再按模式读取或创建实例。`manual` 先 `GET /api/single-player`，缺局才创建。`live-storytelling` 直接提交模式，由服务端打开或建立存档。实例内操作走 `POST /api/single-player/:id`，存档管理走 `/api/single-player/saves`。参见[协议](../../../packages/protocol/src/rest/single-player.ts)、[路由](../../../apps/server/src/interfaces/http/routes/single-player.ts)与[存档类型](../../../packages/persistence/src/story-save.ts)。

[SimulationWorkspace](../../../apps/web/src/features/single-player/SimulationWorkspace.tsx)复用房间组件，通过[模拟会话](../../../apps/web/src/features/single-player/session.ts)注入连接。普通模拟按已访问身份隔离适配器，选择当前身份拉取。线下只保留主持工作台，由服务端按作答主体代录。游客由[独立页面](../../../apps/web/src/features/single-player/GuestStorytellerPage.tsx)管理，不能依赖已登录账号的存档路由。

[VoiceRoom](../../../apps/web/src/features/game/voice/VoiceRoom.tsx)组合公共语音、私聊和控制面板。[信令](../../../apps/web/src/features/game/voice/signal.ts)走 `/ws/voice`，[通话](../../../apps/web/src/features/game/voice/voiceCall.ts)按需加载 `mediasoup-client`。公聊麦克风权限、两位已入座真人的通话授权与全桌可见的座号关系分开处理。语音断开单独恢复，不能据此清除房间连接。部署见[语音指南](../../guides/operations/PublicVoice.md)。

## 从快照到行动卡

[GameRoom](../../../apps/web/src/features/game/GameRoom.tsx)组合[工作台布局](../../../apps/web/src/features/game/room/RoomWorkspaceLayout.tsx)、[面板状态](../../../apps/web/src/features/game/room/useRoomPanels.ts)和[手机导航](../../../apps/web/src/features/game/mobile/MobileRoomNav.tsx)。[模型](../../../apps/web/src/features/game/model.ts)是 UI 的读取接口，[命令](../../../apps/web/src/features/game/commands.ts)表达操作意图。两者由[房间适配器](../../../apps/web/src/features/game/adapter/createRemoteAdapter.ts)连接。

| 责任 | 读取与检查 |
| --- | --- |
| [projectSnapshot](../../../apps/web/src/features/game/adapter/projectSnapshot.ts) | 从授权 DTO 建立视角、成员、座位、阶段和可用操作。公开 `setup`、受限 `configuration`、本席认知和主持真相各有来源。资料目录不能补出无权读取的信息 |
| [projectActionCards](../../../apps/web/src/features/game/adapter/projectActionCards.ts) | 沿服务端因果分组映射步骤、问题和送达。区分实际角色、能力来源、登记与公开状态，不按座号合并独立发动 |
| [projectStorytellerQueue](../../../apps/web/src/features/game/adapter/projectStorytellerQueue.ts) | 排期决定可见的后续位置，步骤和回执填充进度。再由[主持时间线](../../../apps/web/src/features/game/actions/storytellerTimeline.ts)和[玩家时间线](../../../apps/web/src/features/game/actions/playerTimeline.ts)按查看者组织 |
| [decisionDrafts](../../../apps/web/src/features/game/adapter/decisionDrafts.ts) | 按卡、决策与修订匹配输入，复核组合候选。当前问题消失时清理。配置缓存和选人返回规则见[工作台](../../design/ui/workbench.md) |
| [命令分派](../../../apps/web/src/features/game/adapter/commands/index.ts) | 成员、设置、决策、白天和会话分文件转换。提交前校验写入条件与当前问题。`decision.answer`、`decision.abandon` 与 `game.command` 各走自身契约 |
| [journalSync](../../../apps/web/src/features/game/adapter/journalSync.ts) | 按游戏和 `truth / seat / public` 范围同步，结合快照、`session.journal`、页偏移与 epoch 补历史。旁观范围看授权。切换范围或版本时防止旧页混入 |

`inFlight` 表示等待请求完成，`submitted` 跟踪已发决策，`accepted` 记录明确受理。请求直接失败会解除对应的提交标记。已受理后的异步失败需重读快照，移除过期问题。正式收件、公开公告与结算要从新投影读取。可更新的群体决定仍按自身期限处理。普通操作超时后先核对最新问题和票序，禁止无条件重放。

## 按界面找实现

| 场景 | 入口与协作点 |
| --- | --- |
| 配置与发牌 | [真人配置](../../../apps/web/src/features/game/preparation/SettingsPanel.tsx)、[AI 主持公开配置](../../../apps/web/src/features/game/preparation/PublicSetupPanel.tsx)、[成员管理](../../../apps/web/src/features/game/room/RoomMembersPanel.tsx)、[邀请](../../../apps/web/src/features/game/room/RoomInviteDialog.tsx) |
| 选人、选角与返回 | [圆桌](../../../apps/web/src/features/game/seats/SeatRing.tsx)、[选择控制器](../../../apps/web/src/features/game/selection/useRoomSelection.ts)、[手机选取栏](../../../apps/web/src/features/game/mobile/MobileSelectionDock.tsx)共同维护来源、选中项与焦点 |
| 夜晚和白天能力 | [决策](../../../apps/web/src/features/game/panels/DecisionsPanel.tsx)、[角色](../../../apps/web/src/features/game/panels/MyRolePanel.tsx)、[卡片外壳](../../../apps/web/src/features/game/actions/ActionCardShell.tsx)、[线下队列](../../../apps/web/src/features/single-player/live-storytelling/LiveActionDeck.tsx) |
| 声明、私访、计票 | [公开声明](../../../apps/web/src/features/game/day/PublicClaimModal.tsx)、[私访](../../../apps/web/src/features/game/day/PrivateVisit.tsx)、[提名投票](../../../apps/web/src/features/game/day/VotingPanel.tsx)。需要裁决时回主持队列 |
| 角色与剧本 | [共享目录](../../../apps/web/src/shared/roles/catalog.ts)、[JSON 导入](../../../apps/web/src/features/scripts/scriptJson.ts)、[剧本编辑](../../../apps/web/src/features/scripts/ScriptEditor.tsx)、[房间临时剧本](../../../apps/web/src/features/game/preparation/RoomScriptEditor.tsx) |
| 记录与统计 | [个人主页](../../../apps/web/src/features/account/ProfilePage.tsx)、[我的对局](../../../apps/web/src/features/records/GameArchive.tsx)、[记录传输](../../../apps/web/src/features/records/transport.ts)、[胜率](../../../apps/web/src/features/account/Records.tsx)、[收藏和统计接口](../../../apps/web/src/features/account/recordsTransport.ts) |
| 设置与运营 | [账号设置](../../../apps/web/src/features/account/SettingsPage.tsx)、[模型配置](../../../apps/web/src/features/account/AiSettings.tsx)、[准入](../../../apps/web/src/features/admin/AdmissionPanel.tsx)、[AI 预设](../../../apps/web/src/features/admin/AiPresets.tsx)与[体验额度](../../../apps/web/src/features/admin/AiTrial.tsx) |

## 文字聊天和气泡主题

[ChatPanel](../../../apps/web/src/features/game/panels/ChatPanel.tsx)按房间 ID 与资料 ID 挂载会话。`public`、`direct`、`evil` 分别为大群聊、双方私聊和首日邪恶群组。`chat.history` 补历史，`chat.send` 发消息，`chat.typing` 传输入状态。窄屏在列表与对话之间切换，保留已访问会话与草稿。后台收到新消息不能因为组件仍挂载就记成已读。对端离开可回看历史，停止发送。

**按发送者解析。** 优先使用当前成员的 `bubbleThemeId`，本人消息再看本人资料，最后取发送者资料。读取[主题目录](../../../apps/web/src/features/account/useBubbleThemes.ts)后按 ID 匹配。未选、目录未就绪、主题缺失或游客未加载目录时显示原生气泡。主题可见性受接收端可用数据限制。停用禁止新选，既有引用仍按目录结果处理。

**编辑与保存。** [管理员编辑器](../../../apps/web/src/features/admin/BubbleThemes.tsx)管理素材和预览，账号在[装扮](../../../apps/web/src/features/account/AppearanceSettings.tsx)中选用。`GET /api/bubble-themes` 读目录，`PATCH /api/accounts/me/bubble-theme` 写选择。[账号服务](../../../packages/accounts/src/bubble-themes.ts)与[素材校验](../../../packages/accounts/src/policies/bubble-theme.ts)负责可信尺寸、版本和字段。使用 PNG 或 WebP，透明边可保留。按源图坐标设置上右下左四条切线，每条为非负整数，左右之和严格小于宽，上下之和严格小于高。`scaleBp` 是正整数千分比，文字色用六位十六进制颜色。更换素材需用新尺寸复核原切片。

**显示计算。** [bubbleThemeStyle](../../../apps/web/src/shared/bubbleThemeStyle.ts)将几何写成 CSS 变量，[bubbleArt.css](../../../apps/web/src/shared/bubbleArt.css)用 `border-image` 的 `fill` 和错位绘制遮住接缝。布局边框固定 8px，内边距上右下左依次为 6、12、6、16px。正文 16px，行高 1.62。令每边图案宽 `v = 切片 × 0.5 × scaleBp / 1000`。

- 最小宽 `ceil(max(v左 + v右, 8×2 + 16 + 12 + 16))`，至少 60px。
- 最小高 `ceil(max(v上 + v下, (8 + 6)×2 + 16×1.62))`，至少 54px。
- 预览按原比例。[聊天样式](../../../apps/web/src/features/game/chat/chat.css)在 600px 及以下将图案宽乘 `--bs-fit = .8`，最小尺寸仍取完整装饰下限。长文本保留换行并允许断词。验证一个句点、单字、多行、长 URL、极端切片与两种发送方向。

## 视觉与定位问题

[全局顺序](../../../apps/web/src/styles/app.css)涵盖基础、账号、游戏、字体、共享表面、功能样式、手机规则、分端布局、看板娘、主题和紧凑控件。页面也可随模块加载局部 CSS。先看 [DESIGN.md](../../../DESIGN.md) 的语义变量和[布局分工](../../../apps/web/src/styles/layouts/README.md)，再定位最终命中的选择器。`900px` 及以下切换导航，`600px` 及以下再调整游戏顶栏和阅读密度。站点主题、昼夜、减少动态效果各有独立输入。

[通知](../../../apps/web/src/shared/ui/ToastViewport.tsx)用于短反馈，表单错误、离线和待裁决保留在原位。排查跨页签问题先记房间、身份、阶段、卡 ID、修订和请求 ID，核对连接与最新授权投影，再看是否保留了错误的组件实例。排查记录差异先区分房间日志、[统一档案](../platform/archives.md)、胜率与线下存档。不得把真实凭证或未获准的角色数据附进问题截图。

[平台通信](../platform/CommunicationAndStorytellerDevelopment.md) · [日志](../platform/Logging.md) · [行动卡规范](../../design/ui/action-cards.md) · [实局交互标准](../../design/ui/role-interaction-standard.md)
