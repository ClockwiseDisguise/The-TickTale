# AI 玩家运行架构

每个 AI 玩家只接收自己有权查看的信息。AI 说书人走独立的裁决通道，可按当前问题读取规则依据和机制真相。两者的输入、输出和状态彼此分开。

## 从对局到模型

[席位上下文](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)从授权视图和送达记录生成本席事实。例如，中了毒的占卜师会读到说书人实际给出的答案。如果它从未得知中毒，就没有依据把中毒写成已确认事实。模型可以在[个人笔记](player-state.md)中保留这一猜测。

房间的[行动适配器](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts)把待答问题转换为模型任务，保留当下可用的候选范围。语言模型包按[回合协议](prompt.md)组装两条消息，校验答案结构。最终合法性仍由房间在提交时判断。

## 白天的发言顺序

[唤醒路由](../../../apps/server/src/application/ai-player/runtime/speech-wake-router.ts)把正文中的座号、昵称和角色词与模型的 `mentions` 合并。去重后还要排除发言者，并考虑近期的发言频率。邪恶频道只响应真人消息，避免 AI 之间循环触发。

[发言队列](../../../apps/server/src/application/ai-player/runtime/room-ai-speech-queue.ts)为公聊保留并发机会。等待期间检查触发消息是否仍有回应价值，真正调用模型后才开始计算推理时间。即使第二席先答完，发布前也要核对轮次、频道和当前阶段。时间参数在[默认配置](../../../apps/server/src/application/ai-player/config/timing.json)中集中维护。

## 收到答案之后

[回合协调器](../../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)负责本席状态版本和回执。模型先提出草稿，再由[送达逻辑](../../../apps/server/src/application/ai-player/runtime/room-ai-delivery.ts)确认发言是否实际进入频道。阶段切换后作废的草稿不会成为已经说过的话。同一个席位分成两条气泡时，下一轮也不能抢先覆盖这次尚未提交的状态。

回放输入与输出可使用[玩家离线评测](../../../packages/llm/test/player-quality/README.md)。早期的[发言节奏实验](../../records/experiments/speech-pacing-261203.md)保留当时的参数，当前行为应同时核对上面的运行配置。
