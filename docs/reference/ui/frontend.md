# 前端实现入口

[Web 应用](../../../apps/web/README.md)使用 React 与 Vite。大厅入口在[应用外壳](../../../apps/web/src/app/shell/)，对局界面以 [GameRoom](../../../apps/web/src/features/game/GameRoom.tsx) 为起点。界面的配色、字体和自适应规则从[共享样式](../../../apps/web/src/styles/)进入。

| 修改内容 | 首先检查 |
| --- | --- |
| 登录、注册和访客入口 | [AccountLobby](../../../apps/web/src/app/shell/AccountLobby.tsx) 与[准入接口](../platform/RegistrationAdmission.md) |
| 大厅导航、好友与邀请 | [时钟大厅](clock-lobby.md) · [好友页](friends.md) |
| 开局、选人、白天发言与投票 | [准备阶段](../../../apps/web/src/features/game/preparation/) · [选人](../../../apps/web/src/features/game/selection/) · [白天](../../../apps/web/src/features/game/day/) |
| 回执、消息和权限 | [工作台适配器](../../../apps/web/src/features/game/adapter/) · [事件展示](../../../apps/web/src/features/game/journal/) · [聊天](../../../apps/web/src/features/game/chat/) |
| 窄屏与跨视角操作 | [移动布局](../../../apps/web/src/features/game/mobile/) · [行动卡导航](../../design/ui/action-cards.md) |

增加新控件时，请检查[工作台视角](../../design/ui/workbench.md)和[文案流程](../../guides/development/frontend-copy.md)。界面能够禁用不适用的操作，服务端仍需独立校验用户、席位和任务。
