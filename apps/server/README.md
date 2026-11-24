# The TickTale 服务端

进程从 [main.ts](src/main.ts) 读取配置并监听端口。包入口 [server.ts](src/server.ts) 导出 `createServer`，负责把存储、应用、HTTP 和 WebSocket 接到同一个实例，并在关闭时释放资源。启动命令、模型配置和存储选项见[运行指南](../../docs/guides/operations/Runtime.md)。

| 源码目录 | 职责 | 常用入口 |
| --- | --- | --- |
| `interfaces/` | 接收外部输入，把请求或命令交给服务处理 | [HTTP 路由分发](src/interfaces/http/handler.ts) · [分业务路由](src/interfaces/http/routes/) · [账号管理命令](src/interfaces/cli/) |
| `application/` | 组织账号、好友、房间、AI 玩家、说书人和模拟器的操作 | [应用与房间命令分发](src/application/create-application.ts) · [房间视图](src/application/rooms/view-mapper.ts) · [模拟对局](src/application/simulator/single-player.ts) |
| `infrastructure/` | 处理服务运行所需的环境、存储连接和进程状态 | [环境变量](src/infrastructure/env.ts) · [账号存储装配](src/infrastructure/account-container.ts) · [发布与排空](src/infrastructure/release-gate.ts) |

启动时校验并冻结[玩家资料](src/application/ai-player/runtime/player-content.ts)与[机械时间配置](src/application/ai-player/config/timing.json)。[房间生命周期](src/application/ai-player/runtime/room-ai-runtime.ts)给每个 AI 席绑定账号模型、完整授权事实和同席协调器。[控制器](src/application/ai-player/runtime/room-ai-players.ts)调用正式操作和公私聊入口。[说书人](src/application/storyteller/room-llm-storyteller.ts)独立读取完整规则。[局级账本](src/application/rooms/room-game-usage.ts)记录玩家资料指纹、请求和回执。

设置 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 可限制玩家完整请求的字符数，超限请求直接报告容量错误。发布时通过 [排空门禁](src/infrastructure/release-gate.ts)等待既有对局、操作回执与物理请求结算，再验收新版本。

## 测试

`test/` 按被测对象分成账号、房间、AI 玩家、说书人、模拟器、通信和基础设施。共用的服务实例、模型和说书人替身在 [test/support](test/support/)。

在仓库根目录运行：

```powershell
pnpm --filter @ticktale/server typecheck
pnpm --filter @ticktale/server test
pnpm --filter @ticktale/server exec vitest run test/ai-player/room-ai-runtime.test.ts
```
