# 房间聊天气泡主题（实施要点）

更新于 2026-11-25。状态：**存储层、账户服务、HTTP 路由、管理端页面、个人主页选择器与房间聊天渲染已实施（迁移 0019）**。历史演示位于 `artifacts/bubble-demo/index.html`（未随仓库发布）；几何实现见 [bubbleThemeStyle.ts](../../../../apps/web/src/shared/bubbleThemeStyle.ts)。

## 已拍板

- 用户可选主题，**所有人看到发送者的气泡主题**，基础设施对齐头像框。
- 未选择主题时保留现有原生气泡；两种渲染路径并存。
- 素材的 `width/height` 元数据用于保证**极短消息（如“.”）也能正常显示**：据此计算气泡最小宽高，避免装饰互相覆盖或气泡塌陷；同时用于切片越界校验。
- 素材格式 **PNG 与 WebP 均可**（为控制体积），两者都需建议带透明。
- “裁剪位置”就是 `border-image-slice` 的**四条切线**，不是裁掉透明边。
- 尺寸范围、缩放、渲染边框宽上限等**具体数值需实测定**（桌面/手机真实视口 + 长短消息）。

## 数据模型

独立新表 `bubble_themes`，不复用 `avatar_frames`；图片 URL/版本生成复用 `packages/accounts/src/avatar-url.ts`。

| 字段 | 说明 |
| --- | --- |
| `id` / `name` | 标识与目录名，名称规则同头像框 |
| `image` / `version` | 规范化 Data URL 与内容摘要，URL 随版本变化 |
| `width` / `height` | 源图像素尺寸；服务端解析 PNG IHDR 或 WebP（VP8/VP8L/VP8X）文件头得到 |
| `slice.top/right/bottom/left` | `border-image-slice` 四条切线，源图坐标 |
| `scaleBp` | 渲染缩放，整数千分比（`620` = `0.62`） |
| `textColor` | `#rrggbb`，素材底色不同，文字色也不同 |
| `created_at` / `updated_at` / `disabled_at` | 生命周期；停用仍输出，供已冻结 id 渲染 |

`accounts` 增加可空 `bubble_theme_id`，外键 `ON DELETE SET NULL`。迁移编号接在 `0018` 之后（`0019_neat_joshua_kane`）。

存储层已落地：`bubble_themes` 表与 CHECK、`accounts.bubble_theme_id`、`BubbleThemeRecord` / `BubbleThemeRepository` 端口、内存与 PostgreSQL 双仓库。存储约束只固定格式与切片几何（PNG/WebP、`#rrggbb` 小写、`scaleBp > 0`、`left + right < width`、`top + bottom < height`）；尺寸范围与缩放上下限留待实测，不在 CHECK 里预埋。

账户服务与路由已落地：PNG IHDR / WebP（VP8、VP8L、VP8X，拒绝动图）文件头解析；切片、缩放、文字色校验；`GET /api/bubble-themes` 目录、`GET /api/bubble-themes/:id/:version.(png|webp)` 版本化图片（ETag/304）、`PATCH /api/accounts/me/bubble-theme` 选择，以及管理端增删改查与换图；协议 DTO、错误码、账户内存测试与真实 HTTP 测试同步补齐。

个人主页选择器已落地：「换气泡主题」弹窗读取目录，停用主题禁止选择，选中项经 `PATCH /api/accounts/me/bubble-theme` 保存（`null` 恢复原生气泡）；`UserProfile.bubbleThemeId` 随会话缓存与房间入口一起持久化。选项预览与后续聊天渲染共用 [bubbleThemeStyle.ts](../../../../apps/web/src/shared/bubbleThemeStyle.ts) 的九宫格几何，避免预览参数与真实渲染各写一份。

## 校验

- 气泡素材收 **PNG 或 WebP**，两者都支持透明；动图（GIF、动态 WebP）不收，`border-image` 不会播放动画。
- 宽高在服务端解析文件头获取（PNG IHDR / WebP VP8、VP8L、VP8X）；具体尺寸范围与体积上限沿用头像框的图片规范化入口，数值实测后定。当前先用存储列的 int4 上限（2147483647）兜底：PNG 头声明的宽高与输入的 `scaleBp` 超过即拒绝，避免内存仓库接受而 PostgreSQL 报数值越界。
- 切片非负，`left + right < width`、`top + bottom < height`；缩放后的渲染边框宽设硬上限（防止发送者的素材挤爆接收者手机端），上限实测后定。
- 换图时同时重算宽高；若新尺寸导致切片非法则拒绝，或要求换图与元数据一次提交。
- 错误码沿用头像框风格：`bubble-theme-not-found`、`bubble-theme-disabled`、`invalid-bubble-theme`。

## 下发链路

**聊天消息 payload 不加字段。** 主题 id 走两条现成通道：

1. 房间成员投影：入房时冻结，仿 [create-application.ts](../../../../apps/server/src/application/create-application.ts) 的 `avatarFrameId`；DTO 加在 [room.ts](../../../../packages/protocol/src/dto/room.ts) 旁。
2. 已离开成员：经 `useChatProfiles` 读取公开资料，公开资料投影加 `bubbleThemeId`（[account.ts](../../../../packages/protocol/src/dto/account.ts) 旁）。

渲染解析顺序与 [ChatPanel.tsx](../../../../apps/web/src/features/game/panels/ChatPanel.tsx) 现有头像框逻辑一致：房间成员 → 自己 → 已离开成员的公开资料。目录接口与图片接口仿头像框的 [accounts.ts](../../../../apps/server/src/interfaces/http/routes/accounts.ts)，管理端 CRUD 仿 [admin.ts](../../../../apps/server/src/interfaces/http/routes/admin.ts)。

## 渲染契约

- 主题存在时给消息 `<p>`（[ChatPanel.tsx](../../../../apps/web/src/features/game/panels/ChatPanel.tsx)）加 `chat-bubble bubble-art` 类，正文包进 `<span class="bubble-art__text">`，几何走 [bubbleThemeChatStyle](../../../../apps/web/src/shared/bubbleThemeStyle.ts) 生成的 inline 样式，图案由 [bubbleArt.css](../../../../apps/web/src/shared/bubbleArt.css) 画。几何、底色透明与圆角清零都走 inline，天然压过 [game.css](../../../../apps/web/src/features/game/game.css)、[atmosphere.css](../../../../apps/web/src/styles/atmosphere.css)、[game-sky.css](../../../../apps/web/src/features/game/room/game-sky.css) 的旧气泡规则。
- 图案只在 CSS 里写一份：`bubbleThemeStyle` 把素材地址、`border-image-slice`、四边图案宽与布局边框宽写成 `--bt-src` / `--bt-slice` / `--bt-width` / `--bt-border`，`.bubble-art` 与它的 `::before` 各用这组变量画一遍。`::before` 整体内缩 `.5px`，用一份错位的同款图案盖住切片交界：小数 DPR（Windows 125%/150%）下 `border-image` 各切片分别栅格化，交界处抗锯齿会漏出 1 设备像素的背景，表现为气泡中央的十字切线。预览与聊天共用这一套，使用方必须同时挂 `bubble-art` 并包正文（否则定位层会盖住文字）。
- **未选主题、素材已删除或目录里找不到时，保留现有方块气泡**。两条路径并存，不要删除旧样式。
- 最小尺寸：`min-width = max(左/右渲染装饰宽之和, 2 × 布局边框宽 + 左内边距 + 右内边距 + 最小正文宽)`，`min-height = max(上/下渲染装饰宽之和, 2 × (布局边框宽 + 上下内边距) + 行高)`；正文更长时由内容自然撑开。九宫格左右/上下装饰不被压扁是硬下限，不再额外叠加正文留白。预览与聊天共用 `bubbleThemeGeometry`。
- 窄屏保护：`border-image-width` 写成 `calc(…px * var(--bs-fit))`，`.chat-bubble` 默认 `--bs-fit: 1`，`@media (max-width: 600px)` 下调到 `0.8`，避免大装饰在手机上挤掉正文。断点与比例是初值，待实测回填。
- 素材目录经 [useBubbleThemes](../../../../apps/web/src/features/account/useBubbleThemes.ts) 在会话内缓存，并在 GameRoom 挂载时预取，避免聊天首开「先方块、后变高」的滚动跳动。已离开成员的主题 id 经 `useChatProfiles` 的公开资料读取。
- `border-image` 无法用 CSS 变量染色：夜间 `data-sky` 下白色气泡不随主题变化，只能靠素材变体，或接受现状。

## 管理端

头像框页（[AvatarFrames.tsx](../../../../apps/web/src/features/admin/AvatarFrames.tsx)）只有名称与图片；气泡主题页额外需要：

1. 上传后显示服务端返回的真实宽高。
2. 四条切片、缩放、文字色输入。
3. 实时九宫格预览：用 `border-image` 渲染几档长短文本，并画出切线位置。这是管理员自检「裁剪是否填对」的唯一手段。
4. 派生值提示：左装饰宽 / 右装饰宽 / 可拉伸区宽，以及缩放后的最小气泡尺寸。

管理端预览按 历史 bubble-demo 的实现（未随仓库发布） 映射，当前试看一组固定边距的常量：布局 `border-width` 8px、内边距上 6px / 右 12px / 下 6px / 左 16px（左侧留宽给尾巴图案），均不随缩放变化；只有 `border-image-width` 按切片的 0.5 倍 × 缩放。正文 16px / 1.62 行高。最小宽高取「左右/上下渲染装饰宽之和」与「一行正文所需尺寸」的较大值，最小正文宽按 1em（16px）估算。新建主题默认缩放 `1`，即按素材原始像素渲染；调小可让装饰变窄。demo 自身 `min-width` 里的 66px 余量是给那套素材手工调的，不随素材通用。客户端渲染落地后应与「待实测」回填的数值统一。

上下留白由素材墨迹分布决定：切线与内边距上下对称时，若素材头部贴近上缘、脚部离下缘较远，压缩后仍会显得下边距更宽，这不是预览的边距计算错误。

## demo 遗留问题（移植前处理）

- 切片参数自相矛盾：CSS 是 `90 62 47 124 fill`（历史 `index.html:210`），说明文字是 `50/62/40/112`（历史 `index.html:528`）。
- 左右装饰贯穿整个高度，多行长消息会纵向拉伸（历史 demo 自述 `index.html:551`）；聊天上限 300 码点必然触发。
- demo 头像 54px，工程默认 32px；缩放 `0.62` 与 `min-width` 均绑定这套 325×150 素材，不能照搬。
- 「我方」变体只差中心填充色（`#fff` vs `#e6f3fa`），深色背景下辨识度弱。

## 待实测

1. 素材尺寸范围与体积上限。
2. 默认缩放、最小缩放，以及桌面/手机上的渲染边框宽上限。
3. 最小气泡宽高的具体公式取值（用极短消息实测）。
4. 窄屏 `--bs-fit` 的触发断点与下调比例。

实现时先按可运行区间落地，用真实素材和真实视口测出上述数值后回填本文与常量。

## 成本

约 5–7 人日，跨 `protocol` / `persistence` / `accounts` / `server` / `web`；无历史数据迁移，只加新表与可空列。顺序建议：迁移与协议 → 账户服务与路由 → 管理端（含预览）→ 客户端选择器与渲染 → 截图回归。