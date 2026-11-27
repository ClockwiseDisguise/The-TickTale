# 一人参与普通房间

从大厅点击「开始游戏」，选择「创建房间」。房主选择「使用 AI 说书人」，在准备阶段自行入座，再用 AI 补齐空位。朋友可以从「加入房间」进入。房主应在账号设置中配置可用模型。房间按剧本的人数与配置开局。多名真人与 AI 混坐、无人操控玩家席而由房主管理或旁观，都经过同一入口。

- 准备阶段可以清除 AI 席位、重新安排真人、再次补位。开局按服务端登记的成员与座位冻结控制关系。
- 每个 AI 席位入座时分配一个人设，昵称与头像随之固定；准备期房主可在成员列表为某个 AI 更换人设，重名自动追加「·2」等后缀。开局后不再变更。
- 每个 AI 读取本席完整可见的聊天和正式事件，依据当前资格发言或行动。公私聊各次回复是一条消息。真人发言和输入状态会影响相应频道的机械调度。服务端按正式收件人保护私聊和隐藏身份。
- 刷新后仍可连回正在运行的同一房间。房间状态保存在服务器进程内。含 AI 玩家的局跳过所有成员的正式战绩；纯真人玩家席的局按常规规则记账，主持可为 AI。
- 服务器按房间与对局生成 `room game usage`，可区分主持、玩家、任务、实际请求、回执和本局资料指纹。这是用量摘要；目前没有可在服务重启后恢复完整聊天的单局存档。

[拟想对决](simulator.md)从大厅独立进入，使用 `#single-player` 和 `/api/single-player`，支持切换身份、手动操控以及 AI 主持。正常对局从「开始游戏」进入。

## 实现与复核

[房间 AI 生命周期](../../../apps/server/src/application/ai-player/runtime/room-ai-runtime.ts) · [房间用量](../../../apps/server/src/application/rooms/room-game-usage.ts) · [人数和真人或 AI 主持矩阵](../../../apps/server/test/ai-player/room-ai-matrix.test.ts) · [大厅入口](../../../apps/web/test/lobby/game-entry.test.tsx) · [独立模拟器](../../../apps/web/test/single-player/mode-entry.test.tsx) · [当前协议离线五席验收](../../../packages/llm/test/player-quality/README.md)
