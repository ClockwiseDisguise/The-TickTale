# AI 玩家运行架构

普通房间启动时绑定公开剧本和房主的账号模型。每个 AI 席加载一份独立状态，从正式授权的快照与送达记录中取得本席事实。各类游戏行为共用同一个座位协调器。

1. [授权事实投影](../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)从本席可见事件生成结构化的座位事实、当日庭审和公开账本。模型分别读取公聊、可见私聊、正式收件与本人操作。
2. [发言调度](../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts)依据正式阶段与提名信息生成机会，并通过[唤醒路由](../../apps/server/src/application/ai-player/runtime/speech-wake-router.ts)匹配公开点名与角色词。[动作控制器](../../apps/server/src/application/ai-player/runtime/room-ai-players.ts)读取引擎提供的正式资格。
3. [玩家模型](src/player/provider.ts)发送两条消息，解析 `ticktale-ai-player` 的 `{ update, answer }`。同桌共用的 `system` 包含规则、公开剧本、标准配比和输出要求。`user` 从 `publicLedger` 开始，发言和提名附上 `publicChat`，随后按权限和任务补充 `self`、`board`、`dayCourt`、个人状态与答案范围。
4. [座位协调器](../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)校验版本，收到正式操作接受回执后合并更新。有效沉默或跳过可合并更新；取消、过期、拒绝或待确认写入采用各自的结算路径。
5. [局级用量](../../apps/server/src/application/rooms/room-game-usage.ts)将物理请求与玩家、任务、发言结果和启动资料指纹关联。退役等待本局操作与请求结算。

模型可更新 `strategy`，只有发言能更新第一人称判断 `memory.thesis` 和其他座位的笔记 `memory.reads`。当日庭审保留逐轮提名，昨天的提名压缩为每轮摘要，更早的公开账本保留死亡、复活、处决与公开声明等重要事件。具体字段见[玩家协议](../../docs/design/ai/prompt.md)。

| 内容 | 入口 |
| --- | --- |
| 消息字段、回合答案与失败规则 | [回合协议](../../docs/design/ai/prompt.md) |
| 状态初始化、合并和数值约束 | [玩家状态](../../docs/design/ai/player-state.md) |
| 模型打法和表达示例 | [策略与表达](../../docs/design/ai/strategy-model.md) |
| 资料加载、容量和发布 | [运行架构](../../docs/design/ai/player-refactor-architecture.md) |
| 离线评测和实际请求采集 | [当前协议评测](test/player-quality/README.md) |
