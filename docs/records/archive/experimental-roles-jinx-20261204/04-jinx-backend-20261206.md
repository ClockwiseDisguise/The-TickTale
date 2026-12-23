# 七组相克后端解耦实施与验收

日期：2026-12-06。设计依据：[相克规则与解耦方向](02-jinx-rules-and-decoupling.md)。本次按已确认的设计实施 P0/P1；保留 A 组后端，前端继续暂缓。

后续实现：[白天能力插件声明](05-day-ability-decoupling-20261206.md)。该阶段继续清理白天资格、次数、死亡可用性和打断权限中的宿主角色特判；本报告保留相克迁移当时的验证记录。

当前补充：[A 组 14 角色相克补核](06-a-jinx-coverage-20261206.md)。在原七条基础上新增四条 `unsupported` 登记，合计 11 条、9 个归属目录；规则集为 `jinx-2026-12-06.2`、资料版本为 `content-2026-12-06.3`。下文七条清单、五个目录和版本记录描述首次迁移时的范围。

## 实施步骤

- [x] 建立 core 通用 InteractionRule/Registry/Context，characters 提供官方七组策略，content 提供公开版本与来源。
- [x] 按剧本生成公开清单；执行时按能力、来源及生命周期逐项决定生效，冻结本局规则版本。
- [x] 迁移侍女预计唤醒、主谋保留能力、莽夫阵营约束、红唇女郎接班规则，保持回归行为。
- [x] 修复贤者与陌客：真实击杀事实触发，登记结果扩展信息候选，同一裁决用于生成与验证。
- [x] 增加真实/模拟攻击意图历史，修复数学家与疯子；酒鬼的非信息失常保留明确的人工裁决入口。
- [x] 补齐规则台账、结构化私密审计、后端公开元数据及回归和类型检查。

## 设计约束

core 不导入官方角色 ID。策略读取绑定能力的上下文，支持实际、模拟和借用能力。公开清单由剧本产生，不能以是否实际触发泄漏在场角色。攻击意图不由最终死亡反推；缺少或无法确定的攻击证据标记为需人工裁决，不能据此断言正常。角色转换的约束按能力实例留存和清理。

## 目录与依赖

| 位置 | 当前职责 |
| --- | --- |
| [content/interaction-rules/official.json](../../../../packages/content/interaction-rules/official.json) | 七组公开规则台账：ID、双方角色、修订、官方来源、核对日期、中文说明、自动／辅助／未支持状态 |
| [content/src/interaction-rules.ts](../../../../packages/content/src/interaction-rules.ts) | 只读资料出口 `@ticktale/content/interaction-rules`；不包含可执行策略 |
| [core/src/interactions/](../../../../packages/core/src/interactions) | 通用类型、封闭注册表、能力上下文绑定与分阶段策略分发；不识别官方角色 ID |
| [characters/src/interactions/](../../../../packages/characters/src/interactions/README.md) | 按官网归属角色分文件夹；角色目录汇总本组策略，根入口创建唯一 `officialInteractions` 注册表 |
| [characters/src/registry.ts](../../../../packages/characters/src/registry.ts) | 默认挂载官方规则；测试或其他宿主可以显式注入另一份规则集 |
| [core/src/engine/context.ts](../../../../packages/core/src/engine/context.ts) | 接通策略查询、角色转换边界、私密审计、攻击声明和能力来源链 |
| [core/src/engine/plugin-history.ts](../../../../packages/core/src/engine/plugin-history.ts) | 从日志投影不可变的攻击和结算历史，不用现有身份覆盖历史身份 |
| [room/src/game-session.ts](../../../../packages/room/src/game-session.ts) | 各观察者快照携带相同的冻结公开清单 |
| [server/application/rooms/view-mapper.ts](../../../../apps/server/src/application/rooms/view-mapper.ts) / [protocol/dto/game.ts](../../../../packages/protocol/src/dto/game.ts) | 传输 `interactionRules`，含待入夜与正常游戏快照；严格校验公开字段 |
| [scripts/ai-release.mjs](../../../../scripts/ai-release.mjs) | 独立发布摘要纳入相克台账，并核对其版本和摘要，与运行时资料加载器保持一致 |

依赖方向为 `characters → core` 与 `characters → content`。角色插件只查询 `ctx.interactions` 的阶段端口。通用死亡、登记、状态效果、能力保留和角色转换管道继续承担实际结算，策略不另开一条击杀或换角通路。

策略源码按[官网 Djinn 清单](https://wiki.bloodontheclocktower.com/Djinn)中组合首位角色归档。现有五个目录为 `mathematician/`（侍女、酒鬼、疯子）、`recluse/`（贤者）、`mastermind/`（亡骨魔）、`pit-hag/`（莽夫）、`scarlet-woman/`（方古）。同一组合只实现和注册一次，具体目录与命名约定见[相克目录说明](../../../../packages/characters/src/interactions/README.md)。

```mermaid
flowchart LR
  C[content 官方公开台账] --> R[characters 官方策略注册表]
  R --> E[core 绑定能力上下文]
  P[角色插件] --> Q[ctx.interactions 阶段查询]
  Q --> E
  E --> H[登记／效果／死亡／换角管道]
  E --> J[truth 私密审计与历史]
  R --> S[开局按完整剧本冻结公开清单]
  S --> V[room → server → protocol]
```

## 七组迁移结果

本轮限定为原评估中明确列出的七组，不表示已经穷尽 A 组加入后的所有新组合。规则集版本为 `jinx-2026-12-06.1`，条款修订采用 `djinn-3669`，具体来源保存在台账中。

| 规则 ID | 组合 | 策略端口与实际行为 | 支持状态 |
| --- | --- | --- | --- |
| `mathematician-chambermaid` | 数学家／侍女 | `forecastWakes` 把数学家稍后的预计唤醒提供给侍女，继续与实际唤醒按玩家去重 | automatic |
| `mathematician-drunk` | 数学家／酒鬼 | `malfunctions` 比较模拟信息的正常参考值与实际输出；非信息能力无可靠对照时提供人工核定证据 | assisted |
| `mathematician-lunatic` | 数学家／疯子 | `malfunctions` 比较同夜真实与模拟攻击声明；多恶魔、缺记录、未解析玩家目标等情况交说书人核定 | assisted |
| `recluse-sage` | 陌客／贤者 | `informationCandidates` 通过专用登记目的扩展贤者的信息候选，真实击杀事实仍决定是否触发 | automatic |
| `mastermind-vigormortis` | 主谋／亡骨魔 | `retention` 控制保留能力是否跨越来源死亡；主谋保留能力持续，相邻中毒照常结束 | automatic |
| `pit-hag-goon` | 麻脸巫婆／莽夫 | `onRoleChanged` 记录邪恶莽夫的创建事实，`allowsAlignmentChange` 限制其能力改为善良；约束按莽夫能力实例清理 | automatic |
| `scarlet-woman-fang-gu` | 红唇女郎／方古 | `allowsSuccession` 在方古已跳转产生新方古时阻止额外接班；普通的多恶魔接班保护继续保留 | automatic |

`automatic` 表示专用规则已接入自动结算，不取消登记等既有的说书人选择。`assisted` 表示已有结构化证据和最终裁定入口，不将需要判断的场景伪装成全自动支持。

## 贤者／陌客修复

1. 贤者继续由真实的 `demon-ability` 死亡因果触发；陌客的登记结果不能凭空制造一次恶魔击杀。
2. 真实杀人者先加入候选集合。策略对其他非真实恶魔玩家查询 `demonKillerInformation` 登记，登记为恶魔的玩家可成为额外候选。
3. 同一次登记所得集合同时用于正常信息候选、涡流错误信息候选及输入验证，避免生成与验收各问一次、得到不同登记结果。
4. 无关的另一个真实恶魔不会仅凭团队属性加入“杀人恶魔”候选。死人陌客、醉毒陌客及哲学家借用陌客继续由登记管道处理。
5. 测试同时覆盖哲学家借用贤者、白天击杀后的待处理信息、醉毒贤者，以及非恶魔击杀不触发。

专项证据：[jinx-sage.test.ts](../../../../packages/characters/test/jinx-sage.test.ts)。

## 数学家／疯子修复与证据模型

### 原始声明与死亡结果分开

所有已实现恶魔的攻击分支在执行死亡前记录 `ctx.attack.record`。声明分为 `attack`、`charge`、`pass`，多目标存为原始目标集合；蓄力与未攻击拥有不同语义。不会把方古跳转自死、小恶魔传刀、连锁死亡再记成一次攻击。

`attack.declared` 是 truth 日志，包含行动 ID、批次、能力实例、实际宿主角色、执行能力角色、实际／模拟模式、日夜序号、目标和可选的角色选择。额外记录：

- `abilityLineage`：从宿主到当前能力的完整绑定链。例如哲学家 → 借用疯子 → 模拟小恶魔；`sourceRole` 仍表示真实宿主，不拿中间角色覆盖宿主身份。
- `livingDemonSeats`：声明当时真实存活的恶魔集合，包括外观已死的僵怖，避免数学家行动前的死亡或换角改写判断依据。

声明需要位于实际的夜间行动中。普通 `choose.player`、复活选人、邻座中毒选人不会自动变成攻击。疯子转告真实恶魔的玩家目标也改为消费显式攻击声明，奥赫的角色选择另外保留。

### 自动证据与人工证据

单一真实恶魔、对应行动完整且玩家目标明确时，比较疯子与恶魔的原始意图；目标集合顺序不影响结果，保护、代死、攻击落空也不改写原选择。意图不同产生 `automatic` 证据，同一玩家的多个异常只计一次，数学家自身始终排除。

以下情况产生 `assisted` 证据，并把行动 ID、原因与不确定性传给说书人：

- 缺少真实恶魔的攻击声明；不能把缺失当作未攻击。
- 多恶魔、多次实际行动或多次模拟行动，无法唯一配对；声明之间唯一恶魔换人，或攻击者与当时唯一恶魔不匹配时同样需要核定。
- 奥赫只选择了角色，尚未解析出玩家目标。
- 旧日志没有声明时的恶魔快照，不能用当前人数补造历史事实。
- 酒鬼的非信息模拟能力没有可比较的正常结果；不能仅因酒鬼身份、醉毒状态或 `ineffective` 就自动加数。

数学家自身插件只合并普通信息偏差与策略证据，不包含 `lunatic`／`drunk` 的专用判断。最终数字仍经过现有说书人裁定入口；`reference.evidence` 与 `reference.uncertainty` 提供自动建议和需核定部分，既有人类／自动说书人流程可以继续使用。

专项证据：[mathematician-jinx.test.ts](../../../../packages/characters/test/mathematician-jinx.test.ts)、[interaction-registry.test.ts](../../../../packages/core/test/interaction-registry.test.ts)。

## 版本、生命周期与可见范围

- 开局只用完整剧本决定公开清单，即使双方都不在场也公开；不含实际座位、是否生效、策略函数、私密证据。所有观察者取得相同元数据。
- `GameSetup.interactionRules` 保存规则集版本和本局公开描述。宿主恢复上下文时检查版本及已冻结规则的修订和描述；不一致时明确拒绝。
- 根资料清单升级为 `content-2026-12-06.2`，绑定相克资产版本和摘要；加载器拒绝摘要或版本不匹配的资产，相克文本也进入整套资料摘要。
- 显式登记为 `unsupported` 的剧本组合会在引擎初始化前阻止开局。未进入台账的组合仍需开发评估，这个检查不承担全网未知组合识别。
- `interaction.applied` 记录规则 ID、修订和阶段，只对 truth 可见。角色转换策略实际创建或清理约束时也记录审计。
- 莽夫约束按能力实例创建，麻脸巫婆死亡或换角不取消已创建的历史限制；莽夫离开该角色后清理旧实例，之后无关来源重新获得的莽夫不会继承旧限制。
- 分发器按阶段组合结果：候选／预计唤醒并集去重，限制性策略任何一条拒绝即拒绝，保留能力按策略明确允许，证据由使用方按玩家合并。没有引入隐含的全局角色优先级。

## 后续扩展方法与解耦边界

新增一条规则时，先在公开台账填入固定来源、修订、说明与支持状态，再按官网归属放入 `characters/src/interactions/<归属角色>/<另一方角色>.ts`，加入该角色目录的 `index.ts`；新的角色规则组再由根入口接入注册表。角色内只增加所需的通用查询，不直接导入另一条角色策略，也不把双方 ID 判断复制回插件。

每条规则需验证正常、醉毒、死亡、借用／模拟和换角生命周期；若会改变多人身份、终局或能力授予，应先扩展相应内核管道，再接入新阶段端口。跨角色持久数据使用 `interaction.<ruleId>.<instanceId>` 命名，并明确何时创建、清理及是否跨来源死亡保留。

下一阶段仍沿原设计逐步增加批量最终状态约束、通用能力授予／失效、终局阶段策略等能力。本轮没有实现任意相克 DSL、全官网自动同步或万能优先级引擎。前端展示和交互继续暂缓，后端协议已预留公开规则数据。

## 验收

新增覆盖包括七组迁移、贤者登记、数学家攻击对照、借用来源、角色实例约束、版本恢复、资产摘要和公开快照严格协议。数学家专项 38 项、贤者专项 13 项、迁移专项 8 项均已并入角色包全量回归。

| 检查 | 结果 |
| --- | --- |
| core 全量 | 50 个文件、549 项通过 |
| characters 全量 | 67 个文件、998 项通过 |
| room 全量 | 31 个文件、391 项通过 |
| protocol 全量 | 13 个文件、171 项通过 |
| content 全量 | 7 个文件、40 项通过，1 项既有跳过 |
| llm 全量 | 20 个文件、650 项通过 |
| server 全量与修正后复验 | 全量 55 个文件、817 项中，814 项通过；发现发布摘要遗漏导致的 3 项失败。同步发布脚本后，相关 2 个文件共 10 项全部通过，覆盖原 3 项失败及真实服务启动 |
| 发布脚本独立测试 | `node --test scripts/ai-release.test.mjs`，1 项通过；含台账篡改拒绝、匹配版本变更导致发布指纹变化 |
| 类型检查 | core、characters、content、protocol、communication、room、llm、server 共 8 个包通过 |
| 补充检查 | `git diff --check`、本报告 15 个本地链接校验、远端演练脚本 `bash -n` 语法检查通过 |

首次全量回归还暴露旧夹具缺少 `attack` 端口，补齐后角色包重新全量通过。资料包与大量类型检查并发运行时曾出现 5 秒超时，随后串行重跑全量通过，没有放宽测试超时。

本机使用 Node 直接运行仓库已经安装的执行入口，避免本次环境中 pnpm 启动阻塞。按包目录执行：

```powershell
node node_modules/vitest/vitest.mjs run --reporter=dot
node node_modules/typescript/bin/tsc -p tsconfig.json --pretty false
```

server 使用 `--fileParallelism=false`；content 重跑也使用该选项。server 发布修正后使用：

```powershell
node node_modules/vitest/vitest.mjs run test/infrastructure/release-bundle.test.mjs test/ai-player/room-ai-runtime.test.ts --fileParallelism=false --reporter=dot
```

服务端 HTTP／WebSocket 测试需要允许访问本机监听端口。远端 Linux 演练脚本的资产复制清单同步增加 `interaction-rules`；本轮没有执行部署。
