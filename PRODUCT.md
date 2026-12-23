# The TickTale

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

中文线上血染钟楼玩家与说书人。玩家查看自己的认知信息、交流、行动和投票；说书人配置角色、裁定能力并推进对局。

## Product Purpose

当前工作台与行动卡说明见 docs/design/ui/workbench.md 和 docs/design/ui/action-cards.md。早期需求稿保存在 docs/records/archive/design/ui/requirements。

## Operating Context

桌面双面板工作台；窄屏保持可切换、可滚动的两个逻辑面板。选玩家联动环形座位，选角色联动剧本卡片。

## Capabilities and Constraints

- React、TypeScript、Vite、pnpm workspace，正式前端位于 apps/web。
- 浏览器不得导入 core、characters、room 等服务端实现。
- 原登录、大厅与 GameRoom 接入真实 HTTP/WS 五角色最小联机，`#demo` 为原登录页兼容入口；宿主位于 apps/server，其余能力明确标识。
- 玩家只得到公开信息和本人认知信息；说书人投影单独授权。
- 需求文档保持原样。实现过程中的冲突裁决记录于前端说明。

## Brand Commitments

用户已确认深色钟楼主题：墨蓝背景、旧金细节、暗红重点，沿用 public 中的角色图标。

## Evidence on Hand

docs/records/archive/design/ui/requirements；docs/design/platform/ProjectStructure.md；packages/protocol；public/char-avatar、public/script-icon、现有钟楼背景与字体。

## Product Principles

- 信息权限先于视觉隐藏。
- 操作结果、禁用原因和连接状态必须清楚。
- 所有目标选择遵循双面板联动。
- 规则结果由服务端裁定；本地演示是独立适配器。
