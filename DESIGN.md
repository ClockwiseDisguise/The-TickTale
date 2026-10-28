---
name: The TickTale
description: 中文血染钟楼的深色圆桌工作台
colors:
  bg: "#111827"
  surface: "#1c2638"
  surface-raised: "#253148"
  surface-soft: "#172132"
  gold: "#c7a56a"
  gold-bright: "#e7c68f"
  gold-soft: "#74654d"
  accent: "#9d3f50"
  accent-hover: "#b64d60"
  text: "#eee9df"
  muted: "#b8bfd0"
  subtle: "#8f9aaf"
  line: "#354055"
  danger: "#ff9ba6"
  success: "#8ecbb7"
  warning: "#e6c17e"
  blue: "#9cbce5"
typography:
  brand:
    fontFamily: "Dumbledor, 'Noto Serif SC', 'Songti SC', 'SimSun', serif"
    fontSize: "1.85rem"
    fontWeight: 400
  body:
    fontFamily: "'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif"
    fontSize: "15px"
    lineHeight: 1.6
  label:
    fontFamily: "'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif"
    fontSize: ".9rem"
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
    backgroundColor: "#c7a56a0b"
    textColor: "#ceb784"
    rounded: "{rounded.compact}"
    padding: "6px 10px"
---

# Design System: The TickTale

## Overview

**Creative North Star: "深色钟楼圆桌"**

墨蓝工作台承托玩家座位、角色图标和阶段操作；旧金突出身份、选择与重点，暗红用于主要动作及危险语境。用户确认的钟楼主题以现有角色图、钟楼版画和 Dumbledor 品牌字体呈现。

这是已实现界面的记录，依据 `apps/web/src/styles/{base,account,game}.css`、共享组件及最终桌面/手机截图；具体页面方向见 `docs/ui/frontend.md`。文档记录可复用事实，不把当前样式中的每个特例变成新规范。图像来源清单见 `.impeccable/asset-provenance.json`。

**Key Characteristics:**
- 深色分层表面与细描边。
- 中文操作文本配合有限的钟楼品牌表现。
- 连续的页签与面板、可联动的圆桌座位。
- 旧金选择状态与暗红主要操作。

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

**Brand Font:** 仓库内 Dumbledor（400），用于英文品牌；桌面导航为 1.85rem，600px 以下为 1.6rem。
**Body Font:** Segoe UI、Microsoft YaHei、PingFang SC、sans-serif。根字号 15px，基础行高 1.6；游戏说明常用 1.8。

### Hierarchy
- **品牌：** Dumbledor 只承担品牌标识，不用于中文表单或长说明。
- **标题现状：** 账号页标题约 1.8–2.35rem；房间主标题 27px，常用游戏标题 25px / 17px。实现使用 Noto Serif SC、Songti SC、SimSun，游戏标题前置 Georgia。除 Dumbledor 外没有随应用打包的标题字体，实际字形取决于系统；这是实现现状，不是可复制的显示字体规范。
- **正文：** 基础 15px，常见账号说明约 .8–.95rem，游戏操作说明通常 12–13px；没有统一数学比例的字号阶梯。
- **表单标签：** 基础 .9rem、500 字重，辅助说明 .8rem、1.5 行高。
- **密集圆桌：** 名字 12px、角色 11px、行高 1.35；15 座位时桌面与手机都保留这组尺寸，长名字省略并提供完整名称提示。

**The Brand Boundary Rule.** Dumbledor 保持在品牌位置，操作、说明和玩家身份保持中文可读字体。

## Layout

账号内容居中，最大宽度 1160px；默认两侧合计留白 80px，1050px 以下改为 48px，767px 以下为 36px。大厅三列入口、双列身份选择与资料页在 767px 以下堆叠。认证页桌面为图像/表单双列，手机改为顶部短图像区域与表单。

房间工作区最大宽度 1600px，默认内边距 21px 36px 0。桌面静态信息与动态操作使用 `minmax(0, 1.42fr) minmax(390px, 1fr)`，间距 26px；1150px 以下缩紧间距和列宽，900px 以下单列，动态面板位于静态面板之后。540px 以下工作区内边距为 20px 12px 0。动态页签等分可用宽度，窄屏允许文字换行，不设置滚动条。面板正文按视口限制高度并在内部滚动，页签保持可见；弹窗正文独立滚动，标题与底部操作固定可见。

圆桌按实际容器尺寸计算椭圆等弧长位置，从顶部 1 号座顺时针排列。密集圆桌最大宽度 500px、高 600px；540px 以下高 660px。增加高度为名字和角色留出空间，不能以继续缩小文字替代。选人或选角色操作切换相应静态面板，并显示选择数量和取消入口。

常用间距来自 8、12、16、20、28px 等重复值；源代码同时使用 rem 和 px，没有全局严格倍数网格。基础按钮最小高 42px、输入框 44px；游戏区按钮另有 38px 密度变体。移动端个人菜单变成底部面板，其菜单项最小高 48px。

## Elevation & Depth

主要依赖不同墨蓝表面和细描边建立层次。游戏页签与内容面板同色连接；弹出菜单、提示、可点击入口和座位使用柔和阴影。背景版画使用降低透明度、饱和度与渐变遮罩融入界面。

### Shadow Vocabulary
- **菜单浮层：** `0 14px 36px #050c20a6`；手机底部菜单为 `0 -10px 60px #050c20d9`。
- **提示浮层：** `0 8px 30px #060d1e85`。
- **入口卡片：** 静止 `0 4px 12px #070e191c`，悬停 `0 12px 28px #070e1966`，配合上移 3px。
- **座位：** `0 4px 15px #0003`；选中时旧金外环代替更高的浮起层级。

**The Connected Panel Rule.** 活动页签延续内容面板的底色与边框，保持同一容器的视觉关系。

## Shapes

控件与面板采用轻圆角：字段 6px、按钮及游戏内容面板 7px、入口卡片 10px、通用面板 12px、对话框 14px。身份标记更紧凑，为 4px；不把所有标签变成胶囊。头像、座位与钟楼轨道使用圆形或椭圆，轨道和角色图是当前界面的重复形态。

## Components

### Buttons
暗红主按钮、墨蓝次按钮、透明描边按钮和深暗红危险按钮共享文字与图标对齐方式。悬停改变背景/描边，160ms ease 过渡；禁用时降至 .5 透明度并更改光标。焦点为 2px 金色轮廓，外移 4px；游戏区使用局部金色焦点值。小按钮、全宽按钮和游戏密度是已有变体。

### Inputs / Fields
深色凹入表面、1px 边框与 6px 圆角；标签关联输入。错误文字使用警示色并具有 alert 语义，错误字段同步改变边框。焦点外移 1px；禁用字段降至 .55 透明度。密码框为右侧显隐操作留出位置。

### Navigation
共享顶部导航保持品牌、返回大厅和个人菜单；桌面高 78px，600px 以下高 66px。小屏隐藏品牌副标题和个人姓名，保留图标/头像入口。个人菜单支持 Escape 关闭并恢复焦点。游戏活动页签贴合面板，资料页活动页签使用金色下划线。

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

**Not canonized:** 账号页遗留眉题/引题、部分 8–10px 装饰和辅助文字，以及依赖系统的显示字体仍存在于实现；前两者不能成为扩散的装饰/密度规则，后者缺少稳定的随应用字体资产。文档没有将这些现状包装成已解决的问题。
