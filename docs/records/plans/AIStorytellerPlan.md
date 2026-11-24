# AI 说书人架构与后续计划

> 历史快照。下文的主持选择与房主自动入座描述对应早期版本。现行普通房间支持准备期转交主持和自行入座，见[当前主持权限](../../guides/operations/Runtime.md#房主与说书人)。

> 当时实现（2026-11-16）使用协议 v7。运行和部署方式见 [Runtime.md](../../guides/operations/Runtime.md#房主与说书人)，接口见 [通信指南](../../reference/platform/CommunicationAndStorytellerDevelopment.md)。

## 已实现的身份与入口

房主与说书人是独立职务。房主由 hostId 标识，房间领域、网络 DTO、管理员投影和前端统一使用必填的 storyteller：

| 状态 | 数据 | 权限与行为 |
| --- | --- | --- |
| 待选 | { kind: 'pending' } | 所有创建入口的初始状态；等待当前房主选择，不能入座或开始 |
| 真人 | { kind: 'human', accountId } | 对应成员未入座，拥有配置和裁决权限；可转让真人说书人职务 |
| AI | { kind: 'ai' } | AI 不占账号、成员或座位；房主自动入座，作为玩家参与 |

建房请求只提交标题、密钥等房间参数，不接受主持类型。房主通过 room.chooseStoryteller { roomId, kind: 'human' | 'ai' } 选择一次，重复同一选择幂等，选择完成后不能更换主持类型。单人模拟与 room-lab 也先创建待选房间，再显式选择真人主持。storytellerId 和旧身份回退已删除。

AI 选择要求房主有可用的账号模型配置；失败时保持待选状态。模型配置归属于做出 AI 选择的账号，服务端私有字段 aiOwnerId 保存该绑定。后续转让房主不改变配置归属，也不扩大玩家权限。

## 目录与调用链

| 位置 | 职责 |
| --- | --- |
| packages/core/src/ports/storyteller.ts | 生产领域端口 Storyteller.decide(question) |
| packages/llm/src/client/ | 连通性测试与说书人共用的 OpenAI 兼容客户端 |
| packages/llm/src/storyteller/ | 提示词、答案解析、纠错、模型回退和超时 |
| apps/server/src/application/services/room-llm-storyteller.ts | 按配置归属账号读取凭据，注入当前裁决工作状态的只读说书人视角 |
| apps/server/src/application/services/storyteller-bridge.ts | 转交既有挂起决策，答案仍由原网关验证 |
| packages/room/src/storyteller-control.ts | 控制版本、失败暂停、独立 retry、忽略失效答案 |
| packages/room/src/automated-host.ts | 根据生命周期与阶段选择自动命令 |
| packages/room/src/game-session.ts | 挂起决策、自动主持和阶段宽限期 |
| packages/room/src/room-manager.ts | 身份权限、完整开局配置、唯一写入队列及重试入口 |
| apps/web/src/features/game/preparation/ | StorytellerChoice、AI 公开设置和真人本地准备草稿 |
| apps/server/test/scripted-storyteller.ts | 测试用脚本说书人，不参与生产接入 |

调用链为：角色钩子 → Storyteller.decide → 待决网关 → 裁决桥 → packages/llm → 共用模型客户端 → 原网关验证并恢复钩子。packages/storyteller 已删除。

## 开局配置

真人说书人在浏览器本地编辑角色、准备期选择、剧本与时间，复用 core 的纯规则校验。正式分发必须一次发送 game.start { roomId, configuration: { seatCount, script, rolePresets, times } }。服务端复查权限、入座、配比和候选约束，验证成功后才提交；拒绝保留大厅及浏览器草稿。服务端不保存分步角色草稿。

AI 房由当前房主管理公开剧本、人数和准备时间，只发送 game.start { roomId }。服务端生成并验证完整随机角色与准备期选择。客户端传入角色配置会被拒绝，玩家只获得自身角色和授权信息。

room.presetRole、room.clearRolePreset、room.setRoleChoice、room.randomizeRoles 及同名管理器方法均已删除，协议不会接受旧命令。game.start 的 configuration 只因真人/AI 两种明确行为而在传输层可选；真人缺失时返回 invalid-game-setup。

## 自动主持与重试

AI 房发牌后自动进入首夜。夜晚等待全部玩家行动和 AI 裁决完成后进入白天；公聊、提名、辩论与投票按既有房间计时推进，处决后自动入夜。自动命令进入同一房间写入队列，busy 或有待决策时不能越过行动推进。

AI 裁决失败或自动推进失败会暂停主持，保留原问题，不按 tick 无限重试。当前 AI 房主使用独立的 storyteller.retry { roomId }：

- 仅允许 AI 房间、当前房主和失败状态。
- 保持 AI 身份与 automated 模式，递增一次控制版本，清理本次尝试状态并重新处理。
- 重新读取账号凭据，使更新后的 key 或模型生效。
- 失效版本的迟到答案不能写回网关。

storyteller.control 保留为真人说书人的人工/自动裁决控制入口；AI 房不通过切换处理模式实现重试。AI 玩家房主看不到待裁决内容或魔典，也不能代替 AI 裁决。玩家夜间行动始终留给本人，掉线等待重连；AI 不替玩家选择、投票或发送聊天。

## 模型接入与数据边界

明确固定的确认、互认、只读信息和只读魔典在 `packages/llm` 的 provider 入口直接回答，模型请求数为零。真正可裁量的登记、伪装、干扰项和可编辑信息使用模型。房间的公开随机延迟独立于固定题分类，真人与自动裁决的可见结果均通过同一个送达出口。

模型接收当前工作快照、完整剧本、座位真实与获告身份、整局行动及裁决历史、已发送和待发送的信息、公开事实及公聊。登记题还携带查询者、能力、目标与用途。公聊是未经核实的玩家陈述，同题重试固定事实截面，新题取得后续事实。历史与发言按确定性预算选取，具体裁决质量使用跨夜案例按连贯性、假信息合理性和阵营影响评审。

账号配置最多保存 5 个按顺序回退的模型条目，地址引用管理员维护的预设。连通性测试与 AI 说书人共用 requestChatCompletion。默认每次出站请求超时 15 秒、单次裁决总预算 30 秒；输出不合约时同一条目最多纠错一次，再换下一模型。详见 [LLM 包说明](../../../packages/llm/README.md)。

凭据仅在服务端解密，每次裁决重新读取。传给模型的是裁决问题与当前引擎工作状态的只读说书人上下文，客户端继续使用已提交基线。问题 schema、函数及完整引擎实例不会出站。模型结果必须经过现有规则网关验证。房间公共投影不包含配置归属、密钥、隐藏角色或原始模型错误。上游模型会接收裁决需要的隐藏信息，不能在应用日志记录 prompt、答案或密钥。

## 验证与后续范围

测试覆盖统一身份、待选建房、权限隔离、完整配置的原子开局、随机发牌、自动阶段推进、模型失败保留问题、独立重试、原账号配置绑定、传输严格校验与前端选择流程。测试 provider 使用受控实现，真实服务商连通性由账号设置页单独验证。

后续可扩展多数玩家同意进入提名、说书人风格、规则问答、叙事和 AI 玩家。当前公聊使用倒计时，没有多数同意功能；说书人风格、规则问答和发言生成功能仍待扩展；公开聊天作为主持上下文接入。新增能力应继续通过 packages/llm 和现有授权操作端口实现，保持房间身份与客户端统一。
