# AI 稳定性与缓存验证记录

## 静态与回归

| 范围 | 结果 | 本机证据（仓库根目录下） |
| --- | --- | --- |
| 全工作区（含 web） | 11 个包的 tsc 均退出 0。夹具定稿后 server 单包再次退出 0 | `.data/ai-stability-cache-261202/typecheck.log`、`server-final-types.log` |
| LLM | 19 个文件、614 项通过。按计划排除使用本地传输的 `quality-sampling.test.ts` | 同目录 `llm.log` |
| server | 首轮 54 个文件、757 项通过，新增整局文件两项失败。测试进程启动后夹具切换到八席配置，旧转译缓存仍按 22 个公开角色数传入座位数，协议校验拒绝。新进程单跑最终版本的整局文件，两项均通过。两次合并覆盖 55 个文件、759 项 | 同目录 `server.log`、`eight-seat-green.log` |
| 统计分母 | 缺失 usage、未报缓存、零 HTTP 和缺失日分开计量，1 项通过 | 同目录 `metrics-red.log`、`metrics-green.log` |
| 此前的离线八席整局 | 使用生产房间调度和模拟 transport，D1 正常终局、善良胜、98 次模拟传输 | 同目录 `eight-seat-dry.json`、`eight-seat-dry.log` |
| 最终审查收尾 | LLM 的玩家恢复、决策解析和动态契约共 3 个文件、250 项通过。LLM 单包 tsc 退出 0 | 同目录 `final-focused.log` |

## 实机验收状态

按用户要求结束已启动的实机采样，取消本轮后续真实及模拟对局。官方 DeepSeek 的 `live.log` 最后记录为 `D1 day/debate HTTP=28`。28 是该阶段进度行写入时的传输计数，最终计费请求总量未知。`live.json` 为 0 字节，整局结局、完整 usage 和可用的实际缓存命中率均缺失。

实机验收状态为取消，计划中的缓存命中率 ≥70%、聊天 repair 与非法重复提名、能力超时与短窗口过期、D2/D3 逻辑成功率以及重推理发言质量均未取得完整对照结果。汇总数据对未知的实机指标使用 `null`。[验证汇总 JSON](validation.json)

## 复现参考

以下是整局夹具和计量脚本 `084e616` 在仓库根目录下的 PowerShell 命令，供查阅现有工具。每次运行写入新文件，已有输出路径会被拒绝覆盖。

```powershell
node apps/server/node_modules/tsx/dist/cli.mjs scripts/validate-full-game.mjs --output .data/ai-stability-cache-261202/new-dry.json
node --env-file=.env.quality.local apps/server/node_modules/tsx/dist/cli.mjs scripts/validate-full-game.mjs --live --output .data/ai-stability-cache-261202/new-live.json
node --test scripts/summarize-full-game.test.mjs
```

- 八个 AI 席位、一个 AI 说书人、一个合成旁观房主，采用经典 22 角色公开目录。房间使用内存仓库并生成本局身份。以确定性的夹具随机源选择角色和玩家调度顺序，实机模式的模型输出由供应商实时生成。
- 真实模式采用官方 `api.deepseek.com`、本地配置模型 `deepseek-flash`。隔离模型预设声明 thinking 开关和 low effort，账号条目选择 enabled/low，输出预算采用生产任务默认值。
- 阶段配置（秒）为夜间 90、公聊 120、提名 45、辩论 45、每席投票 8。投递延迟设置为零。实机以单调墙钟推进，约 250ms 一次 tick，空闲、模型等待和投票窗口都经过真实时间。离线用合成答复和虚拟钟验证调度。
- 一次运行只启动一个房间，最多 180 次传输或 45 分钟，超过第 6 天也会停止。遇认证、余额、参数拒绝或限流立即停发。本次实机采样未发送预热请求。原始证据保存在 Git 忽略目录 `.data/ai-stability-cache-261202/`。
- 全量 typecheck 等价命令为在 `packages/*` 与 `apps/*` 有 tsconfig 的包内逐一运行 `node node_modules/typescript/bin/tsc -p tsconfig.json`。在 packages/llm 内运行 `node node_modules/vitest/vitest.mjs run --exclude test/quality-sampling.test.ts --maxWorkers=2 --reporter=dot`。在 apps/server 内运行 `node node_modules/vitest/vitest.mjs run --fileParallelism=false --reporter=dot`，其回环测试需要本机网络权限。

## 统计口径

`wireControls`、`fallbacks`、`chatRepairs`、`actionRepairs` 等分项按 trace 中记录的尝试汇总。中止局里，runner 拒绝的尝试也可能进入 trace 和发言窗口样本。统计 JSON 分列 `transmissions`（runner 放行至真实或模拟传输的次数）、`deniedByRunner`（runner 拒绝的次数）和 `tracedAttempts`（trace 尝试数）。

供应商缓存命中率为已报告缓存的调用中 cachedInputTokens 之和除以对应 inputTokens 之和。未知 usage 和已知输入但未报告缓存的请求分别记录，两者均在缓存分母之外。同一离线样本的提示词总长从 11,204 降到 9,191 个 UTF-16 码元，动态 contract 从 2,722 降到 129 个码元。

逻辑成功率以有请求记录的 actor、seat 和 requestId 为组，存在落地的 accepted 或 silent 回执即计成功。与同一请求关联的 repair 和 fallback 计入该组。零 HTTP 发言 timeout 单列，未到达的日不填成功率。本地恢复、解析失败、执行 expired 和成功 HTTP 各有独立字段。计划使用房间 1202 的 48.6% 作为参考基线。隔离局与房间 1202 缺少可配对的席位、AI 和真人比例、窗口及盲评文本，供应商缓存冷热也无法控制。
