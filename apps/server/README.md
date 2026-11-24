# The TickTale 服务端

进程从 [main.ts](src/main.ts) 读取配置并监听端口。包入口 [server.ts](src/server.ts) 导出 `createServer`，负责把存储、应用、HTTP 和 WebSocket 接到同一个实例，并在关闭时释放资源。启动命令、模型配置和存储选项见[运行指南](../../docs/guides/operations/Runtime.md)。

| 源码目录 | 职责 | 常用入口 |
| --- | --- | --- |
| `interfaces/` | 接收外部输入，把请求或命令交给服务处理 | [HTTP 路由分发](src/interfaces/http/handler.ts) · [分业务路由](src/interfaces/http/routes/) · [账号管理命令](src/interfaces/cli/) |
| `application/` | 组织账号、好友、房间、AI 玩家、说书人和模拟器的操作 | [应用与房间命令分发](src/application/create-application.ts) · [房间视图](src/application/rooms/view-mapper.ts) · [模拟对局](src/application/simulator/single-player.ts) |
| `infrastructure/` | 处理服务运行所需的环境、存储连接和进程状态 | [环境变量](src/infrastructure/env.ts) · [账号存储装配](src/infrastructure/account-container.ts) · [发布与排空](src/infrastructure/release-gate.ts) |

跟一次 AI 玩家发言，从[房间内的 AI 生命周期](src/application/ai-player/runtime/room-ai-runtime.ts)进入[玩家控制器](src/application/ai-player/runtime/room-ai-players.ts)。座位的节奏、策略和口吻放在[玩家预设](src/application/ai-player/presets/)。主持裁决有独立的[说书人接线](src/application/storyteller/room-llm-storyteller.ts)。两种参与者的模型用量都归到[本局账本](src/application/rooms/room-game-usage.ts)。

## 测试

`test/` 按被测对象分成账号、房间、AI 玩家、说书人、模拟器、通信和基础设施。共用的服务实例、模型和说书人替身在 [test/support](test/support/)。

在仓库根目录运行：

```powershell
pnpm --filter @ticktale/server typecheck
pnpm --filter @ticktale/server test
pnpm --filter @ticktale/server exec vitest run test/ai-player/room-ai-runtime.test.ts
```
