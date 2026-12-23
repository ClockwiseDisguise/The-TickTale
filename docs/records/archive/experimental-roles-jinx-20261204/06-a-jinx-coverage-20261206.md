# A 组 14 角色的相克补核与接入状态

日期：2026-12-06。接续 [A 组后端实施](03-a-backend-implementation-20261206.md)与[相克后端解耦](04-jinx-backend-20261206.md)。本轮沿用已确定的官网角色归属目录，核对 14 个已实现角色涉及的正式相克，补充公开台账和后端注册。前端继续暂缓；此前暂停的夜间魔典授权和认知展示改造不在本轮范围。

后续：[哥布林、国王与唱诗男孩后端](07-goblin-king-choirboy-backend-20261206.md)已将角色注册数增至 90，相克增至 15 条。本报告保留 A 组补核时的数量、版本与验证记录。

## 核对结论

14 个 A 组角色已经在正式角色注册表中；角色总数保持 87。对照 [Djinn 固定修订 3669](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669)及各角色页，新增范围共 **4 条正式相克**，涉及农夫与恐惧之灵两名 A 组角色。四名对手角色均尚未实现，因此本轮新增的是有来源、可查询且明确阻止误开局的 `unsupported` 登记，没有把条款登记计为技能结算完成。

原有 7 条策略保留，共形成 **11 条登记：5 条 automatic、2 条 assisted、4 条 unsupported**。规则集升级为 `jinx-2026-12-06.2`，资料版本升级为 `content-2026-12-06.3`，根清单同步绑定新相克资产摘要。

“无正式相克”仅表示本次官方清单和角色页未列出额外条款，不表示角色与其他角色没有交互。登记、醉毒、涡流、借用、模拟、死亡及换角继续走原有插件和通用管道。

## 14 个角色逐项核对

| 角色与 ID | 当前后端状态 | 正式相克与接入状态 | 来源 |
| --- | --- | --- | --- |
| 贵族 `noble` | 首次信息、组合登记及异常信息候选已实现 | 无正式条款；不新增相克目录 | [Noble](https://wiki.bloodontheclocktower.com/Noble) |
| 事务官 `steward` | 首次善良玩家信息及异常信息候选已实现 | 无正式条款；不新增相克目录 | [Steward](https://wiki.bloodontheclocktower.com/Steward) |
| 骑士 `knight` | 非恶魔组合登记及异常信息候选已实现 | 无正式条款；不新增相克目录 | [Knight](https://wiki.bloodontheclocktower.com/Knight) |
| 修行者 `shugenja` | 最近邪恶玩家方向、平距候选已实现 | 无正式条款；不新增相克目录 | [Shugenja](https://wiki.bloodontheclocktower.com/Shugenja) |
| 将军 `general` | 说书人判断优势方，再应用信息约束 | 无正式条款；不新增相克目录 | [General](https://wiki.bloodontheclocktower.com/General) |
| 女祭司 `highpriestess` | 说书人确定应关注玩家，再应用信息约束 | 无正式条款；不新增相克目录 | [High Priestess](https://wiki.bloodontheclocktower.com/High_Priestess) |
| 守夜人 `nightwatchman` | 限次选人和第三方私密身份通知已实现 | 无正式条款；不新增相克目录 | [Nightwatchman](https://wiki.bloodontheclocktower.com/Nightwatchman) |
| 渔夫 `fisherman` | 限次白天私访和建议回执已实现 | 无正式条款；不新增相克目录 | [Fisherman](https://wiki.bloodontheclocktower.com/Fisherman) |
| 杂技演员 `acrobat` | 选人、整夜状态观察与自身死亡已实现 | 无正式条款；不新增相克目录 | [Acrobat](https://wiki.bloodontheclocktower.com/Acrobat) |
| 农夫 `farmer` | 夜间真实死亡触发接力、身份通知已实现 | 利维坦／农夫、暴乱／农夫已登记为 `unsupported` | [Farmer](https://wiki.bloodontheclocktower.com/Farmer) |
| 告密者 `snitch` | 给爪牙发放伪装、重试、复活与借用已实现 | 无正式条款；普通信息交互不另造相克 | [Snitch](https://wiki.bloodontheclocktower.com/Snitch) |
| 恐惧之灵 `fearmonger` | 夜间选择、匿名公告、实际提名者与处决因果胜负已实现 | 瘟疫医生／恐惧之灵、维齐尔／恐惧之灵已登记为 `unsupported` | [Fearmonger](https://wiki.bloodontheclocktower.com/Fearmonger) |
| 限 `xaan` | 冻结初始外来者数与来源化镇民中毒已实现 | 无正式条款；不新增相克目录 | [Xaan](https://wiki.bloodontheclocktower.com/Xaan) |
| 奥赫 `ojo` | 选角色、目标解析及说书人击杀裁定已实现 | 无正式条款；疯子模拟奥赫沿用能力模拟与既有数学家／疯子规则 | [Ojo](https://wiki.bloodontheclocktower.com/Ojo) |

角色技能与既有验证的完整范围见 [03 报告](03-a-backend-implementation-20261206.md)。本表的角色中文名用于阅读，角色 ID 仍以注册表为准。

## 新增条款、目录与尚缺能力

以下四条归属均采用 Djinn 清单的首位角色；从另一方角色页查到同一相克不会再创建第二份实现。[官网条款固定来源](https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669)

| 规则 ID | 归属路径（相对于 characters/src/interactions） | 公开规则要点 | 当前缺口 |
| --- | --- | --- | --- |
| `plague-doctor-fearmonger` | `plague-doctor/fearmonger.ts` | 说书人本应获得恐惧之灵能力时，改为爪牙获得并知情 | 尚无 `plaguedoctor` 插件；缺少可独立授予、与原能力并存且有生命周期的能力实例 |
| `vizier-fearmonger` | `vizier/fearmonger.ts` | 维齐尔随恐惧之灵醒来并得知其选择，不能立即处决该玩家 | 尚无 `vizier` 插件；缺少关联选择的私密证据与统一立即处决权限端口 |
| `leviathan-farmer` | `leviathan/farmer.ts` | 除首夜外每夜选此前未选的存活善良玩家；选中农夫时发动能力但不因而死亡 | 尚无 `leviathan` 插件；农夫目前只接真实死亡，缺少显式的非致死能力触发 |
| `riot-farmer` | `riot/farmer.ts` | 除首夜外每夜选此前未选的存活善良玩家；选中农夫时发动能力但不因而死亡 | 尚无 `riot` 插件；同样需要非致死触发，并须结合暴乱本身的多实例规则设计 |

`plaguedoctor` 是本次台账预留的引擎 ID，目录使用 `plague-doctor/`。未来实现对手角色时必须沿用这个映射，或同时迁移台账、注册与版本；不能从文件夹名称临时推导 ID。

四个规则模块目前只有公开描述和空 `hooks`，支持状态统一来自版本化台账；根入口按角色目录汇总后创建唯一注册表。它们没有可执行结算，也不通过借用其他角色插件来伪装实现。

## 运行行为与解耦边界

调用链为 `content/interaction-rules/official.json → 角色归属目录 → officialInteractions → CharacterRegistry.interactions → GameEngine.start`。

1. 台账描述所有已登记组合，包括暂未实现对手角色的组合；`forScript` 只看完整剧本中的角色 ID，不看实际发牌或隐藏座位。
2. 当前四个对手尚未注册，包含它们的剧本会先被已有角色校验拒绝。未来即使补上对手插件，只要相关条款仍为 `unsupported`，引擎也会在初始化和发牌前按统一支持状态拒绝开局，错误包含对应规则 ID。
3. 剧本只包含组合一方时不命中该条规则。14 个 A 组角色仍能在不含这些对手的合法剧本中使用，不因本次登记被整体封禁。
4. 已支持的七条规则继续通过既有阶段端口结算。公开数据仍仅包含描述、版本与支持状态；来源实例、实际选人及私密证据不进入公开台账。

本轮没有改动 core、room 的生产代码，没有增加角色 ID 判断，也没有把一张特殊角色名单藏入上游工具后供引擎调用。匹配依据仍是角色层注册的 `participants` 与通用 `support` 字段。

## 后续四条的接入方向

### 瘟疫医生／恐惧之灵：能力授予

先建设通用的能力实例授予与撤销流程：宿主身份、执行能力、授予来源和实例状态分别记录。同一爪牙保留原有能力，同时运行新增能力；目标记忆、匿名公告和胜负因果属于各自恐惧之灵实例，不能直接复制或共享另一个角色的私有 `state.fearmonger`。

相克策略只负责把“说书人本应获得某能力”的请求转换为“向合法爪牙授予该能力并私密通知”的计划，实际授予由通用管道完成。需要明确醉毒、死亡、重复获得、来源离场和换角后的保留与清理，再把 `unsupported` 改为实际支持状态。不能用把玩家改成恐惧之灵的方式替代附加能力。

### 维齐尔／恐惧之灵：关联选择与命令授权

恐惧之灵插件在选择确定后发布有能力实例和行动因果的内部选择事实；相克消费这项事实，安排所需唤醒并私密告知合法维齐尔实例。不得从外部读取 `state.fearmonger`，也不得以公开公告反推目标。唤醒归因、醉毒、死亡、借用和重新选人应单独验证。

维齐尔未来的立即处决命令应统一经过通用权限检查；相克按相关选择证据限制目标。房间、AI 与直接引擎调用均复用同一入口。限制只针对立即处决能力，不应变成禁止正常提名、投票或普通处决。

### 利维坦／农夫、暴乱／农夫：非致死触发

先把农夫的接力效果提取为农夫插件内部的共同执行函数，再由角色声明可接受的外部触发。真实夜死仍通过 `onDeath` 调用，正式相克通过通用显式触发请求调用。不要伪造 `DeathEvent`、临时杀死再复活、直接修改 `alive`，也不要让引擎认识 `farmer`。

通用请求需要携带来源实例、目标、日夜、原因和幂等标识；目标插件验证自身能力与状态，统一换角管道执行接力并通知。利维坦／暴乱一侧负责夜间选择与跨夜去重，相克策略负责请求转换；每条规则分别维护来源化状态。候选资格、借用／模拟、醉毒、死亡、换角及多实例必须覆盖。暴乱涉及多个能力持有者时须结合其完整规则核实选择归属，不能直接套用单恶魔假设。

这四条分别需要能力授予、关联选择／立即处决、非致死触发三类能力。本轮只登记缺口，不提前加入没有使用方的通用端口。后续每次启用一条，都必须同时交付对手插件、对应通用管道、策略实现、生命周期回归和版本升级；仅修改 `support` 不构成完成。

## 验证记录

新增 [experimental-a-interactions.test.ts](https://github.com/ClockwiseDisguise/The-TickTale/blob/fc3b997e152db53181798b66ea404b6e8e9b991b/packages/characters/test/experimental-a-interactions.test.ts)，验证公开台账与正式注册表一致、四个组合的实际开局拦截、仅有一方时不误拦，以及 14 角色共同进入合法剧本。测试用局部空插件模拟未来对手注册，不把这些空插件加入正式角色清单。先观察到缺少四条登记导致的 5 项预期失败，补齐后 10 项通过。

| 本轮检查 | 结果 |
| --- | --- |
| characters 全量 | 69 个文件、1,021 项通过，包含新增 10 项与原七条相克回归 |
| content 全量 | 7 个文件、40 项通过、1 项既有跳过；包含条款资产摘要篡改拒绝 |
| room 定向 | 公开规则快照与白天能力架构检查，2 个文件、2 项通过 |
| 发布脚本 | `node --test scripts/ai-release.test.mjs`，1 项通过；版本与条款变更进入发布指纹，篡改仍被拒绝 |
| 类型检查 | characters、content 两包 `tsc -p tsconfig.json --pretty false` 通过 |
| 文档与格式 | 涉及文档的 58 个本地链接与 `git diff --check` 通过 |

本轮相关测试合计 1,064 项通过、1 项既有跳过。新增测试直接调用真实引擎和官方注册表验证拦截，没有替换通用相克分发。代码复核另行核对了官网四条原文、目录归属、参与方 ID、支持状态和资产摘要。

在各包目录使用已安装的执行入口运行测试：characters 为 `node node_modules/vitest/vitest.mjs run --reporter=dot`，content 增加 `--fileParallelism=false`，room 指定 `test/interaction-rules.test.ts test/day-ability-architecture.test.ts`。本轮没有重跑未改动的其他后端包全量，也没有进行前端构建或部署。
