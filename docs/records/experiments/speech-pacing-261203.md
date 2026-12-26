# AI 白天发言节奏实施记录

这份记录保留 2026 年 12 月 3 日实施时的参数和观测结果。当前行为见[发言调度](../../design/ai/player-refactor-architecture.md)和[运行配置](../../../apps/server/src/application/ai-player/config/timing.json)。当时的[计划](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/ai-speech-pacing-261203/plan.md)与[设计](https://github.com/ClockwiseDisguise/The-TickTale/blob/368210b99ec511b095e6ddcde5e9c0fac2b6da66/docs/records/archive/ai-speech-pacing-261203/design.md)已归档。

## 实施进度

- 阶段一已完成配置默认值、房间私聊配额及公聊并发保护。
- 阶段二已完成公聊优先、私聊节流、D2 起精简开场及跨日处理。
- 阶段三已完成消息时效与推理截止时间的分离，以及 AI 唤醒候选上限。
- 阶段四已补齐并发预算与缓存唤醒的边界测试，并通过全量静态检查及服务端回归。

## 实现选择

1. 默认每天一组 AI 私聊、每组最多两次实际模型请求。房间直接使用基础配置中的这两项配额，并支持显式覆盖。
2. 多可选槽配置在总并发与可选并发两个维度保留一个公聊可用槽。配置为单可选槽时，容量空闲且无公聊在途即可使用该槽进行 AI 私聊。
3. 当天最新有效公开快照确定开场日期，当天 `dawn.deaths` 确定昨夜死者。开场补充死亡查询、自由发言选人及其开场提示均使用当前快照的日期核对死亡事实。
4. 同一 tick 新排入公聊后不新开 AI 私聊，防止队列入队与模型物理槽登记之间的时差。任一频道的旧日回执超时时，只取消同席同日排队的公聊。同席已经排入的新日开场或人类点名可等待旧写入确认，各自的截止时间继续生效。其他席可以预取。
5. 白天讨论开始满 45 秒后方可开启 AI 私聊，两次开启至少间隔 60 秒。D2 起开场优先安排昨夜死者，再补入尚未发言的存活 AI，默认最多 3 席并按队列顺序发布。D1 保留原开场轮次。
6. AI 公聊唤醒默认在原消息发出满 40 秒时失效，明确提及的候选最多保留两位。人类唤醒沿用可选回合时限，默认 60 秒。每位候选的推理时限从调度时刻起算，并受阶段截止时间约束，缺少阶段截止时间时以适用的投票结束时间为上限。

## 验证范围

### 阶段四提交 `91254b0`

- 工作区 11 个包的 TypeScript 检查全部通过。使用已安装的 TypeScript 5.9.3 执行各包 `typecheck` 脚本的参数。
- 定向测试通过 3 项。覆盖两条可选请求并行时的公聊优先、同一批次第二位 AI 在 25 秒时仍获完整推理窗口，以及在 40 秒边界跳过第二次请求。
- 服务端全量回归通过 55 个文件中的 807 项测试。使用已安装的 Vitest 3.2.7 按服务端脚本关闭文件并行。

### 最终修复提交

验证版本为 `91254b0` 的直接后继提交 `fix. 修复跨日发言回执与死亡日期判定`。

- 定向测试 7 项通过，覆盖私聊和邪恶群聊回执超时后的同日取消、次日开场和人类点名的等待与过期、其他席预取，以及自由发言对过期死亡事实的处理。
- 完整运行 `room-ai-delivery`、`room-ai-speech-queue`、`room-ai-turns`、`room-ai-context` 四个服务端测试文件，202 项全部通过。服务端 TypeScript 检查通过。

```powershell
node apps/server/node_modules/vitest/vitest.mjs run --root apps/server --fileParallelism=false --reporter=dot test/ai-player/room-ai-delivery.test.ts test/ai-player/room-ai-speech-queue.test.ts test/ai-player/room-ai-turns.test.ts test/ai-player/room-ai-context.test.ts
node apps/server/node_modules/typescript/bin/tsc -p apps/server/tsconfig.json
```

本次验证使用虚拟时钟、模型请求替身及本机回环服务。D2/D3 的实际公聊条数、前 30 秒开场表现、实局私聊请求数与过期情况、整局缓存命中率未在本轮实测。
