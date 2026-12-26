# @ticktale/llm

这个包负责模型请求、提示组装与答案解析。玩家从本席收到的信息出发，主持裁决可以使用题目所需的机制真相。两条调用链共用客户端，各自维护提示清单和答案契约。

## 从包入口找实现

| 导入路径 | 适用场景 | 代码入口 |
| --- | --- | --- |
| `@ticktale/llm` | 用 `createLlmPlayer` 或 `createLlmStoryteller` 接入服务端，单独使用主持提示与解析函数 | [公共导出](src/index.ts) |
| `@ticktale/llm/client` | OpenAI 兼容请求、连接测试与请求追踪 | [客户端](src/client/index.ts) |
| `@ticktale/llm/player` | 构造玩家消息、校验本轮答案、处理状态更新 | [玩家接口](src/player/index.ts) |
| `@ticktale/llm/player-content` | 用 `loadPlayerPromptText` 加载玩家文案 | [加载器](src/player/content.ts) · [玩家清单](content/player/manifest.json) |
| `@ticktale/llm/storyteller-content` | 用 `loadStorytellerPromptText` 加载主持规则、纠错文案与场景卡 | [加载器](src/storyteller/content.ts) · [主持清单](content/storyteller/manifest.json) |

## 对接房间

**AI 玩家**　[房间模型工厂](../../apps/server/src/application/ai-player/runtime/room-player-model.ts)把本局资料交给[玩家实现](src/player/provider.ts)。发言走 `speak`，行动走 `decide`。模型返回的草稿还要由[席位协调器](../../apps/server/src/application/ai-player/runtime/room-ai-turns.ts)核对状态版本与回执。追查“模型回答了，玩家却没看到”时，先看[运行架构与审计](../../docs/design/ai/player-refactor-architecture.md)。输入输出以[回合协议](../../docs/design/ai/prompt.md)为准，其他专题见 [AI 玩家索引](AIPlayerPlan.md)。

**AI 说书人**　[主持工厂](../../apps/server/src/application/storyteller/room-llm-storyteller.ts)提供当前裁决的只读上下文。[固定答案](src/storyteller/fixed-answer.ts)可直接处理明确的确认题，需权衡的问题交给[主持实现](src/storyteller/provider.ts)。[提示模块](src/storyteller/prompts/index.ts)可单独组装原题或纠错请求，`parseStorytellerResponse` 负责取出答案，最终合法性由引擎网关校验。权限、送达和失败恢复见 [AI 说书人设计](../../docs/design/ai/storyteller.md)。

**模型连接**　账号设置通过 `testModelConnection` 测试，调用使用管理员预设解析出的完整接口地址和宿主提供的出站策略。模型能力、凭据与运行参数见[运行手册](../../docs/guides/operations/Runtime.md)。排障时用请求标识关联记录，勿把密钥、原始提示或含隐藏身份的回答写入普通日志。

## 改文案与验证

先按[提示词与资料来源](../../docs/reference/ai/AIPromptTextSources.md)区分本包静态文案、[共享角色卡与人设](../content/README.md)和服务端动态字段。改静态文案时同步对应清单，改解析逻辑时对照原任务的候选与失败路径。以下命令在仓库根目录运行，按改动选择。

```sh
pnpm --filter @ticktale/llm typecheck
pnpm --filter @ticktale/llm test test/player-contract.test.ts test/player-prompts.test.ts
pnpm --filter @ticktale/llm test test/fixed-answer.test.ts test/llm-storyteller.test.ts
pnpm --filter @ticktale/llm test
```

需要复查样本时，先读[评测方法与指标](../../docs/reference/ai/evaluation.md)，再按[五席离线评测说明](test/player-quality/README.md)生成本地材料。请分开报告脚本回放与真实模型采样的结果。
