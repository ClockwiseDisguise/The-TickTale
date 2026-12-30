# 桌面与窄屏布局

[bootstrap.tsx](../../bootstrap.tsx)引入 [app.css](../app.css)。其中 [mobile.css](../mobile.css)提供通用窄屏控件，[index.css](index.css)按 CSS 视口宽度导入下面九份布局。`width > 900px` 用桌面，`max-width: 900px` 用窄屏。浏览器缩放、旋转和改变窗口都会重新匹配。组件需要同步切换导航或焦点时复用 [useViewportMatch](../../shared/useViewportMatch.ts) 的 `compactViewportQuery`。

手机浏览器开启「电脑版网页」后，可能把 390px 的屏幕按 980px 排版。[phoneViewport.ts](../../shared/phoneViewport.ts) 在主应用和游客说书入口检查触控能力、屏幕和布局视口。确认手机被分配了过宽的视口时，应用只在匹配手机宽度的同源 iframe 内启动一次，原有媒体查询和圆桌测量共用该宽度。旋转只调整尺寸，外层地址随应用同步。浏览器隐藏必要的尺寸信息或禁止嵌入时，沿用原有响应式布局。

| 界面 | 桌面 | 手机及窄屏 |
| --- | --- | --- |
| 登录、注册、验证码 | [desktop/auth.css](desktop/auth.css) | [mobile/auth.css](mobile/auth.css) |
| 大厅、身份选择与页脚 | [desktop/lobby.css](desktop/lobby.css) | [mobile/lobby.css](mobile/lobby.css) |
| 建房、加房、双面板、页签、结算 | [desktop/room.css](desktop/room.css) | [mobile/room.css](mobile/room.css) |
| 座位、标签、计时和圆桌设置 | [desktop/seats.css](desktop/seats.css) | [mobile/seats.css](mobile/seats.css) |
| 聊天导航、会话标题与阅读区 | [desktop/room.css](desktop/room.css) 的并排频道和正文 | [mobile/chat.css](mobile/chat.css) 的对话列表、进入、返回与滑动过渡 |

共享聊天样式见 [chat.css](../../features/game/chat/chat.css)。`app.css` 在分端布局之后还会加载看板娘与浅深主题，再按 `max-width: 900px` 加载 [compact.css](mobile/compact.css) 的页签、按钮与列表密度、[management.css](mobile/management.css) 的设置和管理行、[room-controls.css](mobile/room-controls.css) 的房间控件。排查覆盖时查最终选择器与导入次序。页面尺寸、列数、留白和滚动应归到对应布局，颜色、材质、交互状态和业务权限由共享主题与组件负责。

## 对齐容器和操作

- **外围页面**保留文档滚动，短屏能到页脚和提交按钮。经典大厅的钟盘与卡宽由[局部样式](../../features/lobby/clock-lobby.css)和舞台测量共同决定。勿把登录表单固定在钟盘上。
- **房间**用 `100dvh` 工作区。桌面两栏独立滚动，窄屏只显示底栏选中的逻辑面板。窄屏顶栏、底栏和选择栏分别为 40px、56px 和 52px，600px 及以下分别为 44px、48px 和 44px。顶栏和底栏另计安全区。长桌在底部为选择栏预留空间。
- **座位**由 [SeatRing](../../features/game/seats/SeatRing.tsx) 统一渲染。[seatLayout](../../features/game/seats/seatLayout.ts) 按可用宽高计算圆桌。窄屏未指定偏好时 [seatView](../../features/game/seats/seatView.ts) 从 13 座起使用长桌。偶数局左右两列等分，1 号在右上角。奇数局 1 号在顶部居中，其余座位等分。座号沿右列向下、左列向上顺时针排列。600px 及以下提供圆桌与长桌的快捷切换。选人时保持当前布局。
- **聊天**由 [ChatPanel](../../features/game/panels/ChatPanel.tsx)维护访问过的对话。列表和消息各自滚动，隐藏面不能接收操作或误读消息。手机打开会话再返回，分别保留阅读位置和输入草稿。
- **单设备**的[工作区](../../features/single-player/SimulationWorkspace.tsx)在普通模拟桌面显示左侧身份控制，窄屏收进抽屉。线下说书使用单一主持工作区，没有切换玩家的侧栏。[局部样式](../../features/single-player/single-player.css)负责外围容器。

## 按影响检查

跨 900 / 901px 往返，检查同一局的页签、焦点、聊天草稿和滚动位置。涉及手机再看 359 / 360px、600 / 601px、横屏与软键盘。涉及座位至少比较稀疏圆桌、12 / 13 座切换和 15 座长昵称。确认无横向溢出、重复顶栏或被遮住的提交按钮，恢复桌面后两边都可滚动。

[视觉规范](../../../../../DESIGN.md) · [工作台与权限](../../../../../docs/design/ui/workbench.md) · [前端入口](../../../../../docs/reference/ui/frontend.md)
