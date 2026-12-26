---
name: The TickTale
description: 中文血染钟楼的时钟大厅与双面板工作台
colors:
  light-ground: "#eee9d8"
  light-sheet: "#ece6cf"
  light-raised: "#fbf6e7"
  light-ink: "#322e29"
  light-metal: "#84582b"
  light-cta: "#8d3e2a"
  dark-ground: "#20262a"
  dark-sheet: "#292f33"
  dark-raised: "#364249"
  dark-ink: "#ffffff"
  dark-metal: "#d9b780"
  dark-cta: "#dfbd87"
  clock-bg: "#111e27"
  clock-paper: "#fff8e6"
  clock-accent: "#f6d789"
typography:
  display:
    fontFamily: "'TickTale Display', 'Songti SC', 'SimSun', serif"
    fontWeight: 900
  brand:
    fontFamily: "Dumbledor, 'TickTale Display', 'Songti SC', 'SimSun', serif"
    fontSize: "1.5rem"
    fontWeight: 400
  body:
    fontFamily: "'TickTale Text', 'Songti SC', 'SimSun', serif"
    fontSize: "16px"
    lineHeight: 1.75
  label:
    fontFamily: "'TickTale Text', 'Songti SC', 'SimSun', serif"
    fontSize: ".9375rem"
    fontWeight: 500
rounded:
  field: "4px"
  button: "4px"
  menu: "6px"
  panel: "8px"
  modal: "12px"
spacing:
  compact: "8px"
  small: "12px"
  regular: "16px"
  section: "20px"
  panel: "24px"
components:
  field:
    rounded: "{rounded.field}"
    padding: ".65rem .8rem"
  button-primary:
    rounded: "{rounded.button}"
    padding: ".65rem 1.15rem"
  panel:
    rounded: "{rounded.panel}"
  modal:
    rounded: "{rounded.modal}"
---

# The TickTale 视觉规范

## 1. 产品视觉方向

在大厅让人看清故事从哪里开始，在房间让人一眼找到座位、当前问题和下一步。钟盘、纸张、金属刻度、角色令牌与本地宋体组成共同识别。大幅插画留给大厅与阶段场景，正文和操作区使用稳定、清晰的表面。长时间主持时，翻阅旧卡不会使当前待办失去位置。

沿用共享控件和桌面工作台的既有层级。窄屏独立保留单屏工作台、底栏、选取栏和对话导航。动效统一尊重系统与站内减少动态效果偏好。页面变化不应重建业务面板、清掉输入或改变答题顺序。

[产品场景](PRODUCT.md)确定使用者和边界。[全局样式入口](apps/web/src/styles/app.css)确定层叠顺序。页首数据列基础主题值和通用规格。落到具体页面时优先使用语义变量，并检查主题、页面、控件状态与视口共同作用后的计算样式。

## 2. 颜色及语义

[主题偏好](apps/web/src/shared/theme.ts)默认跟随系统，可选浅色或深色。根节点 `data-theme` 为解析后的 `light` 或 `dark`，浏览器栏颜色取 `--frame`。[浅色和共享映射](apps/web/src/styles/themes/shared.css)与[深色规则](apps/web/src/styles/themes/dark.css)在基础样式之后加载。

| 用途 | CSS 变量 | 浅色基础值 | 深色基础值 |
| --- | --- | --- | --- |
| 大背景 | `--ground` | `#eee9d8` | `#20262a` |
| 内容面与上层面 | `--sheet` / `--raised` | `#ece6cf` / `#fbf6e7` | `#292f33` / `#364249` |
| 主文、次文、辅助 | `--ink1` / `--ink2` / `--ink3` | `#322e29` / `#5d5241` / `#695e4d` | `#fff` / `#fffdf6` / `#f2f3ef` |
| 细分隔与轮廓 | `--tone-line` / `--stroke` | `#c9bfa4` / `#a4997b` | `#5d6d75` / `#8799a2` |
| 金属与高亮 | `--metal` / `--hot` | `#84582b` / `#784323` | `#d9b780` / `#fff1bf` |
| 主操作底与文字 | `--cta` / `--on-cta` | `#8d3e2a` / `#fff9ea` | `#dfbd87` / `#32291e` |
| 链接、成功、危险 | `--link` / `--jade` / `--red` | `#295573` / `#236250` / `#97382b` | `#c9efff` / `#bcffe6` / `#ffe0b9` |
| 顶栏底与文字 | `--frame` / `--frame-ink` | `#2b343c` / `#faf2e0` | `#fff4cf` / `#2e241c` |

组件优先用 `--text`、`--muted`、`--line`、`--success`、`--warning`、`--danger` 等映射。深色主按钮还会按局部 `--button-gold`、`--button-hover` 与 `--button-ink` 重映射。行动卡使用 `--action-*`，大厅使用 `--clock-*`。不能把基础色表直接写进业务组件。

角色类型用 `--faction-townsfolk`、`--faction-outsider`、`--faction-minion`、`--faction-demon` 搭配图标或名称。危险操作必须写出对象和后果。高亮、票权和生死要有文字、轮廓或标记，避免仅靠红绿区分。

游戏 `data-phase` 表示所展示阶段，`data-sky` 驱动[场景](apps/web/src/features/game/room/game-sky.css)。站点主题不会推进昼夜。对话框可随房间昼夜取色，显式 `data-period` 优先。要分别检查浅色界面夜局、深色界面白天和跨阶段回看。

## 3. 字体、字号与层级

- [本地字库](public/fonts/README.md)按字符范围加载。`TickTale Display` 900 用于页面主标题，`TickTale Text` 400 承担长文，500 用于标签、页签和强调。少见字依次回退 Songti SC、SimSun 和衬线字体。英文品牌 Dumbledor 400，桌面字标 1.5rem。
- [基础样式](apps/web/src/styles/base.css)根字号 16px、基础行高 1.75。共享按钮字号 .9375rem，字段提示和错误 .8125rem、行高 1.6，弹窗正文段落行高 1.8。游戏内小标题多用正文 500，保留主标题与卡内问题之间的差别。
- 600px 及以下另加载 Text 300。正文默认 .875rem，游戏、账号内容、大厅和弹窗阅读行高 1.55，表单文字保持 16px。控件常用 400，选中页签和关键按钮用 500。深色主题对阅读文字另有 400 的覆盖。
- 房号、倒计时、票数与统计使用等宽数字。名称过长可省略，但要能确认完整对象与座号。规则、错误和收件正文应换行，不能因单行截断丢掉否定词或范围。

## 4. 间距、边框、阴影和材质

从 8px 的紧密关系、12px 的同组间距、16px 的常用留白到 20 至 24px 的分区距离，按内容层级选取。手机正文侧距变量为 `clamp(12px, 4.1vw, 16px)`。列表用行距与细分隔组织，减少多层嵌套边框。

[共享表面](apps/web/src/styles/atmosphere.css)为常规按钮和文本框设 4px 圆角，账号菜单 6px，普通面板 8px，弹窗 12px，弹窗内按钮 6px。主题与局部卡片另有覆盖。圆形只留给角色、头像、刻度与明确的状态控件。

主面板通过底色与 1px 细线分层。悬浮菜单、弹窗和可点击座位才强调高度。共享菜单阴影 `0 18px 45px #06172270`，弹窗阴影 `0 22px 70px #050b1480`，主题可再调色。场景纹理避开正文，装饰层不拦截指针、焦点或读屏。

## 5. 按钮、输入框、提示与浮层

| 对象 | 操作规范 |
| --- | --- |
| 主操作 | 直接写结果，如「确认分发」「提交选择」。同一任务只突出一个下一步，处理中保留位置并防重复 |
| 次操作与取消 | 次按钮用较浅表面，弱操作可用描边或文字。清空、重开、解散等提供对象、影响和取消路径 |
| 输入 | 有持久标签、格式提示和就地错误。密钥显隐、清除、复制各有独立名称。普通文本框基础最小高 44px |
| 紧凑控件 | 基础按钮最小高 42px，窄屏通用变量 36px。紧凑列表内可为 32px，主要或危险动作与同排控件按所在布局对齐。不能用视觉高度代替实际可点区域检查 |
| 图标与提示 | 纯图标操作提供可访问名称。重要条件在触控与键盘下同样可读。键盘焦点用清楚的轮廓，活动页签与悬停态区分 |
| 弹窗 | [Modal](apps/web/src/shared/ui/Modal.tsx)使用原生 `dialog.showModal()`，标题关联对话框。按 `dismissible` 处理取消，关闭后尽量把焦点还给仍在文档中的触发器 |

普通弹窗基础宽度 `min(580px, calc(100% - 32px))`，600px 及以下左右共留 16px，最大高度扣除 24px 和上下安全区。长正文可以滚动，确认与取消可达。键盘弹起后检查错误提示、密码显隐与提交按钮。

## 6. 桌面和手机布局

[分端入口](apps/web/src/styles/layouts/index.css)以 CSS 视口宽度分流。账号和资料页跟随文档滚动，房间使用 `100dvh`，保留面板内滚动和固定操作位置。全局主题之后还有窄屏密度和管理控件样式，详见[布局说明](apps/web/src/styles/layouts/README.md)。

| 部位 | 规则 |
| --- | --- |
| 大于 900px | 共享顶栏高 60px，水平内边距 32px，品牌图标 32px。房间双面板同屏，常规列为 `minmax(0, 1.42fr) minmax(390px, 1fr)`，间隔 20px |
| 901 至 1150px / 至少 1500px | 左栏分别为 1.2fr / 1.5fr，右栏最小宽 370px / 450px。较窄桌面列距 18px |
| 900px 及以下 | [共享顶栏](apps/web/src/styles/mobile.css)正文默认 **40px**，另加 `--mobile-header-inset`。普通浏览器该值默认 0，独立或全屏显示时读取 `safe-area-inset-top` |
| 600px 及以下的游戏界面 | [房间布局](apps/web/src/styles/layouts/mobile/room.css)单独把 `.game-app` 顶栏正文改为 **44px**，另加同一顶部安全区。外围页面仍用共享值 |
| 窄屏房间底部 | **底部导航**高 56px 加底部安全区。选取栏预留 52px，连接提示随底栏和选取栏上移。聊天键盘打开时给输入与发送让位 |

普通模拟桌面另有 248px 身份栏，窄屏转入抽屉。线下说书没有玩家身份栏。横竖屏切换不叠加第二条顶栏。内容层用 `min-width: 0` 与 `min-height: 0` 保证长名称和滚动区不会撑破网格。

## 7. 时钟大厅及页面局部设计

**经典大厅。** 以欢迎语「钟声浸染鲜红，故事开场」、当前入口卡和指针构成阅读顺序。桌面钟盘在右，窄屏移到内容后。卡宽取桌面内容区的 70%，上限 490px。600px 及以下卡宽 `clamp(min(248px, 84vw), 73vw, 360px)`。相邻卡只做预览，点按、箭头、滑动和文字页签驱动同一连续位置。主按钮进入功能。详见[钟盘几何与导航](docs/reference/ui/clock-lobby.md)。

**其他入口。** 登录与注册复用钟盘氛围，长表单保持可滚动。星空大厅保留文字列表与返回经典大厅入口。账号、好友、设置和后台用明确的页标题与当前分类，筛选和页码在浏览详情时能找回。好友备注与原昵称可辨。百科正文优先阅读宽度，工坊优先选择计数与校验反馈。

**聊天。** 桌面频道与正文同屏，窄屏在对话列表与当前对话间往返。消息按发送者主题呈现，未选或查不到主题时保留原生气泡。源图左右、上下切片之和分别严格小于宽、高。即使只有一个句点，也要给装饰与文字留足空间。基础最小宽 60px、高 54px，若相对两边装饰总宽或总高更大则向上取整扩展。长链接允许断行。见[气泡算法](apps/web/src/shared/bubbleThemeStyle.ts)和[前端参考](docs/reference/ui/frontend.md)。

## 8. 对局工作台与行动卡

**左栏定位，右栏操作。** 桌面左侧是对局状态、房间管理与剧本，右侧按身份提供决策或角色、投票、聊天、日志与设置。手机底栏切换同一任务。待办、未读、选中和已提交分别表达。圆桌选人、剧本选角后回原卡，恢复选择、焦点与滚动。声明、私访和群体选择进入相应决策，票序留在提名投票。参见[工作台](docs/design/ui/workbench.md)。

**座位。** [圆桌算法](apps/web/src/features/game/seats/seatLayout.ts)从顶部 1 号顺时针等角排布，按实际容器给姓名、角色与座号留空。宽度小于 440px 的容器从 88px 上限试排，其他容器按人数从 116 / 104 / 88 / 80px 试排，空间不足再缩小。空座、本人、可选、已选、死亡与正在计票不能共用一个标记。认知小图标与主图标各自定尺寸。

窄屏无手选偏好时从 13 座起默认列表，四列，359px 及以下三列。600px 及以下另有快捷切换。选人期间回到圆桌。列表仍显示座号、提名关系和公开票态，不能通过图标、图片地址或辅助文字泄露隐藏角色。

**行动卡。** [基础卡面](apps/web/src/features/game/actions/action-cards.css)按身份与来源、问题、选择、效果、提交组织。标准五行基准为 58px、3rem、236px、88px、44px，间隔 12px，内边距 16px 24px。玩家卡省去独立效果行。无提示、合并选择或无页脚时按卡型重新排布。

桌面普通联机标准卡的选择区可随可用空间增至 368px。900px 及以下内边距改为 14px 18px。600px 及以下标题 48px、选择区 208px、效果区 64px、内边距 12px。此时若高度不超过 760px，选择区用 `clamp(132px, 100svh - 514px, 208px)`，效果区 44px。长提示、候选和送达记录各有可读空间，短屏不能吞掉确认按钮。具体状态与拆合规则见[行动卡](docs/design/ui/action-cards.md)。

**私密展示。** 本席认知、真实裁决和公开结果用明确名称分开。线下递屏时先遮住全部主持内容，只给指定收件人展示获准的信息。退出展示后仍须遮住主持面，解锁再继续。禁止用低透明度保留可辨认的底层真相。

## 9. 通知、加载、错误与交互反馈

- 路由和面板加载使用[加载指示](apps/web/src/shared/ui/LoadingDots.tsx)并说清正在读取的对象。局部刷新保留已可读的数据，区分空结果、权限不足、连接中断与加载失败。
- [App](apps/web/src/app/App.tsx)和[独立说书页](apps/web/src/storyteller.tsx)各挂一个 [ToastViewport](apps/web/src/shared/ui/ToastViewport.tsx)。只有调用 `notify` 才显示，例如账号创建、好友操作、收藏结果或复制房号失败。表单错误与持续离线要留在原位置，操作按钮可就地显示成功。
- [队列](apps/web/src/shared/ui/useToast.ts)跨路由保留，最多三条，重复内容合并并保留较高严重性。普通和成功提示从 2 秒起，错误从 3 秒起，超过 50 个字符每字加 30ms，上限 4 秒。页面隐藏暂停。顶部居中，常规距安全区 18px，600px 及以下 12px，宽度上限 440px。弹窗打开时通知附到当前弹窗，错误用 `alert`，其余用 `status`。
- 已受理与已完成分别显示。连接断开、待裁定、票序暂停和提交失败提供原因与回到当前任务的路径。通知里避免写入私密身份、未送达结果、密钥或邀请凭证。
- [动效偏好](apps/web/src/shared/motionPreference.ts)合并站内开关与系统设置。任一要求减少动态效果时，保留选中态、进度和文字反馈，缩减转场、轮播和阶段动画，停用看板娘。业务提交与焦点恢复不能依赖动画完成。

## 10. 素材来源和视觉验证

优先复用仓库受控素材。[素材台账](.impeccable/asset-provenance.json)记录路径、来源和已知限制，[海报侧录](public/art/clocktower-poster.webp.json)、[时钟图层说明](public/clock-lobby/README.md)与[字体说明](public/fonts/README.md)分别记录制作、提供方式和字体许可。来源未知时保留未知，不能由仓库收录推断额外授权。替换时记录实际来源、版本、处理方式和使用范围。

角色优先使用[角色图](public/char-avatar/)与[剧本图](public/script-icon/)。[RoleIcon](apps/web/src/shared/roles/RoleIcon.tsx)用定制 SVG 问号表示未知角色，已知角色图加载失败时显示名称首字。[行动图标](apps/web/src/features/game/night/ActionIcon.tsx)为邪恶互认、爪牙与恶魔认识对方、邪恶阵营提示复用[红色面具](public/grimoire/evil.png)，[来源记录](public/grimoire/evil.png.json)随图保存。根据授权和卡片语义选择图标，不借用另一角色的图代替缺图。纯装饰没有额外播报，交互节点须有可理解的名称。

按变更挑选验证场景，记录实际设备或视口、主题、身份、阶段与结果。[实机手册](docs/submission/03-用户手册与部署指南.md)可帮助定位场景。

| 变更 | 重点观察 |
| --- | --- |
| 导航与布局 | 320px 短屏，359 / 360、600 / 601、900 / 901px 边界，宽桌面和横屏。检查页脚、折行、键盘、安全区与独立滚动 |
| 座位与卡片 | 5、12、13、15 座，长昵称、多目标、死亡票、选人返回、最后一次夜间送达。核对可点击范围、焦点和权限 |
| 主题与反馈 | 浅深主题、昼夜、减少动态效果、原生弹窗、加载失败和重连。核对正文对比、通知可见与按键可达 |
| 聊天与交接 | 句点、长链接、多行与缺主题，列表返回和未读。递屏时检查遮屏、指定展示、撤回展示与重新解锁 |
