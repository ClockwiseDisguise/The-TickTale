# 第三阶段后端实施计划

> For agentic workers: 使用 subagent-driven-development 逐任务实施，并对每批任务独立审查。

**Goal:** 实现 Phase 3 的八个角色及其开局、换角、提名、投票、盲投和相克全链路。

**Architecture:** 角色只声明能力与策略；核心处理通用生命周期，房间和协议承接通用能力及可见性，不按角色 ID 分支。按 3B → 3A → 3C 顺序稳定共享接口，最后统一注册、资料和验收。

**Tech Stack:** TypeScript、Vitest、Zod、现有 core / characters / room / protocol / content / server。

**Spec:** [05-phase3-roles-plan.md](05-phase3-roles-plan.md)，并以核对的官网当前修订纠正规则草案；所有差异写入实施报告。

## Global Constraints

- 已有 main 工作区为 `D:\WuPerson\Study\Project\ClockwiseDisguise\The-TickTale`；不新建分支或工作树，不覆盖并行改动。
- 保留用户新增的 05 方案及 README 修改；本轮未要求提交推送，实施者不自行提交。
- 角色：Engineer、Hatter、Kazali、Golem、Banshee、Vizier、Organ Grinder、Leviathan，目标正式注册数 125。
- 前端专用操作面板暂缓；必须贯通协议、房间及 AI 正常后端入口，兼容旧投票请求。
- 主能力、借用/模拟能力、GrantedAbility、说书人虚拟载体一致支持；禁用与各实例醉毒策略不得被绕过。
- 不在引擎或房间新增直接/间接角色 ID、角色名、角色状态键判定。相克按官网归属角色文件夹注册。
- 用生产路径测试先红后绿；每批跑相关类型检查和回归，全量结果区分既有失败。

### Task 1: 白天策略与三角色（Batch 3B）

**Files:** core 的 day/nomination.ts、day/voting.ts、day/day-bus.ts、plugin/hooks.ts、plugin/contract.ts、engine 接线；新增 townsfolk/banshee.ts、outsiders/golem.ts、minions/vizier.ts；相关 owner 相克与新增测试。角色总注册和 content 由 Task 5 统一处理。

**Interfaces:** 提供通用提名/投票资格解析、计票后能力窗口和必要的引擎查询，供 Task 3–4 使用。角色策略采用以下语义，可因真实调用链细化接口：

```ts
interface NominationPolicy { maxNominationsPerDay?: number; maxNominationsPerGame?: number; allowWhileDead?: boolean }
interface VotePolicy { maxVotesPerNomination?: number; consumeDeadVote?: boolean }
type VoteAnswer = 'inFavor' | { votes: number };
// onPostVote 收到原始举手/所投票数与结算票重，返回 immediateExecution 或无结果。
```

- [x] 先写生产 core 用例：已死亡的普通玩家不能提名；已公开激活的通用测试能力可在一日提名两次；新日恢复日次数但不恢复整局次数；2 票不消耗死票，非法票数拒绝；0 票不会视为举手。
- [x] 落地策略聚合与事件窗口，确保贞洁者等提名打断、猎手打断投票、管家票重、死亡登记、旧 `inFavor` 行为不退化；公共可尝试入口与真实效果资格分离，不能通过探测入口泄露真实角色/醉毒。
- [x] 实现 Golem：登记非恶魔时是能力击杀，提名仍继续投票；终身次数遵守核对的官网醉毒口径。实现 Banshee：仅真实恶魔击杀且死亡时有效激活，公开公告，任意提名 0/1/2 票、复活重置。实现 Vizier：首日黎明公告、白天防死、统计实际举手而非最终票重、结算后可选择立即处决。
- [x] 核对 Golem/Banshee/Vizier 官网和全部相克。对已实现对手落地策略；未实现对手显式 unsupported。维齐尔/传教士及侍臣保留白天防死的特殊规则放在相克中，不能靠全局跳过禁用绕过。
- [x] 新测试和 core/characters 类型检查通过；报告新增接口、规则修正、文件与尚需 Task 4 接入的房间边界。

### Task 2: 原子换角与两段式开局（Batch 3A）

**Files:** core/rules/role-change.ts、engine/context.ts、engine/game-engine.ts、rules/setup*.ts、rules/random-setup.ts、night/*；新增 engineer.ts、hatter.ts、kazali.ts；相关 owner 相克和测试。

**Interfaces:** 新 `ctx.changeRoles(mutations)`，批量终态校验、旧实例清理、一次提交、新角色初始化和统一通知；复用同一实现供单人 changeRole。可声明的开局前置夜间设置阶段先于普通角色初始化和邪恶互认，供 Kazali 选择爪牙。任何 observer 不得读到部分提交的角色表。

```ts
type RoleMutation = { seat: number; nextRole: string };
// changeRoles(mutations: readonly RoleMutation[]): Promise<void>
// 无效终态必须在任何旧能力收尾、真相日志和状态变更之前拒绝。
```

- [x] 先写互换两个在场角色、终态重复/相克拒绝无副作用、旧 grants/效果清理、保留阵营、所有 onRoleChanged 看到终态的回归，再实现批量入口。
- [x] 实现通用前置设置声明，发牌后的 Kazali 首夜先选完整爪牙方案，再初始化留下的善良角色和新爪牙并互认；准备校验和随机生成都允许前置阶段无爪牙。替换掉 Bounty Hunter/Huntsman/Choirboy 等设置角色不能残留设置副作用。
- [x] Engineer 每局一次选择完整同类型角色方案，说书人映射座位；Hatter 仅死亡瞬间触发、当夜收齐选择后原子提交、默认同类型；Kazali 仅开局分配基础爪牙数，局中获得不重选，后续夜杀。
- [x] 核对官网相克与自定义重复规则；无效批量方案能重新选择，不产生部分换角；复用 Task 1 的通用能力存在性规则。
- [x] 类型检查、生产开局/夜间/授予/批量换角回归通过并输出接口与生命周期报告。

### Task 3: 盲投策略与无夜杀恶魔（Batch 3C）

**Files:** core/day/voting.ts、journal/index.ts、view/projector.ts、engine/game-loop.ts；新增 minions/organ-grinder.ts、demons/leviathan.ts；相关相克及测试。

**Interfaces:** `passive.voteVisibility` 返回 `blind | public`；每次投票固定当次可见性并保存在会话/日志元数据，供 Task 4 跨房间与 AI 脱敏。必须保留原始举手供 Vizier、Butler 等结算，不能以脱敏数据驱动真实结算。

- [x] 先写盲投下公开日志、公开待处决、票数/平票结果、已消费死票不会泄露的回归，再实现可见性策略；真实计票不变，死票不能重复使用。
- [x] Organ Grinder 每夜选择自醉至黄昏，按有效能力决定 blind/public；清理须覆盖死亡、换角和授予撤销，Butler 及 Alchemist 相克保持独立策略。
- [x] Leviathan 无普通夜杀，黎明公告、统计登记善良者被处决（不要求死亡）、第五日黄昏判胜；与 Heretic/Politician/延迟终局按既有四阶段协作。
- [x] 逐条落地 Farmer/King/Mayor/Exorcist/Monk/Innkeeper/Ravenkeeper/Sage/Soldier/Banshee 等官网相克；Hatter/Pit-Hag 禁止第五日后创造。不得硬编码所有依赖夜杀角色的补偿名单到引擎。
- [x] 在真实 core 投票、处决、夜间及相克路径验证通过并交付投影字段契约。

### Task 4: 房间、协议与 AI 完整接线

**Files:** room/game-session.ts、room-manager.ts、game-command.ts、action-card-state.ts、投影；protocol/dto/game*.ts；server/application/rooms/view-mapper.ts 和 ai-player/runtime；必要 Web 类型/消息兼容。

- [x] 房间正常入口允许合法死后提名和两票；旧 raised/useDeadVote 请求继续工作，新 `votes` 请求必须按当前能力校验，重连仍保持已封票事实与幂等。
- [x] 盲投期间玩家/旁观者/AI/操作卡/日志分页/重连均不能看到他人举手、总票、最高票、待处决或可推断的死票消费；说书人保留明细，真正处决仍公开。
- [x] 用同一数据源驱动可见提名/投票能力，更新 AI 合法候选和数值答案；不要在房间添加八个角色的判断。
- [x] 真实 RoomManager → mapper → protocol 回归覆盖三类观察者、盲投切换和重复请求；必要时更新协议版本。

### Task 5: 正式注册、资料与相克清单

**Files:** characters/registry.ts、index.ts、interactions/index.ts，各 owner/index.ts；content 资料/策略/行动卡/manifest、release-refresh；docs 本目录。

- [x] 正式角色数达到 125，夜序和插件契约通过；按角色目录唯一注册全部相克，公开目录与运行策略一致。
- [x] 固定官网真实永久修订或明确记录仍欠缺的来源，不编造编号；新角色规则、策略和行动卡与实现口径一致。
- [x] 运行正式摘要刷新与内容校验；更新用户已有进度表并新增第三阶段实现报告，记录相对草案差异。

### Task 6: 独立审查与验收

- [x] 每批交独立审查：对照 brief、实际 diff 和生产调用链分别评价符合性/代码质量，重要问题修复后重审。
- [x] core 全量、新八角色及相克、房间/协议/AI 专项、content 校验和相关包类型检查；必要构建只验证兼容，不扩展前端功能。
- [x] 全量失败按完整测试名与阶段二基线比较；验收报告明确新失败、既有失败和未关闭边界，不把部分通过写成全部通过。
- [x] 不在本轮擅自提交、推送或创建分支，保留其它 chat 的工作。
