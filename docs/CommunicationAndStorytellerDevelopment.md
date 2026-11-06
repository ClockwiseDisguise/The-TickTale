# 通信与说书人接入开发指南

当前运行方式以 [Runtime.md](Runtime.md) 为准。本指南对应统一运行时与协议 v3；旧双宿主接线方案已被取代，历史记录保留在 `docs/TaskLog/`。

## 唯一权威链路

```text
Web → HTTP / WebSocket → server application → RoomManager → GameSession → core
                                ↑                    ↓
                         按查看者映射 DTO ← 领域投影与待决策
```

| 模块 | 当前入口与职责 |
| --- | --- |
| 组合根 | `apps/server/src/server.ts` 的异步 `createServer(options)`；`main.ts` 监听并处理退出 |
| HTTP | `apps/server/src/http/index.ts`；生产和 handler 测试共用路由、Cookie、校验、限流与错误映射 |
| WS | `packages/communication/src/ws.ts`；认证、严格信封、请求去重、订阅和按连接推送 |
| 应用端口 | `apps/server/src/application.ts`；转交 RoomManager，不另存 games map 或直接构造游戏 |
| 房间与对局 | `packages/room/src/room-manager.ts`、`game-session.ts`；准备、权限、唯一命令队列、生命周期与投票旁路 |
| 领域与协议 | core 不依赖网络；server 的 `view-mapper.ts` 把领域投影转为 protocol 的白名单 DTO |
| Web | `features/account/remoteTransport.ts`、`shared/network.ts`、`features/game/remoteAdapter.ts`；一个真实服务路径，不导入核心引擎 |
| 自动裁决 | `packages/storyteller` 脚本实现与 server 决策桥；每局通过组合根注入 provider |

一个账号容器同时供 HTTP 和 WS 使用。`shutdown()` 负责网关、房间管理器/计时器、HTTP 连接与存储清理，即使某个清理步骤失败也继续尝试其余步骤。存储适配器不改变权限、房间行为或网络协议。

## 通道与完成语义

账号使用 `/api/auth/*` 和 `/api/accounts/me`；`GET /api/config` 提供注册开关。大厅使用 `/api/rooms` 与子路径。身份只从 Cookie 推导，不接受客户端声明操作者。注册、登录需一次性验证码，创建/首次加入需房间密钥；具体运行限制见 Runtime。

WS `/ws` 请求形状：

```ts
import { PROTOCOL_VERSION, type ClientRequest } from '@ticktale/protocol';

const request: ClientRequest = {
  version: PROTOCOL_VERSION,
  kind: 'request',
  requestId: 'read-room-1',
  type: 'session.get',
  payload: { roomId: '实际房号' },
};
```

`session.get` 建立/恢复订阅并返回当前授权完整快照。公共 `setup` 与仅说书人可见的 `configuration` 均由同一管理器生成；准备变更使用 `room.setScript`、座位/预设命令及 `room.setRoleChoice`。`game.start` 只收 `{ roomId }`，不收浏览器的最终角色指派。`game.command`、`decision.answer`、`decision.abandon`、`vote.set`、`vote.advance` 使用协议主出口定义的严格载荷。

`{ accepted: true }` 表示受理，不能当作命令已完成。接收 `session.updated` 获取实际进度；首夜发牌前也可能已有 `starting` 对局和待决策，不能因为玩家表为空而隐藏答案入口。普通写命令串行，答案、投票和控制权切换通过受控旁路解除等待，避免排在被挂起命令之后。

接受后的失败通过发起者专属 `operation.failed` 返回 `{ roomId, requestId, error }`；它没有 sequence 或 payload，不发送 ACK。其他有序事件按协议 ACK，`room.removed` 应清除房间导航并回大厅，`session-replaced` 应结束被替换会话。重连后取完整快照；当前没有按 ACK 持久化重放。稳定 requestId 防止重复写，重连后先核对状态，不能换 ID 盲目重试。

## 说书人适配器

`createServer({ storyteller: roomId => provider })` 为每局注入独立的 core `Storyteller` 实现，示例见 [storyteller README](../packages/storyteller/README.md)。默认人类模式；配置 provider 后，获授权的监督者可发送 `storyteller.control`，`mode` 为 `automated` 或 `human`。没有 provider 时自动模式不可用。监督者沿用本局绑定的人类说书人，不能把房主权限当作读取真相或接管对局的依据。

`game.storytellerControl` 的 mode/version/available/status 仅对说书人可见。切换递增控制权版本，旧任务迟到结果失效；失败保留原待决策，可切回 human 作答。脚本自动回答说书人决策，不替玩家行动，也不自动推进昼夜。当前没有真实模型供应商、自动重试、模型超时或完整自动主持服务。

继续开发适配器时保留这些边界：

- `DecisionGateway.pending()` 是唯一待决策事实来源；桥只关联原 decisionId，不再建一份权威队列。
- `onOpened` 同步登记并安排异步任务，不在挂点里等待模型；桥必须捕获异常并公布可接管状态。
- core 生成的假信息 freeform 问题直接交给 `decide`，不能再次调用 `generatePlausibleLie` 重开问题。
- 领域问题可能含函数、schema 与参考真相；发送浏览器或模型前提取必要的只读数据，禁止序列化整个引擎对象。
- 外部答案先做结构/候选校验，再转换成领域答案，经当前控制权检查后交回原网关作最终校验。不能用随机答案掩盖失败。
- 模型调用取消不等于放弃引擎决策。接管时保留问题，由控制权版本拒绝迟到结果。
- 新角色先逐一核对领域问题、DTO、答案转换、投影与控件。静态目录存在角色名称不代表该角色已接通。

## 验证与后续边界

受影响包可分别运行 `pnpm --filter @ticktale/protocol test`、`pnpm --filter @ticktale/room test`、`pnpm --filter @ticktale/storyteller test`、`pnpm test:server`、`pnpm test:web`；交付时运行 `pnpm typecheck`、`pnpm test`、`pnpm build`。

真实多人整局覆盖在 `apps/server/test/server.integration.test.ts`，涵盖 HTTP/WS、权限、首夜、玩家决策、投票与终局；协议测试在 `packages/protocol/test`，房间队列/生命周期在 `packages/room/test`，脚本裁决在 `packages/storyteller/test`。前端测试记录命令并接收显式快照，不复制领域规则。

浏览器重连与服务重启恢复是不同验收项。当前所有房间和游戏均为进程内状态；若后续实现恢复，需要补齐命令、领域事件、随机结果、已接受答案与确定性重放。只保存 pending 列表无法恢复 Promise 或执行栈。事件溯源、多节点租约、真实模型与自动阶段主持属于后续工作，不是现有能力承诺。
