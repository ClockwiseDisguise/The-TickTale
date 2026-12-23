# 角色开发规范与流程

适用于为 The TickTale 新增、改版或复查一个角色。目标是用最少的改动让真人玩家、真人说书人、线下说书和 AI 走通同一条规则。下文的路径相对仓库根目录。首次落地见[华灯两季开发计划](../../records/archive/huadeng-roles-20261220/README.md)。

## 先判断工作量

**先找最相近的已实现角色，写清这次差在哪。** 只新增角色独有的行为与表达。复用成功就是该环节的交付结果，可以没有代码改动。每个角色一条记录即可，共用判断、资料刷新和同局证据按批维护。

| 路径 | 怎么判断 | 做到哪里就停 |
| --- | --- | --- |
| 复用 | 现有触发、题型、结算、权限和回看都能表达 | 实现插件、接资料，核对一条正常路径与最容易出错的一条分支。能从已有房间证据确认的共用步骤直接引用 |
| 局部扩展 | 缺少一个信息类型、一种选法、一个窗口或一条相克 | 沿缺口追到所有实际消费者，补一个带预期的场景。其他角色沿用已验证组件 |
| 机制设计 | 真实与公开状态分离、跨角色改写目标、改变阶段或终局，或涉及新的保密边界 | 先用一组正反例证明现有接口的不足。把最小通用改动和第一个使用者放在同一批，再用另一个受影响角色对照 |

选择路径按**最难的实际分支**判断。需要复杂设计的个别角色可单独推进，其他角色照常交付。新机制只有一个使用者且没有跨层影响时，先留在本角色。预估的依赖在实施时可降级，记录原因即可。

## 1　把规则变成可判断的场景

在角色条目里回答以下问题，能直接继承的答案用同类角色链接代替。

- **哪一版**　固定官网角色页、合集、夜序和相克的修订。核对技能、运作、规则细节、范例及对方页面。记录本项目已有约定与官网差异。先确认稳定 ID、中文名、类型、头像和导入别名，改版保留版本边界。
- **谁在何时做什么**　明确触发、时限、次数、候选、可否空选、目标是否有序、是否能假称、谁有最后决定权。区分全局首夜与本次首次获能，提名与处决，处决成立与实际致死。
- **谁知道什么**　列出行动者、目标、说书人、公开旁观者各获知的内容。分别写真实角色、本人认知、能力来源、规则查询时的登记。说明触发时取值还是结算时取值。
- **什么会改变结果**　只写本角色涉及的醉毒、失能、保护、模拟、授予、换角、死亡、复活、跨夜和相克。写出一个可观察的预期，尤其是干扰导致结果改变或秘密可能泄露的情形。

遇到来源冲突，在受影响分支列出两处依据、建议采用的行为和能区分它们的例子。未决定的分支不得当作已支持，其他分支可独立推进。

## 2　资料与后端一起接入

| 需要处理的内容 | 工程入口及约定 |
| --- | --- |
| 角色和资产 | 在 `packages/content` 下维护 [角色索引](../../../packages/content/knowledge/roles-index.json)、`knowledge/roles/<图鉴ID>.json`、[按需加载器](../../../packages/content/src/knowledge/loaders.ts) 和 [ID 映射](../../../packages/content/src/role-catalogue.ts)。头像在仓库根目录的 `public/char-avatar/<图鉴ID>.webp`。核对百科、搜索、剧本导入和选角。区分引擎 ID 与图鉴 ID，沿用统一映射。使用可分发的素材，摘要保留来源，缺失建议章节保持空缺 |
| 插件和开局 | 在 `packages/characters/src` 对应类型目录用 [defineCharacter](../../../packages/characters/src/define-character.ts) 声明，经 [registry.ts](../../../packages/characters/src/registry.ts) 聚合、`index.ts` 导出。涉及配比、关联角色或伪装时核对 `setup-modifiers.ts` 和手动、随机两条开局路径。同步[夜序表](../../reference/rules/CharacterSkills.md)，校验首夜与后续夜的相对先后及槽位冲突 |
| 行动与记录 | 以 `ctx.action.run` 关联选择、裁决与结果。玩家用 `ctx.choose`，主持用 `ctx.storyteller.decide`，多人问题检查 `ctx.collectChoices`。白天在 `dayAbilities` 声明窗口、额度、打断和私访。支持假称时，公开受理与真实发动分开判断 |
| 事实与状态 | 真值从受信快照读取，需要“被当作”时走 `ctx.registration`。历史优先用 [pluginHistory](../../../packages/core/src/engine/plugin-history.ts)，仅记录无法重建的必要事实。用 `ctx.update` 同步更新记账和效果。按能力实例管理来源、暂停、恢复和结束，避免清掉别人的同类效果 |
| 死亡、身份与胜负 | 复用 `ctx.kill`、`ctx.revive`、`ctx.changeRole`、`ctx.changeAlignment` 等端口。借用、授予、模拟各自保留来源与生效条件。连锁按实际后果继续，终局后停止多余行动。对外通知只发送该次允许获知的变化 |
| 信息与裁决 | 客观信息优先用 [information-plan.ts](../../../packages/characters/src/ability/information-plan.ts)，主观信息参考 [subjective-information.ts](../../../packages/characters/src/ability/subjective-information.ts)。先求合法登记和答案，再确定实发值。醉毒可以仍然唤醒，强制错误另判。用 `ctx.inform` 或 `ctx.informPlayer` 送达。保留数学家判断失常所需的证据 |
| 相克 | [公开条款](../../../packages/content/interaction-rules/official.json)与[执行策略](../../../packages/characters/src/interactions/index.ts)成对维护，每组只注册一次。按剧本公布，按条款判断实际生效条件。互斥检查覆盖开局、局中创造和获得能力。区分自动、辅助、未支持，普通特定互动留在对应机制中 |

角色语义归 `characters`，通用调度和规则原语归 `core`，房间负责授权、串行、超时和恢复。避免在多个层级重复维护角色白名单。详见[可信插件架构](../../reference/platform/TrustedPluginArchitecture.md)与[能力实例说明](../../records/archive/experimental-roles-phase1-2-20261208/01-ability-decoupling-baseline.md)。

## 3　从决定到回看

**先画出一次发动。** 明确哪个席位答题、由谁代录、何时锁定、向谁送达。沿 [房间会话](../../../packages/room/src/game-session.ts)、[协议](../../../packages/protocol/src/dto/game.ts)、[服务端视图](../../../apps/server/src/application/rooms/view-mapper.ts) 到 [Web 适配](../../../apps/web/src/features/game/adapter/projectSnapshot.ts) 检查。没有新增数据形状时沿用现有传输。

1. **权限与提交**　服务端校验作答者、当前问题、候选、数量、顺序、次数和时效。候选、等待状态、错误原因也可能泄密。重连恢复已受理状态，过期答案拒绝，重试不重扣、不重发。
2. **玩家和说书人**　复用 [ActionDeck](../../../apps/web/src/features/game/actions/ActionDeck.tsx) 和 [ActionCardShell](../../../apps/web/src/features/game/actions/ActionCardShell.tsx)。一次发动一个主入口。独立输入合卡，有依赖的按步骤推进，不同作答人和独立连锁各自保留。显示角色、当前问题、候选数量、预览和结果。影响框只解释改变了本次结果的因素。跳过或耗尽不留待办。
3. **不同模式**　说书人看到目标、裁量依据、实发信息和实际后果。常规自动确认保留回看，真实分歧仍需操作。白天同时核对本人能力卡、可伪装的公开入口或私访。线下说书走同一决策代录，交给玩家看的画面只载入收件人获准内容。新增控件要在窄屏验证选择、提交和返回。
4. **日志与终局**　用 [Journal](../../../packages/core/src/journal/index.ts) 的公开、指定座位和真相范围分别投影。新消息检查 `packages/characters/src/reference.ts`、`journal-text.ts` 与 Web 的 `actions/`、`journal/`。保留事发时角色、座号、昵称、操作顺序和实际收件人。同因果去重，保护、延迟、复活、再死及独立胜因不能丢。玩家局内只见实收信息。

详细视觉规则、合卡例外和复测方法直接沿用[角色交互与日志验收规范](../../records/archive/role-interaction-audit-20261215/standard.md)和[真人说书说明](../../records/archive/storyteller-assistant-20261216/delivery.md)。

## 4　AI 的三项检查

### AI 玩家能否行动并理解结果

从[本席事实](../../../apps/server/src/application/ai-player/runtime/room-ai-context.ts)核对认知角色、公开事件、本人回执与私信，再到[行动任务](../../../apps/server/src/application/ai-player/runtime/room-ai-actions.ts)核对可提交命令。普通选人、选角、阵营、选项先试现有任务。数字、成组选择、白天主动行动、死后窗口和他人授权需看任务是否真的生成。只有被动收信时观察下次发言输入即可。

新题型沿 [任务输入](../../../packages/llm/src/player/context.ts)、[提示组装](../../../packages/llm/src/player/prompts.ts)、[输出约束](../../../packages/llm/src/player/contract.ts) 和答案解析检查。确认空选、必选、顺序、失败恢复和能力过期。通过正式房间命令提交，收到受理凭证才记作行动。候选提示、默认选择、公开发言和记忆都不得带出隐藏真相。

### AI 说书人能否合法裁决

[主持上下文](../../../apps/server/src/application/storyteller/room-llm-storyteller.ts)按本题角色和登记能力读取对应版本的能力、规则与导演卡。符合[固定答案条件](../../../packages/llm/src/storyteller/fixed-answer.ts)的确认或唯一结果走现有快速路径。存在选择时只提供合法范围和必要依据，由引擎复核答案。检查修正、超时和恢复不重复结算。没有可表达的裁量时标注真人辅助边界，禁止让模型任意改状态。

### 角色文案是否就绪

[共享资料包](../../../packages/content/README.md)位于 `packages/content`。网页操作提示、模型任务说明、角色打法和官网百科分开维护。

| 资料 | 什么时候需要 | 内容 |
| --- | --- | --- |
| `role-strategies` | 每个注册角色，包括被动角色 | 本席打法、误判、伪装。按认知角色及当前伪装使用 |
| `role-actions` | 有需要策略指导的主动选择时 | 限制、目标优先级、时机、昼夜联动。受他人授权的任务避免套用本席无关打法 |
| `storyteller-roles` | 有角色特有的自由裁量时 | 目标、局势平衡、反例。固定结算通常无需专卡 |

技术接入与正文分别记录。参考[历史分工](../../records/archive/ai-copy-audit-20261209.md)，未撰写的策略和行动文件可以留空并标待补，已有正文保持原样。导演卡有正文后才登记。单独核对行动文件，当前 `pendingAiCopy` 按空策略汇总。按需更新 `manifest.json`、资料及相克版本，同批统一刷新摘要，避免逐角重复刷新。

## 5　最小验收与交付

从下面挑选与本次风险直接相关的验证。共用机制在一局中覆盖多个角色时，共用同一份结果，标明实际触发分支。可以沿用已有测试。出现新机制或易复发缺陷时先保留可复现的失败场景，再验证修复。

| 改动 | 现成入口 | 通过依据 |
| --- | --- | --- |
| 注册、夜序、资料 | `packages/characters/test/character-doc.test.ts`、`packages/content/test/knowledge.test.ts`、`pnpm --filter @ticktale/server content:check` | ID、类型、名称、夜序、加载器、策略及版本一致。变更资料时先用 `pnpm --filter @ticktale/content release:refresh` 更新摘要，再用 `pnpm --filter @ticktale/content wiki:verify` 核验 |
| 规则、相克 | `packages/characters/test/information-plan.test.ts`、`interaction-support.test.ts`、`jinx-settlement.test.ts` | 正常与反例结果可区分。涉及死亡或胜负时观察真实后果，不用手动结束代替自然终局 |
| 房间、界面 | `packages/room/test/day-abilities.test.ts`、`apps/web/test/game/jinx-room-timeline.test.tsx` 和[实测记录方法](../../records/archive/role-interaction-audit-20261215/standard.md) | 触发、选择、收信、后果和回看对应。核对本人、其他玩家、主持三方，不用主持截图代替玩家端检查 |
| AI | `apps/server/test/ai-player/room-ai-actions.test.ts`、`room-ai-context.test.ts`、`apps/server/test/storyteller/room-llm-storyteller.test.ts` | 能接题、合法作答、只见授权内容。固定答案无模型调用。离线契约、脚本模拟与真实模型采样分别记证据 |

**一条记录即可交接**　角色与版本｜复用或新增机制｜已触发的场景与结果｜真人及代录｜AI 玩家与主持｜文案｜剩余具体风险。可直接附在批次记录中。只报告实测范围，尚未触发的分支单列。优先修阻断、错误结算和泄密，复核受影响部分后收尾。
