---
name: The TickTale
description: 中文血染钟楼的深色圆桌工作台
colors:
  bg: "#0e1620"
  surface: "#1b2733"
  surface-raised: "#293849"
  surface-soft: "#141f2b"
  gold: "#c6a66e"
  gold-bright: "#edcf95"
  gold-soft: "#74654d"
  accent: "#963e4d"
  accent-hover: "#b64c5d"
  text: "#f0e8d8"
  muted: "#b8bfd0"
  subtle: "#8f9aaf"
  line: "#354055"
  danger: "#ff9ba6"
  success: "#8ecbb7"
  warning: "#e6c17e"
  blue: "#9cbce5"
typography:
  display:
    fontFamily: "'TickTale Display', 'Songti SC', 'SimSun', serif"
    fontWeight: 900
  brand:
    fontFamily: "Dumbledor, 'Noto Serif SC', 'Songti SC', 'SimSun', serif"
    fontSize: "1.85rem"
    fontWeight: 400
  body:
    fontFamily: "'TickTale Text', 'Songti SC', 'SimSun', serif"
    fontSize: "15px"
    lineHeight: 1.75
  label:
    fontFamily: "'TickTale Text', 'Songti SC', 'SimSun', serif"
    fontSize: ".9375rem"
    fontWeight: 500
rounded:
  compact: "4px"
  field: "6px"
  button: "7px"
  entry: "10px"
  panel: "12px"
  modal: "14px"
spacing:
  compact: "8px"
  small: "12px"
  regular: "16px"
  section: "20px"
  panel: "28px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "#fff7f5"
    rounded: "{rounded.button}"
    padding: ".65rem 1.15rem"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.button}"
    padding: ".65rem 1.15rem"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.button}"
    padding: ".65rem 1.15rem"
  button-danger:
    backgroundColor: "#623140"
    textColor: "#ffd6db"
    rounded: "{rounded.button}"
    padding: ".65rem 1.15rem"
  field:
    backgroundColor: "#121c2d"
    textColor: "{colors.text}"
    rounded: "{rounded.field}"
    padding: ".65rem .8rem"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.panel}"
  game-tab-active:
    backgroundColor: "{colors.surface}"
    textColor: "#d6bb88"
    padding: "14px 22px 13px"
  identity-badge:
    backgroundColor: "#c6a66e0b"
    textColor: "#ceb784"
    rounded: "{rounded.compact}"
    padding: "6px 10px"
---

# Design System: The TickTale

## Overview

**Creative North Star: "午夜钟楼书卷"**

墨蓝工作台承托玩家座位、角色图标和阶段操作；旧金突出身份、选择与重点，暗红用于主要动作及危险语境。用户确认的钟楼主题以现有角色图、钟楼版画和 Dumbledor 品牌字体呈现。

这是已实现界面的记录，依据 `apps/web/src/styles/{base,account,game,atmosphere,fonts}.css`、共享组件及最终桌面/手机截图；具体页面方向见 `docs/ui/frontend.md`。文档记录可复用事实，不把当前样式中的每个特例变成新规范。图像来源清单见 `.impeccable/asset-provenance.json`。

**Key Characteristics:**
- 深色分层表面与细描边。
- 中文操作文本配合有限的钟楼品牌表现。
- 连续的页签与面板、可联动的圆桌座位。
- 旧金选择状态与暗红主要操作。

### 对局昼夜场景（2026-10-28）

按用户指定的[日夜卡片参考](https://juejin.cn/post/7469420299546525732)，对局使用大尺寸暖色圆日与冷色月牙，位于工作台后方，由页眉和不透明面板遮挡。日月以 SVG 几何遮罩实现，不增加位图。`GameSky.tsx` 与 `game-sky.css` 将表现限定在游戏页面。

- 背景独立切换：白天暖色天空，夜晚墨蓝天空。所有前景面板统一使用 `#1c2c40`、正文 `#edf0f5`、强调 `#f4d999`，昼夜均不改色。
- 游戏阶段驱动 `data-sky`：准备为白天，夜晚与白天自动切换，结算保留最后阶段。720ms 日月变形与背景渐变仅在切换时发生，没有持续运动；减少动态效果偏好下直接呈现目标状态。
- 房间标题旁提供临时「昼夜演示」按钮，只预览背景，真实阶段变化后恢复自动跟随。顶部本地演示提示已移除。
- 原有字体、角色图、圆桌布局、权限、计时和操作顺序保持一致。装饰层忽略指针与无障碍树，不重新挂载面板；窄屏保留可读的房间标题和状态。

## Colors

色彩以低明度墨蓝为底，以暖色文字和旧金细节建立阅读顺序。

### Primary
- **暗红动作色**（`accent` / `accent-hover`）：主要按钮及其悬停反馈；危险操作使用更深的暗红变体。

### Secondary
- **旧金**（`gold` / `gold-bright` / `gold-soft`）：品牌、焦点、选中描边和强调链接。明亮旧金承担焦点与链接，柔和旧金用于次级描边。

### Tertiary
- **状态色**（`danger` / `success` / `warning` / `blue`）：错误、成功、警示和善良角色相关语境；配合文字、图标或边框，不独立承载含义。

### Neutral
- **墨蓝底与面板**（`bg` / `surface` / `surface-raised` / `surface-soft`）：页面、容器、控件和辅助区域的层次。
- **暖白与灰蓝文字**（`text` / `muted` / `subtle`）：正文、说明、辅助信息；`line` 分隔结构。

**The Action and Selection Rule.** 暗红标示主要动作，旧金描边和环形反馈标示当前选择；操作文案始终保留。

## Typography

中文统一为本地寒蝉锦书宋：Text Regular（400）承担正文、说明与辅助文字，Text Medium（500）承担按钮、页签、标签和强调，Heavy（900）承担标题。内部字体家族分别为 TickTale Text 与 TickTale Display；英文品牌使用 Dumbledor。

rem 换算基准保留 16px，正文基准改为 15px；现有文字相较上一轮统一缩小 1px。主要正文与输入框为 15px；说明和按钮常用 14–15px，辅助信息为 12–14px，窄屏五个动态页签为 13px。手机输入框保留 16px，避免输入时触发自动放大。正文行高约 1.75，长能力说明为 1.8。

圆桌名字和角色字号随密度适配：普通布局为 15px / 13px，密集桌面为 13px / 12px，密集手机为 12px / 12px；保留单行省略和完整名称提示。座位直径随人数与容器宽高计算，桌面上限 116px，常见 1440×1000 窗口中的七人、十二人、十五人布局分别约为 104px、88px、80px。手机按可用空间进一步收紧，整张圆桌完整呈现。手机剧本列表在角色标题下换行显示技能说明，避免把长段文字挤在狭窄列中。

字体按 unicode-range 本地加载。Text 两个字重的首屏 UI 子集分别约 152 KB 和 155 KB，其余常用中文块在出现时下载；Heavy 常用标题子集约 65 KB。字体来源与重命名说明见 public/fonts/README.md。

## Layout

账号内容居中，最大宽度 1160px；默认两侧合计留白 80px，1050px 以下改为 48px，767px 以下为 36px。大厅三列入口、双列身份选择与资料页在 767px 以下堆叠。认证页桌面为图像/表单双列，手机改为顶部短图像区域与表单。

房间工作区最大宽度 1600px，默认内边距 18px 32px 0。桌面静态信息与动态操作使用 `minmax(0, 1.42fr) minmax(390px, 1fr)`，间距 20px；1150px 以下缩紧间距和列宽，900px 以下单列，动态面板位于静态面板之后。540px 以下工作区内边距为 14px 12px 0。动态页签等分可用宽度，窄屏允许文字换行，不设置滚动条。面板正文按视口限制高度并在内部滚动，页签保持可见；弹窗正文独立滚动，标题与底部操作固定可见。

座位按钮中心使用同一半径、等角度定位，从顶部 1 号座顺时针排列，任何容器尺寸下都保持正圆。算法在可用宽高中寻找更大的可用座位尺寸，同时为姓名和角色选择相邻、无重叠的位置；少人桌面优先把文字统一放在座位下方，密集布局利用圆环内外的空白。人数增加或空间收窄时逐步减小座位、收紧文字间距，座位区域不产生滚动视图。轨道线、刻度和中心图标/说明已移除，显示设置移至阶段与计时旁。选人或选角色操作切换相应静态面板，并显示选择数量和取消入口。

常用间距来自 8、12、16、20、28px 等重复值；源代码同时使用 rem 和 px，没有全局严格倍数网格。基础按钮最小高 42px、输入框 44px；游戏区按钮桌面最小高 40px、手机最小高 44px。移动端个人菜单变成底部面板，其菜单项最小高 48px。

## Elevation & Depth

主要依赖不同墨蓝表面和细描边建立层次。游戏页签与内容面板同色连接；弹出菜单、提示、可点击入口和座位使用柔和阴影。背景版画使用降低透明度、饱和度与渐变遮罩融入界面。

### Shadow Vocabulary
- **菜单浮层：** `0 14px 36px #050c20a6`；手机底部菜单为 `0 -10px 60px #050c20d9`。
- **提示浮层：** `0 8px 30px #060d1e85`。
- **入口卡片：** 静止 `0 4px 12px #070e191c`，悬停 `0 12px 28px #070e1966`，配合上移 3px。
- **座位：** `0 4px 15px #0003`；选中时旧金外环代替更高的浮起层级。

**The Connected Panel Rule.** 页签栏与正文维持连续容器；活动项由独立滑动的黄铜底纹与 2px 金色指示线标记。指示条在 320ms 内移动，正文仅做 210ms 淡入，不延迟操作、不重建内容节点。

## Shapes

控件与面板采用轻圆角：字段 6px、按钮及游戏内容面板 7px、入口卡片 10px、通用面板 12px、对话框 14px。身份标记更紧凑，为 4px；不把所有标签变成胶囊。头像与座位采用圆形，座位环由按钮自身的正圆排布形成。

## Components

### Buttons
暗红主按钮、墨蓝次按钮、透明描边按钮和深暗红危险按钮共享文字与图标对齐方式。悬停改变背景/描边，160ms ease 过渡；禁用时降至 .5 透明度并更改光标。焦点为 2px 金色轮廓，外移 4px；游戏区使用局部金色焦点值。小按钮、全宽按钮和游戏密度是已有变体。

### Inputs / Fields
深色凹入表面、1px 边框与 6px 圆角；标签关联输入。错误文字使用警示色并具有 alert 语义，错误字段同步改变边框。焦点外移 1px；禁用字段降至 .55 透明度。密码框为右侧显隐操作留出位置。

### Navigation
除注册、登录页外，共享顶部导航统一沿用房间页的紧凑规格：桌面高 60px、水平内边距 32px，品牌字号 24px、图标 32px；540px 以下高 56px、水平内边距 14px，品牌字号 22px、图标 28px；380px 以下品牌字号 20px、水平内边距 12px。头像统一为 34px，个人菜单入口保持至少 44px 高；顶栏寄语统一隐藏。600px 以下隐藏品牌副标题和个人姓名，保留图标/头像入口。个人菜单支持 Escape 关闭并恢复焦点。游戏与资料页共用 MotionTabs 的滑动指示条，支持方向键、Home、End，只有活动页签进入 Tab 顺序。

### Chips / Tags
身份标记是细边框、浅金透明底的紧凑矩形；玩家身份采用灰蓝变体。座位醉酒、中毒等标签贴近所属座位，状态由文字补充。

### Cards / Containers
通用面板用于表单和资料；游戏面板用较紧的 7px 圆角承接页签。账号入口卡片有悬停/按压反馈；不可把仅用于展示信息的容器误作可点击卡片。游戏常用内容内边距 28px，小屏改为 22px 18px。

### Round Table
座位展示现有角色图或头像，空位使用虚线边框。本人、可选、已选、死亡和投票中分别有边框、外环、灰度或动效反馈；名字和状态标签随座位保持关联。角色资料中缺失的专用图标回退到名称首字，不把其他角色图片冒充为该角色。

### Dialogs and Feedback
原生 dialog 包含标题、正文与可选底部操作；关闭后恢复原焦点。浮动提示有可关闭入口，普通/成功提示 3 秒，错误提示 5 秒。投票座位以 1.2 秒脉冲提示当前状态；减少动态效果偏好关闭脉冲并保留轮廓，全局过渡也随该偏好缩减。

## Do's and Don'ts

### Do:
- **Do** 复用墨蓝表面、旧金选择状态与暗红主动作之间的角色分工。
- **Do** 在窄屏保留静态与动态两个逻辑面板，并维持目标选择联动。
- **Do** 为密集圆桌保留名字与角色文字空间，并保留键盘焦点和减少动态效果处理。
- **Do** 沿用仓库现有角色与钟楼图像，记录真实来源；缺失专用角色图时使用明确的文字回退。

### Don't:
- **Don't** 用颜色或动画作为状态的唯一说明。
- **Don't** 把品牌字体扩展为中文操作正文。
- **Don't** 将当前极小的装饰性说明、英文眉题/卡片引题或系统回退显示字体复制为新页面规范。

少见字仍可使用系统宋体回退；正文与标题主字库均已本地打包，辅助字号已提升到至少 13px。

## 2026-10-27 视觉与反馈更新

`atmosphere.css` 负责午夜书卷主题，原有布局与业务样式继续由 base/account/game 承载。背景复用仓库钟楼版画，以暗色遮罩限制对比；圆桌用几何刻度强化顺时针座位关系，昼夜只改变阶段强调色。标题使用寒蝉锦书宋 Heavy；正文与页签现已使用同族 Text Regular/Medium，品牌仍使用 Dumbledor。已移除账号、大厅和个人主页的装饰英文眉题及无语义入口序号。

按钮按压用 70ms、轻微位移与缩放回应；弹窗、菜单、提示使用 240ms 出现过渡。触屏支持时，选中 12ms、按压 18ms、成功与错误使用短双脉冲。快速重复操作限流，成功/失败反馈可覆盖按压反馈；不支持振动时不影响操作。减少动态效果偏好关闭震动、内容动画和出现过渡。物理震感强度依赖设备及浏览器，不在桌面模拟。

字体来源、OFL 许可、内部重命名及再生成方式见 `public/fonts/README.md`；字体通过本地地址加载，不依赖第三方 CDN。

## 2026-10-28 游戏工作台节奏

游戏顶栏高 60px（手机 56px），房间标题为 22px（手机 20px），品牌与账号入口同步缩紧。房间信息与演示标记占紧凑的上下文区；面板内边距常用 22px 24px，手机为 20px 18px。控件内部以 4–8px 聚合，相关操作间隔 12px，面板块间隔 16px，章节用分隔线与 16px 顶间距建立节奏。

设置面板直接从剧本选择开始，保留不可见的语义标题供辅助技术使用。时间配置的自动保存说明与标题同排。移除筹备文案、圆桌诗性提示、游戏顶栏寄语与页脚宣传句；保留当前阶段、行动进度、权限和非联机标记。玩家普通行动卡不重复上方已有的角色介绍；不同能力的交互演示仍显示角色与完整能力说明。

静态抽屉顶部将四项人数摘要收进标签栏右侧：状态页显示座位、落座、存活与剩余死亡票，剧本页显示四个阵营的配置人数。标签与摘要在空间不足时自然换行，摘要使用 12px 标签与 13px 数字。剧本中每个阵营的角色按两列排列，540px 以下恢复单列；折叠和角色选择保持原流程。

901px 以上的游戏页面使用 100dvh 工作台：顶栏、房间上下文和页脚保留完整高度，两个抽屉分配剩余空间，长内容在各自抽屉内滚动。座位区域独立适配剩余宽高，布局始终为正圆并完整显示；阶段、计时和图例保持可达。聊天消息单独滚动，频道和输入区保持可达。手机继续使用上下排列的页面滚动。
