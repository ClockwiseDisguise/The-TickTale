# AI 玩家运行架构

普通房间启动时绑定公开剧本和房主的账号模型。每个 AI 席加载一份独立状态，从正式授权的快照与送达记录中取得本席事实。各类游戏行为共用同一个座位协调器。

1. [授权事实投影](../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)按正式送达顺序保留本席完整日志、私密信息与正式行动，按受众过滤其他席私聊及隐藏状态。
2. [机械发言调度](../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts)依据正式阶段与提名信息生成机会，并通过 [唤醒路由](../../apps/server/src/application/ai-player/runtime/speech-wake-router.ts)匹配公开硬锚点。无锚点的真人发言并发唤醒活跃席与轮转席，模型仍可沉默。[动作控制器](../../apps/server/src/application/ai-player/runtime/room-ai-players.ts)读取引擎提供的正式资格。
3. [玩家模型](src/player/provider.ts)发送固定 `system` 与动态 `user`，解析 `player-turn-v6` 的 `{ update, answer }`。system 仅含共用规则、认知阵营与公开剧本。发言 user 使用完整人设、本席过往发言与 `roleStrategies`；行动 user 使用精简人设、角色行动卡与授权候选提示。相同阵营及剧本下，各任务共享相同 system 字节。发言仍采用受人设上限约束的气泡数组，公聊可附合法座号 `mentions`。
4. [座位协调器](../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)校验版本，收到正式操作接受回执后合并更新。有效沉默或跳过可合并更新；取消、过期、拒绝或待确认写入采用各自的结算路径。
5. [局级用量](../../apps/server/src/application/rooms/room-game-usage.ts)将物理请求与玩家、任务、发言结果和启动资料指纹关联。退役等待本局操作与请求结算。

`memory`（自由文本推理笔记 `notebook`）、`strategy` 和 `persona.mood` 由模型维护，只有发言可以更新笔记。发言输入由代码机械提取 `myPastStatements` 核对前后口径。宿主检查结构、候选范围和操作资格，并按状态协议合并局部更新。聊天正文原样送入并按传输格式交付，内容判断由模型完成。

| 内容 | 入口 |
| --- | --- |
| 消息字段、回合答案与失败规则 | [回合协议](../../docs/design/ai/prompt.md) |
| 状态初始化、合并和数值约束 | [玩家状态](../../docs/design/ai/player-state.md) |
| 模型打法和表达示例 | [策略与表达](../../docs/design/ai/strategy-model.md) |
| 资料加载、容量和发布 | [运行架构](../../docs/design/ai/player-refactor-architecture.md) |
| 离线评测和实际请求采集 | [当前协议评测](test/player-quality/README.md) |
