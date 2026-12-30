# The TickTale Web

React、TypeScript 与 Vite 构建的中文血染钟楼浏览器应用。提供账号和游客入口、两种大厅、联机对局、单人模拟、线下说书、好友、百科、剧本工坊、复盘和管理页面。浏览器负责操作与展示，规则、身份授权、快照和正式记录由主服务提供。

[用户指南](../../docs/guides/user-guide.md) · [前端路由与组件](../../docs/reference/ui/frontend.md) · [工作台](../../docs/design/ui/workbench.md) · [视觉规范](../../DESIGN.md) · [运行与部署](../../docs/guides/operations/Runtime.md)

## 本地启动

在仓库根目录使用 Node.js 22.12 或更高版本与 pnpm 10.8.1。首次使用安装依赖，按终端提示为本地账号设置密码。下面的账号资料可自行替换。

```sh
pnpm install --frozen-lockfile
pnpm account:create --username keeper --email keeper@example.com --display-name "说书人"
pnpm dev
```

已有账号可直接 `pnpm dev`。默认本地注册关闭，没有内置密码。默认 PGlite 数据位于 `.data/ticktale`，使用账号命令前先停掉占用同一数据库的服务。联机游客也能试真人房，临时线下体验可打开 `/storyteller/`。

- `pnpm dev` 在存在时读取 `apps/server/.env`，一起启动 Web 和主服务。要分别调试可用两个终端运行 `pnpm dev:server` 与 `pnpm dev:web`。需要语音环境时参照[公共与私聊语音](../../docs/guides/operations/PublicVoice.md)使用 `pnpm dev:voice`。
- 访问 `http://127.0.0.1:5173/`。[Vite](vite.config.ts)固定开发端口 5173，代理 `/api` 和 `/ws` 到本机 8787。登录、房间和模拟都依赖主服务。浏览器仅访问当前来源，避免在本机调试时混用主机名导致 Cookie 不一致。
- 静态资源来自仓库根 [public](../../public/)。[生产构建](vite.config.ts)同时以 ES2022 和 Safari 15.6 为目标，输出 `apps/web/dist`。入口包括[主应用](index.html)、[游客说书](storyteller/index.html)、[百科阅读](wiki-reading.html)和[大厅预览](clock-lobby-preview.html)。部署要提供这些实际文件，哈希导航在浏览器内处理。代理同源 API、`/ws` 和 `/ws/voice` 的升级请求，语音媒体通道按部署指南另行配置。

## 从页面找到代码

| 范围 | 读代码的起点 |
| --- | --- |
| 引导与路由 | [main.tsx](src/main.tsx) 安装主题和动效偏好，[bootstrap.tsx](src/bootstrap.tsx) 加载 [app.css](src/styles/app.css)，[App](src/app/App.tsx) 切换账号、房间与模拟，[AccountLobby](src/app/shell/AccountLobby.tsx) 处理登录和大厅页面 |
| 账号、邀请、房间 | [账号 HTTP](src/features/account/remoteTransport.ts)、[会话](src/shared/sessionApi.ts)、[房间 HTTP](src/features/lobby/roomsApi.ts)、[房间邀请](src/features/lobby/RoomInvitation.tsx) |
| 传输与工作台 | [network](src/shared/network.ts)、[适配器](src/features/game/adapter/createRemoteAdapter.ts)、[GameRoom](src/features/game/GameRoom.tsx)、[房间布局](src/features/game/room/RoomWorkspaceLayout.tsx) |
| 选择与行动 | [座位](src/features/game/seats/)、[选择](src/features/game/selection/)、[准备](src/features/game/preparation/)、[行动卡](src/features/game/actions/)、[夜间](src/features/game/night/)、[白天](src/features/game/day/)、[日志](src/features/game/journal/) |
| 单设备工作区 | [账号入口](src/features/single-player/SinglePlayerPage.tsx)、[模拟会话](src/features/single-player/session.ts)、[现场代录和交接](src/features/single-player/live-storytelling/)、[独立游客入口](src/storyteller.tsx) |
| 共享资料 | [角色目录与图标](src/shared/roles/)、[剧本工坊](src/features/scripts/)、[百科](src/features/wiki/)、[记录](src/features/records/) |
| 页面与后台 | [个人主页](src/features/account/ProfilePage.tsx)、[设置](src/features/account/SettingsPage.tsx)、[好友](src/features/friends/FriendsPage.tsx)、[后台分类](src/features/admin/AdminNavigation.tsx) |

[包清单](package.json)中 `@ticktale/protocol` 提供请求、响应和事件契约。Web 也直接使用 `@ticktale/core`、`@ticktale/content`、`@ticktale/characters` 导出的共享常量、资料和文案。改动前区分浏览器可用的导出与服务端执行路径。不能用本地目录或测试快照生成对局真相。

## 账号与准入

[登录和注册](src/features/account/AuthForms.tsx)读取 `/api/config`。`captchaEnabled` 同时控制两种表单，启用时从 `/api/auth/captcha` 取得挑战，关闭时省略验证码字段。`admissionPlugins` 为空则注册未开放，多种方式按插件的 `fields` 展示。`#register?code=:code` 可预填已启用的邀请码插件。注册成功转登录，认证以 Cookie 和 `GET /api/auth/me` 为准。标签页缓存只能协助导航。

设置、百科与后台支持分类深链。首次会话检查、登录失效、换号和其他标签页退出时复核授权。`#admin` 需要管理员身份，服务端逐请求复核权限。后台按账号保留当前标签页内的浏览筛选、翻页和已打开项目标识，恢复后重新读取内容。不要缓存密钥或密码。

- [注册准入](src/features/admin/AdmissionPanel.tsx)从插件行进入邀请码管理，可生成限次、限时或永久码并撤销。同一面板切换列表和管理视图。服务端启用方式见[准入配置](../../docs/guides/operations/RegistrationAdmission.md)。
- 账号和房间管理支持查找、筛选及受权限限制的变更。授予角色走 `pnpm account:role`。后台还提供对局记录、游客统计、语音、头像框、气泡、卡背、AI 日志、模型预设、体验额度和服务器状态。仅在获授权的管理页面查看调用详情，截图与排障材料要去除私密内容。

## 大厅、联机和单设备

`#lobby` 默认进入经典[时钟大厅](../../docs/reference/ui/clock-lobby.md)。在「设置 → 显示」选择默认大厅，`#lobby-2d` 与 `#lobby-3d` 只指定本次视图。星空大厅缺少 WebGL 2 或场景加载失败时可使用列表。游客联机直接进入建房和加房流程。

1. 「联机对局」打开创建或加入。创建时房间密钥**选填**，手动加入使用六位数字房号，有密钥才需验证。普通链接沿用当前准入要求，免密链接可以转发，指定好友的有效邀请可直接接受。密钥错误等候时间由服务端返回。联机游客连续 24 小时无活动后失效。
2. 房主初始兼任真人说书人。准备期可转交主持、交给 AI 主持、安排真人和添加 AI 玩家。公开 `setup` 与授权 `configuration` 分开读取。真人主持先核对并分发，再处理发牌选择和首夜。AI 主持由房主完成开场检查后启动。
3. 联机 WebSocket 使用 [PROTOCOL_VERSION](../../packages/protocol/src/version.ts) **19**。建连和重连用 `session.get` 恢复。带序列事件按协议确认，`operation.failed` 无序列，按请求 ID 去重并补读快照。`room.removed` 清理房间，账号是否可用另行检查。刷新无法重建已关闭或服务重启丢失的内存房间。
4. 文字频道有 `public`、`direct`、`evil`，分别按房间、对话双方、首日邪恶群成员和说书人授权。[语音](src/features/game/voice/VoiceRoom.tsx)有公聊和同桌已入座真人之间的一对一私聊。挂断、静音与暂停本房语音不改变文字频道和游戏连接。
5. [单人模拟](../../docs/guides/gameplay/simulator.md) 使用 `manual`，一个账号按虚拟身份切换和操作。[线下说书](../../docs/guides/gameplay/live-storytelling.md) 使用 `live-storytelling`，一台设备由主持代录，临时展示和解锁单独授权。二者复用工作台，经 `/api/single-player` 服务执行。账号支持多份线下存档，游客独立入口只能临时恢复一局，连续一小时无活动后失效。

## 设置、好友与记录

**模型配置**位于 `#settings/ai`。[AiSettings](src/features/account/AiSettings.tsx)已接入 `/api/accounts/me/ai-settings` 的读取、保存、清除，以及 `/mode` 来源切换和 `/test` 连通性检测。账号可选平台免费体验或个人模型，来源之间不会自动切换。个人配置最多 5 条，默认主模型失败后按顺序尝试备用。编辑时区分保留已存密钥与必须重填的情况，页面不回显明文。服务端未启用、预设失效、体验额度耗尽与模型不可达分别提示。

[后台预设](src/features/admin/AiPresets.tsx)维护服务地址与能力声明，变更地址后引用旧修订的密钥需重填。AI 说书人取选择时账号配置，AI 玩家取开局时房主配置。模型服务会收到相应角色和行动资料。运行条件见[运行指南](../../docs/guides/operations/Runtime.md)。

**好友与资料**使用真实接口。`#friends` 提供搜索、备注、申请、好友管理与对局邀请，头像菜单提示待处理项。列表刷新和并发处理见[好友说明](../../docs/reference/ui/friends.md)。头像、头像框、气泡主题和卡背随账号保存。聊天按发送者读取主题，缺少可用主题时用原生气泡。

**记录与胜率**分别读取。[GameArchive](src/features/records/GameArchive.tsx)通过 `/api/games` 读取本人对局，后台使用 `/api/admin/games`。支持按来源、阵容、主持和状态等筛选，查看参与者、事件与公开聊天。最近 20 场符合战绩资格的对局可新增收藏，收藏上限 20 场。独立档案的可查范围与收藏窗口分开。

[胜率统计](src/features/account/Records.tsx)按已结算且合格的全真人玩家正式对局计算。AI 主持本身不排除统计，AI 玩家、游客局与模拟类对局不计。外部访问遵守所有人、仅好友或仅自己设置。含游客的档案仅管理员可看，结束后保留 90 天。详见[档案与保留策略](../../docs/reference/platform/archives.md)。

## 样式、动效与看板娘

[分端布局](src/styles/layouts/README.md)按 900px 分界。桌面房间双栏独立滚动，窄屏底栏切换，聊天另有列表和对话导航。窄屏默认 13 座起使用长桌，选人时保持当前布局。共享窄屏顶栏正文 40px，600px 及以下游戏界面 44px，另加顶部安全区。底栏、选择控件和键盘独立留位。

「设置 → 显示」的界面主题、默认大厅、减少动态效果和看板娘存在当前浏览器。`ticktale.theme` 默认跟随系统，`ticktale.lobby.view` 默认 `2d`。`ticktale.reduce-motion` 或系统任一开启减少动态效果时，[统一判断](src/shared/motionPreference.ts)生效。[全局通知](src/shared/ui/ToastViewport.tsx)按调用显示，持续错误仍须在相应区域可见。

[看板娘](src/features/live2d/MascotLayer.tsx)默认关闭，可选仅对局或全局。`ticktale.live2d.mode`、`ticktale.live2d.model`、`ticktale.live2d.layout` 分别保存模式、模型与共用位置尺寸。三套[模型](src/features/live2d/models.ts)按画布比例显示，支持拖动、缩放与越界回收。减少动态效果时不挂载。静态资源在 [public/live2d](../../public/live2d/)，运行时静音。

维护模型时才需本地源素材 `resources/live2d/<id>`。用 `python scripts/live2d/prepare-mascot.py 2` 单独生成模型 2，省略编号会重新生成全部。检查 [l2d 补丁](../../patches/l2d@2.1.1.patch)对仅含表情分组的处理，运行 `pnpm check:live2d`，再核对资源请求、动作和缩放。

## 按改动验证

兼容 iOS 15.6 时要检查生产构建产物。Vite 会转换类静态块、嵌套样式等语法，浏览器 API 和运行时拼接的正则仍需单独核对。窄屏布局在不支持容器查询时也要能操作。主题使用的 `color-mix(in srgb, …)` 由 [PostCSS](postcss.config.mjs) 提供近似配色，调整混色写法时请同时核对浅色和深色主题。

在根目录选用所需命令。组件测试使用 [fixtures](test/fixtures/) 中的显式 DTO 和投影，规则结算、真实多身份通信和持久化还要看对应服务端与领域测试。

| 目标 | 命令 |
| --- | --- |
| Web 类型 | `pnpm --filter @ticktale/web typecheck` |
| 相关测试目录，例如房间 | `pnpm --filter @ticktale/web exec vitest run test/game` |
| Web 全部或按层 | `pnpm test:web`，也可用 `pnpm --filter @ticktale/web test:fast` 或 `pnpm --filter @ticktale/web test:slow` |
| Web 构建 | `pnpm --filter @ticktale/web build` 先检查类型，再执行 Vite 构建 |
| 根构建 | `pnpm build` 先校验百科清单，再构建 Web |
| 单独预览百科 | 依次运行 `pnpm --filter @ticktale/web wiki:local:build` 和 `pnpm --filter @ticktale/web wiki:local:preview`，使用独立的 `.data/wiki-preview` |

涉及交互时按影响检查键盘返回、900 / 901px 切换、长昵称、弱动效、重连、换号与私密信息边界。独立预览页用于检查展示，联机鉴权与回执要连接主服务核对。
