# A 组角色后端实施与验收

日期：2026-12-06。范围沿用 [A 组角色评估](01-experimental-roles.md)：14 个待实现角色；气球驾驶员保留现有实现。前端开发暂缓。

后续补核：[14 角色相克覆盖与接入状态](06-a-jinx-coverage-20261206.md)。角色总数保持 87；新增四条依赖未实现对手的相克登记，明确为 `unsupported`，不计为新增角色或已完成结算。

## 实施顺序

- [x] 信息角色：Noble、Steward、Knight、Shugenja、General、High Priestess。先验证登记、醉毒与涡流候选，再实现插件。
- [x] 状态与效果角色：Acrobat、Farmer、Fearmonger、Xaan、Ojo。验证状态观察、夜间死亡、处决来源、初始外来者数与角色选择。
- [x] 私访与通知：Fisherman、Nightwatchman、Snitch。扩展私访请求和第三方能力通知，并保留接收者的私密边界。
- [x] 接入运行时注册、模拟池、角色资料与 AI 策略；补充后端房间命令和信息 schema。
- [x] 运行角色、内核、内容、协议、房间测试及后端类型检查；复核规则边界并记录结果。

## 约束

复用已有插件、登记、状态、死亡和决策网关，不提前建设完整相克框架。新增能力通知明确标为能力信息，不污染接收者的自身能力唤醒统计。Xaan 使用开局冻结的外来者数。Fearmonger 读取导致实际处决的提名者，不能仅凭当天曾提名目标判断。所有新角色需处理模拟、醉毒、死亡与换角的有效性。

## 后端交付范围

运行时注册数从 73 增加到 **87**，其中本次新增 14 个。角色 ID 如下；High Priestess 使用 `highpriestess`，公开资料与引擎间不依靠空格或大小写推导。

| 分组 | 已实现的 ID | 主要行为 |
| --- | --- | --- |
| 首次信息 | `noble`、`steward`、`knight`、`shugenja` | 登记后的组合/方向候选、醉毒、涡流、局中获得与复活 |
| 主观信息 | `general`、`highpriestess` | 先由说书人确定参考，再应用异常信息约束 |
| 限次能力 | `nightwatchman`、`fisherman` | 身份通知、私访建议、次数、幂等与私密送达 |
| 状态与换角 | `acrobat`、`farmer` | 整夜状态观察与全来源夜死接力、登记和身份通知 |
| 初始信息 | `snitch` | 分爪牙伪装、局中首次获得、部分失败重试；借用镇民能力受涡流约束 |
| 邪恶能力 | `fearmonger`、`xaan`、`ojo` | 提名因果胜负、匿名公告、冻结 X、来源化中毒、选角色击杀与裁决 |

代码入口：[注册表](../../../../packages/characters/src/registry.ts)、[角色专测](../../../../packages/characters/test/experimental-information.test.ts)、[状态与效果专测](../../../../packages/characters/test/experimental-effects.test.ts)。

### 宿主与接线

- `PluginContext.informAbilityPlayer` 给第三方送达能力信息，不把接收者算作因自身能力醒来；保留原有初始身份通知入口。
- `announce` 只发送公开文字，不携带未公开的 actor、角色或 action ID。恐惧之灵公告不含目标。
- `GameSetup.initialOutsiderCount` 在开局保存，供 Xaan 使用；局中角色转换不改 X。
- 正常处决传递实际提名者；死亡意图中的同一因果只给被处决者，不传递给连锁死亡。覆盖恐惧之灵自提名被处决及处决未死。
- 渔夫 `privateVisit` 贯通 core、room、protocol、communication 与服务端 AI 行动规划；能力剩余次数只从本席已知回执推导。
- 酒鬼可模拟新增镇民，疯子可模拟奥赫；角色选择另存 `lunaticChoice.roles` 并私密告知真恶魔，不伪造成玩家攻击。
- 新增角色资料摘要、官方固定修订引用、14 张策略卡和 5 张主动行动卡；更新内容版本与本地校验清单。

### 独立复核中补齐的边界

1. 酒鬼在原时段之后获得四种首知角色认知时，避免再次插入已过去的同一个行动，真实夜间调度不再抛错。
2. 哲学家获得告密者能力且有涡流时，发放名单至少含一个在场角色，使“不在场”的整条信息为假；正常外来者告密者仍给真伪装。
3. 守夜人可选自己；接收者醉毒仍可收到通知，源头本人醉毒才阻止能力。此前评估中“另一玩家”及“醉毒接收者不醒”的理解已经修正。[官网固定修订](https://wiki.bloodontheclocktower.com/index.php?title=Nightwatchman&oldid=3554)
4. 告密者复活后恢复首次信息能力，重新给爪牙发放一次伪装；已发放记录只在当前能力周期内去重。[复活规则](https://wiki.bloodontheclocktower.com/Glossary)

## 验证记录

通过各包已安装的 Vitest/TypeScript 直接执行。本次最终结果：**2,893 项测试通过，1 项原有测试跳过**。

| 包 | 测试文件 | 通过项 |
| --- | --- | --- |
| characters | 64 | 939 |
| core | 49 | 539 |
| room | 30 | 390 |
| protocol | 13 | 171 |
| content | 6 | 38（另 1 项跳过） |
| apps/server | 55 | 816 |

在各包目录运行 `node node_modules/vitest/vitest.mjs run --reporter=dot`。服务端沿用项目脚本要求，增加 `--fileParallelism=false`；最初受限环境的 HTTP/WebSocket 用例出现 `connect EACCES 127.0.0.1`，取得本机端口访问权限后按串行模式重跑，55 个文件全部通过。

core、characters、room、protocol、content、communication、apps/server 七个包均以 `node node_modules/typescript/bin/tsc -p tsconfig.json --pretty false` 检查通过。communication 没有独立测试脚本，运行时路径由房间和服务端测试覆盖。

`wiki-verify.ts`、服务端 `ai-player-content.ts check`、文档本地链接及 `git diff --check` 均通过。内容检查确认 `roleCount: 87`；发布版本为 `content-2026-12-06.1`，规则校验版本为 `wiki-2026-12-06.1`，固定的基础剧本原文覆盖仍为 72 个，新增角色采用仓库摘要与来源引用。

## 支持边界与前端后续

本次完成后端插件与服务端可调用能力。网页中的新信息编辑器、角色交互卡、渔夫按钮、公开公告呈现仍待前端开发，不以现有网页可直接操作全部新技能作为本次验收条件。

General、High Priestess、Fisherman 的主观判断仍由说书人决定；服务端验证结构和允许候选，不自动证明建议质量。Shugenja 距离相等时两个方向均可给出。未注册的 B/C 组角色与相关相克仍按原评估推进，本次没有声称 131 组官网相克均已实现。
