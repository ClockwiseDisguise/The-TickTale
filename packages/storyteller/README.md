# 说书人适配器

本包依赖 `core`，实现其 `Storyteller` 接口。当前提供脚本适配器，人类裁决沿用统一服务端的待决策链路，真实模型适配器尚未实现。不要从浏览器导入本包。运行与存储边界见 [Runtime.md](../../docs/Runtime.md)。

```ts
import { createScriptedStoryteller } from '@ticktale/storyteller';

const storyteller = createScriptedStoryteller({
  steps: [
    { type: 'chooseAlignment', answer: 'good' },
    { type: 'freeform', answer: { type: 'empathCount', count: 1 } },
  ],
});
```

每个实例拥有一份独立脚本。`steps` 按调用顺序消费，问题类型或可选 `roleId` 不匹配时拒绝且不消费；脚本耗尽明确失败。`answer` 可以是值，也可以是接收 `StorytellerQuestion` 的同步函数。freeform 答案先通过问题自己的 schema，其余答案由引擎原网关规范化和校验。所有裁定统一通过 `decide`，信息内容的约束由调用方提供。

服务端组合根通过异步 `createServer({ storyteller: roomId => createScriptedStoryteller(...) })` 注入每局实例（从 `@ticktale/server` 导入）。监督者在开局后发送协议 v3 请求：

```json
{
  "version": 3,
  "kind": "request",
  "requestId": "enable-automation-1",
  "type": "storyteller.control",
  "payload": { "roomId": "实际房号", "mode": "automated" }
}
```

使用现有已认证 WS 连接发送。改为 `human` 可接管；每次新操作使用唯一 requestId。模式切换时控制权版本递增，旧任务结果失效。脚本错误使监督者可见状态变为 failed，原决策保留，需切回 human 处理。自动执行仅回答说书人决策，不替玩家行动，也不自动推进昼夜。

角色包根据能力规则构造假信息的 freeform 问题和 schema，经引擎待决策链路交给桥调用 `decide`。脚本以普通 freeform 步骤回答；引擎负责送达角色最终提交的信息。
