# 行动卡片统一与结算协作实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: 使用 `executing-plans` 逐任务执行；如执行会话已授权并行代理，可使用 `subagent-driven-development`。按下文“精简验证策略”检查改动，不把文档内的示例片段直接当作完整补丁。用户已要求精简测试，执行技能中的通用逐步TDD／反复全量回归模板不能覆盖这项要求。

**Goal:** 将本基线90角色的操作与回执统一到可恢复的卡片时间线，减少机械确认，保持后端结算顺序、认知权限和发布边界。

**Architecture:** 保留 core／characters 的规则入口；room 统一生成步骤读模型、处理自动确认和公开发布；protocol 提供严格分权的卡片 DTO；web 只渲染合法选项并提交意图。先补行动关联，再改变操作数量，最后迁移登记和公开声明。

**Tech Stack:** 现有 TypeScript、React、Vite、Zod、Vitest、pnpm workspace；Node >=22；不新增状态机、动画、数据库或表单依赖。

**Spec:** [design-detail.md](./design-detail.md) 与四份逐角色矩阵；视觉依据 [design.md](./design.md)。

## 2026-12-06 续批执行清单

本节与 [progress.md](./progress.md) 是当前执行台账；后文各任务的原始步骤、示例提交与可选测试位置保留为计划依据，不以未执行的示例 Git 提交表示功能欠缺。

- [x] 保护预览三态接入说书人确认，保留旧布尔字段兼容与真实死亡管道。
- [x] 历史先加载最近阶段，按回看阶段／旧日志请求补页，保留完整消息与授权边界。
- [x] 说书人等待、编辑、常规确认与实际送达按明确因果衔接；独立裁量和逐刀不折叠。
- [x] 对照实际插件、入口、候选和状态逐项审计 90 角色，分别保存四份审计记录。
- [x] 私访、公开声明、组合信息、等待空态及旧日志接入逐状态文案；修正选择／内容／信息回执的时态。
- [x] 持久化授予操作与明确刀次，送达历史独立记录接收者；玩家图标不泄露酒鬼／疯子真实来源。
- [x] 修补匠／和平主义者显式二选一；选择原语不自行默认唯一候选。
- [x] 汇总本轮受影响测试、集中类型与构建、独立只读复核，以及审计文档和链接检查；证据见 validation.md，已知口径差异见 audit-summary.md。

用户最新指令已取消本轮视觉检查，改为优先核对实际操作与文案；不再执行后文的视觉补验步骤。当前共享工作区保留未提交状态，不在此轮提交、推送或合并。窄兼容差异见 [audit-summary.md](./audit-summary.md)。

## 全局约束

- 日期：2026-12-06。此文件保留完整实施清单；逐阶段完成范围以 [progress.md](./progress.md) 为准，检查证据见 [validation.md](./validation.md)。部分任务分批完成，不能据单项代码落地宣称整份计划验收完成。
- 当前工作区有其他未提交实现，开始执行先检查差异，不重置、不批量覆盖、不提交无关文件。
- 新增提交采用 `<英文简写>. <中文说明>`，如 `feat. 新增行动步骤投影`；正文中文。
- 前端不导入规则引擎运行时代码，不解析中文 prompt 判断权限、候选、自动确认或结算。
- 卡片五类、折返选择、`allowedCounts`／`allowedGroups`、原有色彩和字体保留。
- B 开关默认 `true`，只影响下一决策点；C 与信息裁定题不被常规自动策略跳过；既有自动被动／固定通知继续自动，不新增确认点。
- 珀／沙巴洛斯逐刀；普卡分离夜醒与旧毒结算；既有耗次、模拟、保留能力、相克规则不变。
- 玩家“选择已提交”只代表受理；完成只取安全边界，信息只取实际送达。私密字段不下发。
- 公开揭示固定2250ms，由服务端发布时间决定；动画220ms，不控制引擎执行。
- 保留实时魔典权限回收和原观看账户既有历史快照权限，不新增通用卡片携带完整魔典。
- 新代码文件为本计划指定新增目标；现有文件必须先阅读再修改。计划中的类型与函数均为目标接口，未声明已存在。

## 精简验证策略（按用户要求）

- **只验证本批改动影响的行为。** 开发中运行相关用例或测试文件；相邻任务涉及同一链路时合并验证，不每完成一个任务就重复跑整套。代码及依赖未变化、没有新疑点时，沿用已通过结果。
- **优先复用已有测试。** 仅在新行为或关键风险没有覆盖时补用例；不按任务数、组件数、角色数新增测试文件。下文测试位置是可选落点，不要求全部创建、执行。
- **界面与文案从简。** 文案、尺寸、颜色等可逆改动不单独写单测、快照测试或CSS断言；在T05合并做一次桌面＋窄屏人工检查，键盘和放大文字顺路检查。后续只复查有变化的部分。
- **按机制选代表场景。** 90角色矩阵是需求与排查清单，不逐条翻译成90套端到端测试。角色／信息类型完整性用类型穷尽检查或一项数据驱动校验；规则测试覆盖实际改变的机制，复用已有角色专测。
- **保留四组关键验证：** 结算顺序与耗次；私密字段及公开发布边界；重复请求／重连不重复执行；登记候选、作用域与失效版本。每组由最接近责任层的测试覆盖，不在core、room、server、web逐层重复同一断言。
- **不强制每项先失败再通过。** 修复实际缺陷时保留能复现问题的回归用例；普通迁移完成后运行相关检查即可。示例中的简单辅助函数不另建一套与实现相同的单测。
- **收尾集中检查。** T15运行一次 `pnpm typecheck` 和 `pnpm build`，复用本次实施已通过且未失效的定向测试结果；本地不默认执行全仓 `pnpm test`。只有失败、跨模块未知影响或仓库明确要求时扩大范围；既有CI必需检查照常。

测试运行示例：`pnpm --filter @ticktale/room exec vitest run test/day-declarations.test.ts -t '实际用例名'`；相关用例无法可靠筛选时才运行该文件。不要为了形式上的“阶段验收”重复跑同一版本。

## 1. 分阶段交付及依赖

| 阶段 | 任务 | 可验收交付 | 合并条件 |
| --- | --- | --- | --- |
| P1 关联与展示 | T01—T05 | 分权卡片数据、完整历史、五区骨架、折返与双轴导航 | 原结算次数不变，能回归现有流程 |
| P2 确认减负 | T06—T08 | A重复确认清理、B策略、纯预览与被动子卡 | 手动／自动语义对照一致 |
| P3 信息合并 | T09—T11 | 纯登记候选、信息计划、主观双栏、90角色映射 | 当前信息查询合并登记；白天事件登记保留原时点；未迁移仍可操作 |
| P4 声明与收尾 | T12—T15 | 私密结算、统一揭示、跨出口安全、定向回归 | 数据与可见时序关键对照通过 |

依赖：T01→T02→T03→T04→T05；T06依赖T01/T02；T07依赖T06；T08依赖T02/T06；T09依赖T01；T10依赖T09/T04；T11依赖T04/T10；T12依赖T09/T10；T13依赖T12；T14依赖全部；T15为最终门。T11的普通文案接线可以提前，但涉及尚未完成的协议不能先切换线上默认。

执行前可在独立 worktree 开分支 `codex/action-cards-unification`，路径遵守应用的 worktree 约定；用户已有工作区中的未提交角色扩展是本规格基线，不能创建只含旧 HEAD 的 worktree 后误当同一基线。执行者需先决定如何携带这些已授权依赖，禁止自行提交整份工作区来搬运。

## 2. 文件职责与接口总表

| 新增文件 | 单一职责 | 主要出口 |
| --- | --- | --- |
| `packages/protocol/src/dto/action-cards.ts` | 卡片、内容、权限联合 schema | `actionCardSchema`、`ActionCardDto` |
| `packages/core/src/action/presentation.ts` | 领域行动关联与确认策略类型 | `ActionPresentationRef`、`ConfirmationPolicy` |
| `packages/room/src/action-card-state.ts` | 将授权事实与待办投影成稳定卡片 | `createActionCardState` |
| `packages/room/src/routine-confirmation.ts` | 确定性确认调度与版本捕获 | `createRoutineConfirmationControl` |
| `packages/core/src/registration/registration-options.ts` | 只读登记可能性与作用域提交 | `RegistrationScope`、`RegistrationCandidate` |
| `packages/characters/src/ability/information-plan.ts` | 信息计划校验及选项／依据绑定 | `resolveInformationPlanAnswer` |
| `packages/characters/src/ability/subjective-information.ts` | 参考／实际告知复合答案 | `validateSubjectiveAnswer` |
| `packages/room/src/declaration-presentation.ts` | 公共声明发布时钟及严格投影 | `createDeclarationPresentation` |
| `apps/web/src/features/game/actions/ActionCardShell.tsx` | 统一五区结构 | `ActionCardShell` |
| `apps/web/src/features/game/actions/ActionDeck.tsx` | 浏览位置、双轴、焦点 | `ActionDeck` |
| `apps/web/src/features/game/actions/actionCopy.ts` | 公共状态、提示与结果格式化 | `formatActionCopy` |
| `apps/web/src/features/game/actions/rolePresentation.ts` |90角色的显示策略映射 | `rolePresentation` |
| `apps/web/src/features/game/actions/InformationPlanAction.tsx` | 一次提交合法信息计划 | `InformationPlanAction` |
| `apps/web/src/features/game/actions/SubjectiveInformationAction.tsx` | 双栏复合编辑 | `SubjectiveInformationAction` |
| `apps/web/src/features/game/day/DeclarationFlowDialog.tsx` | 统一声明多阶段外壳 | `DeclarationFlowDialog` |

不新建全局角色规则表。`rolePresentation` 只包含文案键、显示布局和结果格式；候选与能力条件留在插件。`action-card-state` 复用现有 journal、role-interaction-state、grimoire 与发布流，不成为第二套可写游戏状态。

## T01：补齐行动关联和严格 DTO

**修改：** `packages/core/src/storyteller/decision-point.ts`、`packages/core/src/engine/context.ts`、`packages/core/src/plugin/plugin-context.ts`、`packages/core/src/journal/index.ts`、`packages/core/src/index.ts`、`packages/protocol/src/dto/game.ts`、`packages/protocol/src/index.ts`、`packages/protocol/src/version.ts`。

**新增：** 总表中的 `presentation.ts`、`action-cards.ts`。测试优先扩展 `packages/protocol/test/unified.test.ts`；行动关联随T02一起验证，不单建类型透传测试。

**输入：** 现有 `activeAction`、父行动、夜序进度及决策网关。**输出：** `ActionPresentationRef`、`ActionCardDto`，供T02映射、T04渲染。

- [ ] 在现有 `ctx.action.run` 建立的因果下分配 `stepIndex`；把 `actionId`、`parentActionId`、`groupId` 带到决定题，不能从玩家席位推断。
- [ ] 实现规格§4的 ID、状态、内容 schema；说书人／玩家使用严格判别联合。`storytellerDetails` 只允许说书人分支，`canSubmit=false`的历史不携带可消费题目。
- [ ] 增加授权 `phaseCompletion` 的协议与房间读模型字段，包含 `phaseKey/publicationId/completedAt`；它与说书人 settled 分离，玩家 completed 只能由安全阶段边界发布。
- [ ] 增加纯被动步骤事件关联；同一父行动内的多个死亡结果有不同 `cardId`。
- [ ] 用下述最小类型约束确认策略；旧确认没有字段时视为 required。

```ts
export type ConfirmationPolicy = 'routine' | 'required';
export interface ActionPresentationRef {
  actionId: string;
  parentActionId?: string;
  groupId: string;
  stepIndex: number;
}
// 扩展 QuestionSource；关联由宿主填入，客户端不得指定。
export interface ConfirmationMetadata {
  confirmationPolicy?: ConfirmationPolicy;
}
```

- [ ] 在协议测试补齐权限缺口：同一张说书人卡不能仅改 `viewer:'player'`就通过 schema；玩家卡携带 `reference`、`storytellerDetails`、私密真实role字段均拒绝。不同能力实例的卡片隔离在T02验证。
- [ ] 只运行 `packages/protocol/test/unified.test.ts` 中受影响的schema用例，不要求单独执行一轮预期失败。
- [ ] 同步协议版本：本日基线为12；本协议首次上线统一升到13，配套前后端一起发布。若实施前其他协议工作已升版，则以当时最新值加1，不回退版本。
- [ ] 提交：`feat. 新增行动卡片协议与因果关联`。

## T02：生成完整历史，不丢自动步骤

**修改：** `packages/room/src/role-interaction-state.ts`、`packages/room/src/game-session.ts`、`apps/server/src/application/rooms/view-mapper.ts`。

**新增：** `packages/room/src/action-card-state.ts`。测试复用 `packages/room/test/role-interaction-state.test.ts` 的夹具，只有该文件无法承载新读模型时才拆出 `action-card-state.test.ts`。

**输入：** T01关联、journal事实、当前 pending。**输出：** 以下读模型接口；玩家只处理已授权流，内部 ID 重新编号。

```ts
interface ActionCardState {
  observe(entry: JournalEntry): void;
  opened(decision: PendingDecision): void;
  project(viewer: { kind: 'storyteller' } | { kind: 'player'; seat: number }): readonly ActionCardDto[];
}
export function createActionCardState(): ActionCardState;
```

- [ ] 从现有 `role-interaction-state.test.ts` 的创建／接受／送达夹具扩展：一个 action 下连续三次 `choice.made` 必须产生三个步骤；目标分别保持，不用最终 `targets`覆盖所有卡。
- [ ] 加“自动确认在两次快照之间完成”用例：直接输入开始、选择、结算事件后投影，历史仍存在，不能依赖曾经调用过 `opened`。
- [ ] 实现按 action/step 绑定结果；`action.resolved`、`death.resolved`在说书人卡显示最终结果，玩家卡只处理本人已知事实。
- [ ] 覆盖同一阶段两条信息、首次互认与伪装、换角后新的能力实例、跨夜 `originActionId`、同角色多席位。
- [ ] 在现有 `actionState.complete` 对应的夜间运行完成边界产生阶段完成记录并接入发布／恢复，不以 `action.resolved` 推导玩家完成；delivered 消息不被 completed 覆盖。
- [ ] 第三方消息按 `recipientSeat` 独立建卡，无 `displayRole` 时使用授权通知信息；守夜人通知不能借接收者自己的 action 拼接，不能增加其自身夜醒计数。
- [ ] 覆盖授予操作的待办＋已提交历史：当前 `chooseFor` 历史 `displayRole` 可能是来源角色；投影按接收者当时认知重建安全标题和granted标记，理发师来源不得在历史泄露。同步检查重连／分页，不能只修pending。
- [ ] 接入当前会话快照和日志恢复；只读地图可重建，角色规则仍在原代码。授权分页沿现有 journal／seatHistory 不另开无鉴权历史接口。
- [ ] 运行承载本次新增断言的房间测试；仅server映射有未覆盖分支时补跑 `test/rooms/view-mapper.test.ts` 对应用例，不重跑未改变的送达测试。
- [ ] 提交：`feat. 按行动步骤生成授权历史卡片`。

## T03：远程适配与草稿状态改用稳定步骤

**修改：** `apps/web/src/features/game/adapter/projectSnapshot.ts`、`adapter/createRemoteAdapter.ts`、`adapter/decisionDrafts.ts`、`model.ts`、`night/useActionDraft.ts`。

**测试落点：** 优先扩展 `apps/web/test/game/remote-adapter.test.ts`；底栏状态缺口再放入 `night-receipt-status.test.tsx`，不另建重复的reconciliation测试。

**输入：** T02卡片 DTO。**输出：** 以 `cardId`为展示身份，以 `decisionId+revision`为可提交草稿的前端状态。

```ts
export function draftKey(card: Pick<ActionCardDto, 'cardId' | 'decisionId' | 'revision'>): string {
  return `${card.cardId}:${card.decisionId ?? 'readonly'}:${card.revision}`;
}
```

- [ ] 测试移除按 `actorId`匹配待办的依赖：同座位保护来源与被查玩家、同夜换角、同一角色两席互不串题。
- [ ] `send()`成功只进入 submitting；等服务端受理回执才冻结为 accepted。网络错误保留草稿；重连读取服务器状态后判断是否已消费。
- [ ] 玩家 `accepted → completed` 只读房间安全完成状态；收到信息可以进入 delivered，但不把后台保护子卡的状态带到玩家。
- [ ] 只有候选变化清除非法项；相同版本重新广播不清空输入。历史翻页不把新草稿写进旧卡。
- [ ] 只运行改动涉及的适配／回执用例；同一重连和受理语义不再从组件层复制整套房间测试。
- [ ] 提交：`refactor. 按稳定步骤同步行动草稿与回执`。

## T04：统一五区骨架和文案基础

**新增：** `ActionCardShell.tsx`、`actionCopy.ts`、`actions/action-cards.css`。不为外壳结构、样式和文案单建测试文件。

**修改：** `night/ActionFrame.tsx`、`night/ActionCard.tsx`、`night/TypedDecisionAction.tsx`、`night/SectsDecisionAction.tsx`、`night/NightInformation.tsx`、`game.css`、`night/night-actions.css`。

**输入：** T03的展示与权限状态。**输出：** 五区 shell；原有角色表单通过 slot 渐进接入。

```tsx
type ActionCardShellProps = {
  header: React.ReactNode;
  prompt: React.ReactNode;
  choice: React.ReactNode;
  footer: React.ReactNode;
  contentMode?: 'standard' | 'editor';
} & (
  | { viewer: 'player'; effects?: never }
  | { viewer: 'storyteller'; effects: React.ReactNode }
);
```

- [ ] 在T05合并人工检查：玩家分支无特殊效果区；等待／编辑／提交／历史复用同一外壳；提交后目标代币不消失。私密字段不下发由T01/T02自动测试负责。
- [ ] 实现规格§9的桌面固定格与紧凑例外，样式使用现有变量；选择区编辑模式允许扩展，底部主按钮独立。
- [ ] Header只保留角色名；说书人显示来源玩家，玩家不重复自己的头像昵称；错误提示不撑开普通卡的主布局。
- [ ] 离散值先选再提交；长选项使用纵向单选列表。按已迁移题型替换原生 select。原始 JSON 入口的删除以对应 typed form 就绪为前提：当前渔夫建议／造谣者真伪仍依赖 freeform，T11迁移前保留旧渲染路径，不能先让已支持角色变成“暂不支持”。未知的新类型显示明确不支持态，不另增 JSON 兜底。
- [ ] `formatActionCopy(key, variables)`按规格公共表渲染，玩家变量必须已授权；不接受拼接后的 raw reference。
- [ ] 仅当修改表单提交逻辑时运行 `test/game/typed-decision-ui.test.tsx` 的对应场景；纯外观改动不追加测试命令。
- [ ] 提交：`feat. 统一行动卡片骨架与状态文案`。

## T05：双轴导航、折返与玩家时间线

**新增：** `actions/ActionDeck.tsx`、`actions/useActionDeck.ts`。导航视觉并入人工检查；只有草稿丢失／历史错位等状态风险缺覆盖时补最小用例。

**修改：** `night/NightQueue.tsx`、`panels/MyRolePanel.tsx`、`panels/DecisionsPanel.tsx`、`selection/SelectionBanner.tsx`、`selection/SelectionChoices.tsx`、`mobile/MobileSelectionDock.tsx`。

**输入：** T03卡片、T04外壳。**输出：** 可控浏览游标；引擎执行位置只读。

```ts
export type DeckCursor = { groupId: string; cardId: string };
export function movement(before: DeckCursor, after: DeckCursor): 'x' | 'y' | 'none' {
  if (before.cardId === after.cardId) return 'none';
  return before.groupId === after.groupId ? 'y' : 'x';
}
```

- [ ] 合并检查同组子卡走Y、跨组走X；浏览历史时追加待办不改变游标，回到当前定位正确，不给 `movement` 分支单独写镜像测试。
- [ ] 渲染6个初始阶段Tab、未来禁用、超过3天追加；夜间插队／跳过／换角后条目ID稳定。
- [x] 合并技能操作、已提交选择和信息卡；能力说明固定在角色图标下方展示，能力日志保留入口，身份变化按送达时间进入时间线。
- [x] 玩家卡片按互动组合：`actions/playerTimeline.ts`将五类选人信息结果及赌徒／洗脑师／麻脸巫婆的顺序选题在原卡更新；外层ID保持首题锚点，命令绑定当前题ID。原生卡片和分页日志只按共同eventId桥接独立行动编号；缺失或歧义不猜关联。多刀、重复消息、身份及他人通知保持独立。
- [ ] 农夫继任等身份消息目前被 `NightInformation.tsx` 排除；合并后只留一份授权身份卡，保留实际阵营，不从角色类别重算。新角色／通知尚未升级渲染前沿旧路径可用。
- [ ] 补多选满额提示、`allowedCounts=[0,2]`、合法组合、单选替换与取消还原；只改变显示提示，不重新定义选择规则。
- [x] 赌徒、洗脑师、麻脸巫婆顺序选人／选角色按原决策分别提交，同卡展示进度：第一题受理后锁定并执行原 `onChosen` 再开第二题；不得把未定义的复合答案交给旧单题协议。
- [x] 键盘左右键切阶段；Tab与卡片之间的28px工具栏按钮切子卡；减少动画下状态发布一致。
- [ ] P1结束合并做一次桌面1280px、窄屏390px及200%缩放检查，包含折返、满额提示、键盘和历史导航；320/768px仅在发现断点问题时追加。T03已有的回执测试不因布局接入重复执行。
- [ ] 提交：`feat. 接入双轴行动导航与玩家时间线`。

## T06：服务端常规确认策略与开关

**新增：** `packages/room/src/routine-confirmation.ts`、`packages/room/test/routine-confirmation.test.ts`。

**修改：** `packages/characters/src/ability/ability.ts`、routine调用角色；`packages/room/src/game-session.ts`、`storyteller-control.ts`、`room-manager.ts`；`packages/protocol/src/dto/preparation.ts`、`dto/game.ts`、`envelope.ts`；`packages/communication/src/ports.ts`；`apps/web/src/features/game/preparation/SettingsPanel.tsx`、`adapter/createRemoteAdapter.ts`。

**输入：** T01策略元数据、当前房间设置、pending gateway。**输出：** 准备／局中共用的 `room.setRoutineConfirmation` 命令，载荷 `{roomId, confirmRoutineActions}`；设置由房间说书人权限校验，不排在等待回答的长命令后。

```ts
export function shouldAutoConfirm(
  policy: 'routine' | 'required' | undefined,
  capturedConfirmRoutineActions: boolean,
): boolean {
  return policy === 'routine' && !capturedConfirmRoutineActions;
}
// 在实际gateway用例中验证策略，不为此布尔表达式单建镜像测试。
```

- [ ] 用实际gateway验证：设置关闭后无需浏览器也推进；信息题、胜利确认、魔典题仍挂起；已开题热切换不自动消费。用参数化用例复用夹具，不逐题搭建整局。
- [ ] 开立题目时捕获设置版本；routine用固定 `{confirmed:true}` 经原校验和记录入口回答，不跳过插件后续执行复核。
- [ ] 控制优先级为 routine、当前人工／AI授权者；使用决策ID及控制版本抵御双窗口和过期AI响应。
- [ ] 回答幂等层存 `(decisionId, canonicalAnswer, disposition)`；相同重传读结果，不同重传拒绝，不改变core网关“仅挂起题可回答”的语义。
- [ ] 覆盖设置持久化／初始化路径；现有房间缺字段时默认true。新增UI成功提示固定为规格§3.2原文。
- [ ] 运行 `test/routine-confirmation.test.ts`，覆盖自动推进、策略边界及重复回答；只有协议命令校验缺覆盖时补跑protocol对应断言，不顺带重跑历史、送达和UI套件。
- [ ] 提交：`feat. 支持服务端常规行动自动确认`。

## T07：移除 A 类重复确认，保留顺序与耗次

**修改：** `packages/characters/src/townsfolk/innkeeper.ts`、`sailor.ts`、`packages/characters/src/demons/shabaloth.ts`；审查 `ability/ability.ts`、其他附录标A的调用；前端对应表单。

**测试落点：** 复用 `packages/characters/test/bmr-maladies.test.ts`、`bmr-multi-demons.test.ts`；手动／自动参数化对照放入原夹具，不另建等价性测试体系。

**输入：** 已受理的实质选择。**输出：** 一次选择后进入原效果代码；手动和自动语义一致。

```ts
// 旅店老板／水手的目标结构：保留choose与所有后续状态复核。
const target = await chooseBmrDrunk(ctx, candidates, prompt);
// 此处删除重复confirmAction，不删除以下来源有效性分支。
if (impaired(ctx) || !ctx.self.alive || !ctx.ability.active) return;
// 后续继续沿各角色原有effect事务和结果记录；不得复制通用替代实现。
```

- [ ] 将“选择说书人醉酒目标后还需confirmation”的旧测试改为断言一次裁量即可执行，并保留其“来源改变不生效”断言。
- [ ] 沙巴洛斯反刍不再二次确认，但当前死亡、前夜资格、来源有效仍逐项检查。
- [ ] 珀／沙巴洛斯多刀只由T06省机械确认，玩家选择与死亡管道交替保持；三刀输入不改为一个数组一次提交。
- [ ] 对比规范化领域结果：玩家状态、效果、耗次、死亡事件顺序、信息内容相同；忽略明确删除的确认审计，不忽略登记和死亡原因。
- [ ] 只运行上述文件中改动角色和多刀顺序的用例；手动／自动同输入对照覆盖共享确认机制，不对每个机械确认角色重复整局。
- [ ] 提交：`refactor. 合并重复确认并保留逐步结算`。

## T08：纯保护预览与实际被动结果卡

**修改：** `packages/core/src/engine/context.ts`、`plugin/plugin-context.ts`、`death/death-resolver.ts`、`death/stages/collect-prevention.ts`、保护插件；`packages/room/src/action-card-state.ts`。

**测试落点：** 在现有 `packages/core/test/death-resolver.test.ts` 或 `packages/characters/test/bmr-death-abilities.test.ts` 的实际context夹具中补纯预览断言，不默认新增独立测试文件。

**输入：** 只读权威快照。**输出：** `DeathPreview`不调用真实裁量；最终子卡由实际结果生成。

```ts
export type DeathPreview = {
  state: 'knownProtected' | 'knownUnprotected' | 'needsRuling';
  reasons: readonly { sourceSeat: number; roleId: string }[];
};
// 检查预览的可观察副作用，使用该测试文件中的真实context/gateway夹具。
const before = { entries: state.journal.entries.length, pending: gateway.pending().length };
await context.preview.death(target);
expect(state.journal.entries.length).toBe(before.entries);
expect(gateway.pending().length).toBe(before.pending);
```

- [ ] 提供保护只读判定入口；需要陌客／间谍裁量的茶艺师返回needsRuling，不调用 `registration.identity`。
- [ ] 真结算继续使用原裁量钩子与死亡管道；既有自动保护两模式均不新增等待。若旧流程已有manual观察点，确认后重新读取条件。多个保护合并原因，穿透不显示“已挡刀”。
- [ ] 实际结果记录来源者与受保护者不同字段；子卡Header不能把目标头像配成来源角色。
- [ ] 必验预览不写日志／不新增pending／不耗次，和一组需要登记的茶艺师场景。保护者先死、穿透、替死、保留能力等复用既有用例，仅相关实现有变化时执行。
- [ ] 运行本任务新增或修改的用例；若T07与T08都修改多刀依赖链，完成后合并跑一次相应顺序回归。
- [ ] 提交：`refactor. 分离死亡预览与实际保护裁定`。

## T09：新增登记纯候选与信息计划

**新增：** `packages/core/src/registration/registration-options.ts`、`packages/characters/src/ability/information-plan.ts`。登记复用 `packages/core/test/identity-registration.test.ts`；新计划契约集中到 `packages/characters/test/information-plan.test.ts`，供T10继续扩展。

**修改：** `registration/identity-registration.ts`、`registration/registration-context.ts`、`plugin/hooks.ts`、`engine/context.ts`、`characters/src/ability/register-as-role.ts`、`outsiders/recluse.ts`、`minions/spy.ts`；protocol typed form及server mapper。

**输入：** 规格§6只读查询快照和现有登记规则。**输出：** `InformationPlan`、`InformationPlanAnswer`（逐字段沿规格），以及以下服务器函数：

```ts
interface RegistrationScope {
  actionId: string; actionKey?: string; queryId: string;
  askerSeat: number | null;
  abilityRole?: RoleId; abilityInstanceId?: string; abilityMode?: 'actual' | 'simulated';
  targetSeat: number; reading: 'role' | 'alignment'; purpose?: RegistrationPurpose;
  authorityRevision: string; eventRecordId?: string;
}
interface RegistrationCandidate {
  targetSeat: number; reading: 'role' | 'alignment';
  role: string; team: string; alignment: 'good' | 'evil';
}
export function resolveInformationPlanAnswer(
  plan: InformationPlan, answer: InformationPlanAnswer,
): InformationOption {
  if (answer.planId !== plan.id || answer.revision !== plan.revision) throw new Error('stale information plan');
  const option = plan.options.find(value => value.id === answer.optionId);
  if (!option) throw new Error('unknown information option');
  const variant = answer.registrationVariantId ?? plan.defaultVariantByOption[option.id];
  if (option.registrationVariantIds.length && (!variant || !option.registrationVariantIds.includes(variant)))
    throw new Error('invalid registration variant');
  if (!option.registrationVariantIds.length && answer.registrationVariantId !== undefined)
    throw new Error('unexpected registration variant');
  return option;
}
```

- [ ] 验证候选枚举不增加pending／日志；同作用域重复读取一致，不同查询独立；醉毒登记者只返回真实身份。已有相同断言直接复用。
- [ ] `queryId`由逻辑读取批次创建并复用，缓存键保留上面的全部身份；权威快照令牌覆盖既有缓存全部状态，不能只看effects revision。覆盖哲学家借用／模拟、能力新实例、气球驾驶员两种purpose、同目标不同reading以及不同白天事件。
- [ ] 新增只读候选钩子与宿主适配，复用现有允许的角色／阵营规则；旧 `onIdentityRegistration` 保留供未迁移流程使用。
- [ ] 实现服务器variant表，按最少改变真相稳定默认；有多个依据时提供摘要供同卡展开。版本不一致时不写登记。
- [ ] 验证全部答案后一次提交登记，再走原信息发布。无依据的健康真信息不制造登记记录。
- [ ] 数字结果按结果聚合依据，组合信息沿现有合法组合限制；超过协议预算走服务端筛选表单，不能截断候选。
- [ ] 运行 `test/identity-registration.test.ts` 中变更的作用域用例及 `test/information-plan.test.ts`；仅来源传递代码变化时补跑 `test/registration-source.test.ts` 对应场景。
- [ ] 提交：`feat. 新增查询作用域内的信息登记计划`。

## T10：按信息角色组迁移一次提交

**新增：** `apps/web/src/features/game/actions/InformationPlanAction.tsx`。角色代表场景复用T09的 `information-plan.test.ts`，UI提交接入已有 `typed-decision-ui.test.tsx`，不为每批角色另开测试套件。

**修改：** `ability/ability.ts`、`ability/experimental-information.ts`、`validation/pair-information.ts`、`validation/fake-info.ts`；本任务所列角色插件；web `ActionCard.tsx`、`PairInformationAction.tsx`、`FortuneTellerAction.tsx`、server mapper与AI说书人桥接。

**输入：** T09计划。**输出：** 主卡选值／组合→底部确认发送，一次提交包含登记依据。所有角色的具体提示来自附录，不继续呈现JSON。

```tsx
// 只提交服务器选项身份；原始message不是客户端可自由改写载荷。
send({ type: 'answer', actionId: decision.id, answer: {
  planId: plan.id, revision: plan.revision, optionId: selected.id,
  ...(selectedVariant ? { registrationVariantId: selectedVariant } : {}),
} });
```

- [ ] 第一批：共情者、占卜师、厨师；先完成0/1/2、是非、环形计数的登记依据与涡流对照测试。
- [ ] 第二批：洗衣妇、图书管理员、调查员、送葬者、守鸦人、祖母、筑梦师；保持固定目标、合法角色对和无人分支。祖母先受理选人并建立关系，再构造该固定目标的信息计划；保留两次实质受理，不把关系写入移到最终发送。
- [ ] 第三批：钟表匠、卖花女孩、城镇公告员、神谕者、女裁缝、杂耍艺人、气球驾驶员、贵族、事务官、骑士、修行者、国王、唱诗男孩；按各自查询对象迁移，不能把所有信息归为一个通用count。国王阈值与唱诗男孩触发记录沿插件执行，不借UI猜候选或夜醒。
- [ ] 卖花女孩／公告员仅迁移夜间信息呈现；白天投票／提名发生时的登记仍在原入口完成，按事件保存。夜间复用已有记录，不用当前角色重新枚举；缺记录才沿原补算路径。新增“登记后换角”“登记后状态变化”“既有登记优先于真实身份历史”的回归。
- [ ] 侍女等专有计数／相克参考保持原规则；数学家在T11迁移人工核定参考／实际告知双栏，保留异常能力去重计数语义。
- [ ] 各批只补本次改变的信息机制：用参数化代表场景覆盖健康／醉毒／模拟／涡流和登记者失效，不对每个角色做全组合。已知恶魔命中不能由另一目标登记改成“否”、白天历史登记不重写保留专门回归。
- [ ] 界面默认仅采用合法 `defaultOptionId`；重新选值不会立即回答，非法旧草稿禁用提交并提示更新。
- [ ] AI说书人走同一 `InformationPlanAnswer` 校验；固定唯一合法结果可沿AI现有确定性回答，不让普通玩家看到计划。
- [ ] 清理 `JSON.stringify(truth)` prompt；每批只运行新增机制及所改角色的既有用例。UI／server映射各验证一条真实提交路径，其余同形信息用参数化数据覆盖，不重复多层整局测试。
- [ ] 提交按上述三批分别使用 `feat. 合并…信息与身份登记`，本批相关检查通过即可继续；未改动的前批不重跑。

## T11：复合编辑与90角色文案接线

**新增：** `ability/subjective-information.ts`、`SubjectiveInformationAction.tsx`、`rolePresentation.ts`。主观信息优先扩展已有实验信息／渔夫测试；角色映射使用轻量完整性校验，不创建90角色渲染测试。

**修改：** characters `townsfolk/artist.ts`、`mathematician.ts`、`general.ts`、`high-priestess.ts`、`savant.ts`、`fisherman.ts`、`gossip.ts`、`nightwatchman.ts`、`king.ts`、`choirboy.ts`；core `journal/index.ts`、`storyteller/decision-point.ts`及信息schema；protocol typed forms与server `view-mapper.ts`；web `SectsDecisionAction.tsx`、`GrimoirePanel.tsx`、`day/PrivateVisit.tsx`、`day/DeclarationPanel.tsx`、`adapter/createRemoteAdapter.ts`、`journal/journalRendering.ts`、`journal/journalSeats.ts`、`night/types.ts`。共享角色说明只修名称映射，不改规则资料。

**输入：** 4份矩阵与公共文案；后端的合法参考／告知集合。**输出：** `SubjectiveAnswer`及无遗漏的显示策略。

```ts
interface SubjectiveAnswer { reference: GameInformation; message: GameInformation }
// 函数接收角色已计算的合法实际值，不在UI推断真假。
export function validateSubjectiveAnswer(
  answer: SubjectiveAnswer,
  allowedMessages: readonly GameInformation[],
  equal: (a: GameInformation, b: GameInformation) => boolean,
): SubjectiveAnswer {
  if (!allowedMessages.some(message => equal(message, answer.message))) throw new Error('illegal delivered information');
  return answer;
}
```

- [ ] 主观题先验证参考属于角色允许集合，再从该参考和当前信息政策计算actual候选，最后调用上述校验；客户端不能传入自己的allowedMessages。
- [ ] 艺术家、数学家、将军、女祭司同卡双栏一次提交；健康锁定一致，醉毒可一致，涡流按角色允许错误值。保留艺术家真实次数消耗时点和数学家人工核定口径。
- [ ] 博学者双语句、渔夫建议、造谣者文本、杂耍艺人多组和疯狂证据走editor布局，前后端长度与组合校验一致，不将自然语言真伪自动化。
- [ ] 增加 truth-only `information.rulingRecorded`，校验后、schema剥离前记录博学者truths／渔夫helpsTeamWin及其他参考、政策、行动关联。历史从此事件读私密依据，actualMessage不夹带证据；老记录缺字段显示“当时裁量依据未记录”。新增房间/协议隐私断言。
- [ ] 渔夫建议、造谣者真伪裁定新增typed form／schema／mapper并完整接入UI后，才能删除其freeform JSON旧入口。渔夫同时扩展 `PrivateVisit.tsx` 和 `createRemoteAdapter.ts` 的角色白名单，验证点击到服务器真实接收的全链路。
- [ ] 守夜人健康路径保留直接通知，只有现有需要选择的错误身份路径保持C；不为固定通知新增信息题。保留耗次及源/接收者醉毒差异，实际通知按接收者生成独立卡，不泄露真实来源或计入接收者自身夜醒。国王身份告知恶魔等同理。
- [ ] 健康魔典紧凑审核；醉毒魔典沿现有编辑与grant，不把固定区高强加到全员编辑表。
- [ ] 用一项数据驱动校验比对90角色映射：以 `officialCharacters` 与共享enabled目录交叉核对canonical ID，纳入国王／唱诗男孩／哥布林；每个角色标明主动、信息、被动或准备路径，不能用全局fallback掩盖缺项，不逐角色搭建组件／整局夹具。实施期间新注册角色同步加入。
- [ ] 全 `GameInformation.type` 覆盖包括新实验信息、他人授予通知、身份／阵营变化、疯子选角色回执；角色中文名通过共享目录。当前 `informationReceipt` 缺 noblePlayers/stewardPlayer/knightPlayers/shugenjaDirection/generalAdvantage/highPriestessPlayer/nightwatchmanKnown/fishermanAdvice/kingRole/kingKnown/choirboyDemon 共11种，须补renderer、座位提取和night token类型；方向／优势不能硬塞进 `number | boolean`。验证每一种真实送达经projectSnapshot不触发unreachable。
- [ ] 运行实际修改的主观信息／渔夫用例及映射完整性检查；魔典grant未改时不重跑其规则测试，界面编辑只纳入本阶段人工检查。
- [ ] 提交：`feat. 补齐逐角色操作与信息文案矩阵`。

## T12：声明私密裁量与一次批准

**修改：** `packages/core/src/day/ability-types.ts`、`engine/game-engine.ts`、`engine/game-loop.ts`、`day/public-claim.ts`；`characters/src/townsfolk/slayer.ts`、`gossip.ts`、`juggler.ts`、`outsiders/klutz.ts`、`moonchild.ts`、`minions/goblin.ts`；`packages/room/src/game-session.ts`、`game-command.ts`；protocol声明schema与server mapper。

**测试落点：** 优先扩展 `packages/room/test/day-declarations.test.ts`；私密投影断言复用server既有mapper测试，只有房间夹具难以复用时再拆新文件。

**输入：** T09的私密登记计划、原 `publicClaim` 意图ID与角色声明策略。**输出：** 原审核命令附带可选裁量计划答案，审核真相单独投影。

```ts
type ReviewDeclarationCommand = {
  type: 'reviewDeclaration'; id: string; actor: number; day: number;
  allow: boolean;
  registration?: DeclarationRegistrationAnswer;
};
// allow=false时必须拒绝附带registration；allow=true先验证，再恢复原声明执行一次。
```

- [ ] 将真实资格／剩余次数／状态／登记计划从作者可见review中拆出，仅ST DTO含真相。
- [ ] 审核阶段只准备候选，不花真实技能次数、不写登记、不杀人；受理表演配额仍按当前语义消费，驳回不返还。
- [ ] 猎手／呆瓜／月之子必要登记由审核窗收集；登记计划绑定预留执行关联与逻辑查询，不是按当前review action直接缓存答案。
- [ ] 新增单次批准令牌，绑定声明intent、actor、能力instance、对应confirmation key及执行关联。在 `game-loop.ts` 消费本条声明原 `definition.confirm`，保留其他required题；两窗口/重放不得再次消费。
- [ ] 明确审核版本→执行版本的受控转换：猎手先新建action并spend再查登记，effects revision会变化。只允许令牌声明的耗次转换，经能力、目标、登记候选重新校验后绑定执行作用域；出现无关变化则计划失效，留在私密窗口补裁量。测试合法耗次不重复问登记、换角/醉毒变化使旧计划失效，以及令牌不能放行其他行动。
- [ ] 声明元数据由目标型扩为判别联合，覆盖造谣文本、杂耍组合及自定义公开内容；保持真实角色插件入口、限次和延后触发，公开结果不带真假／命中数。呆瓜保留custom配额；哥布林保留独立goblin配额及本人被提名／投票前条件，不统一成每天一次。
- [ ] 批准后继续原能力执行；复杂下游C留在私密结算窗口，公共pendingDeclaration暂不出现。结果就绪前不放公共基线。
- [ ] 同意后不允许“驳回”已执行操作；失败沿现有failed处理，已送达认知不回滚。
- [ ] 覆盖假声明、已用完、醉毒、陌客／间谍登记、保护／替死、胜负、重复intent、投票中断及作者换连接；守住演员真假不可从拒绝格式区分。
- [ ] 运行声明受理、耗次／批准令牌、私密投影受影响用例；T13沿同一夹具扩展发布时钟，不另建重复的完整声明测试体系。
- [ ] 提交：`feat. 在私密审核中完成声明前置裁量`。

## T13：服务器统一揭示与前端多阶段声明窗

**新增：** `declaration-presentation.ts`、`DeclarationFlowDialog.tsx`。房间测试复用T12及 `result-delivery.test.ts`；界面接入优先复用既有声明弹窗测试。

**修改：** room `game-session.ts`、现有delivery时钟接线，protocol声明DTO；web `DeclarationReviewDialog.tsx`、`PublicDeclarationDialog.tsx`、`useDeclarationReview.ts`、`usePublicDeclaration.ts`、`GameRoom.tsx`。

**输入：** T12已批准并结算好的结果。**输出：** `revealing/revealed`公共投影及稳定时间戳。

```ts
export function presentationTimes(startedAt: number) {
  return { startedAt, revealAt: startedAt + 2250 };
}
// 用真实房间+假时钟验证2250ms前后公开出口，不单测这个加法函数。
```

- [ ] 写真实房间成对测试：相同公开声明下真假、醉毒／健康、登记／无登记，公共状态序列相同；只比较合法公开结果差异。
- [ ] 在结算结果就绪后启动揭示，2250ms到点统一发布结果、公开日志、生死、胜负和AI上下文。到点前所有读取入口沿旧公开基线。
- [ ] 复用delivery发布批次，避免可配置延迟在各出口叠加成不同揭示长度；私密结算前的排队可不同，公开开始后的窗口固定。
- [ ] 恢复投票／阶段剩余时间在结果发布后；网络重连按服务器时间同步，不从头播放；`继续`仅本地确认。
- [ ] 合并两套Dialog的外壳与状态，不把作者等待和说书人私密真相渲染到同一未经授权的props对象。
- [ ] T12/T13共享用例集中验证一次：2250ms前后数据、日志、生死、胜负、AI出口一致，重复包只结算一次；UI只补阶段切换／重连时间同步的接线断言，不复制房间全部真假组合。
- [ ] 提交：`feat. 统一公开声明的发布时机与揭示界面`。

## T14：阶段操作、权限及边界验收

**修改：** `apps/web/src/features/game/panels/SettlementPanel.tsx`、阶段按钮所在组件、`GameRoom.tsx`；仅按规格清理Modal。

**验证：** 汇总前面已有结果；只有发现跨任务覆盖缺口才补最小集成用例，不固定新增integration／privacy套件。

**输入：** P1—P4完成的功能。**输出：** 精简流程与跨角色回归矩阵通过。

- [ ] 移除进入白天、进入提名、结束提名的二次Modal；保留处决、主动裁定死亡、解散、踢人、转让。
- [ ] 对照角色矩阵核查本次修改是否遗漏机制；只将新增或改变且无既有覆盖的规则转为用例，不将90角色矩阵逐条转为自动化。
- [ ] 对玩家、说书人、普通观众、原观看账户、替换座位账户分别检查网络响应与历史；`storytellerDetails`／原始真相ID不出现在玩家序列。
- [ ] 核对死亡顺序、醉毒、模拟、相克、限次、复活、保留能力、假死、投票认知和特殊通知的覆盖来源；未修改且已有覆盖的规则不额外运行，实际改动的规则只运行相关用例。
- [ ] 为下列关键对照标注已有测试／人工检查结果；仅补未覆盖或后续改动使结果失效的项，不重新执行整张表。

| 对照 | 期望 |
| --- | --- |
| 手动B／自动B，同样输入 | 最终效果、耗次、身份、消息与因果顺序相同 |
| 普通袭击／保护／需要替死 | 玩家提交回执一致；只有授权新行动或公开结果可区别 |
| 主动断线／浏览器全部关闭 | 服务端自动步骤继续，C保留挂起 |
| 人工双窗口／AI切换／重复包 | 同一决策仅一次效果；旧版本回答不覆盖新题 |
| 全历史加载／增量分页／刷新 | 同样的卡片ID、顺序、目标、实际信息 |
| 实时魔典结束／原账户历史／换座位者 | 实时grant撤销，原账户既有快照保留，新账户不继承 |
| 长文字／窄屏／200%缩放 | 目标、提示、提交与错误恢复可达 |

- [ ] 若以上对照已有有效结果，本任务不新增测试命令；魔典权限、送达或换角逻辑确有变动时，定向运行其现有用例。
- [ ] 提交：`test. 覆盖行动精简后的结算与权限边界`。

## T15：集中收尾检查、预览同步与交付记录

**修改：** 本目录的 `night-flow-preview.html`、`preview.html`、`design.md`的旧冲突表述；新增执行后的 `validation.md`。不在本次写计划时改这些预览的行为。

- [ ] 预览与正式实现对齐：确定性被动保留自动R、既有机械确认B、热切换下一决策、最新阶段多条消息、真实来源／目标分离、登记合法候选；不再用样例函数充当规则说明。
- [ ] 集中运行一次 `pnpm typecheck`、`pnpm build`，汇总已通过的相关测试；本地不默认运行全仓 `pnpm test`。只有失败、未知跨模块影响或仓库明确要求时扩跑，并记录原因。
- [ ] 包管理启动异常时可在包目录直接运行 `node node_modules/vitest/vitest.mjs run <测试路径>`；这是同一现有Vitest，不下载或切换测试版本。
- [ ] 复用T05的浏览器检查结果，只复查后续改变的声明／信息表单及预览，不重复全套尺寸和角色；不能把HTML源码审阅写成截图验收。
- [ ] 文档验证：本基线90个canonical ID各有一项角色矩阵且没有重复；实施时与最新注册表重比；相对链接有效；每个信息／决策类型有映射；确认策略按步骤而非整角色默认。
- [ ] `validation.md`记录新增行为、测试范围、兼容版本、当前会话重连与进程重启恢复的边界；不宣称2250ms消除一切网络／人工时序差异。
- [ ] 仅提交本功能相关文件，提交 `docs. 更新行动卡片实施与验收记录`；是否推送／PR按执行会话授权，默认新PR为draft。

## 3. 本次写文档时的证据与执行注意事项

前一轮审阅已运行5个现有测试文件，共143项通过：角色 `bmr-multi-demons`、`bmr-maladies`；房间 `role-interaction-state`、`result-delivery`、`day-declarations`。它们只证明当时现有基线，并非本计划实现后的结果。

当前已有的基础应尽量保留：固定人数校验、真实选择回执、独立信息送达、公开提交基线、AI控制版本、魔典授权和逐刀死亡。不要为了五类外观，把这些不同的状态机全部压成一个 `confirmed: boolean`。

实施可在任一阶段的验收门后暂缓；已交付阶段必须仍能运行旧角色路径。UI灰度开关只选择渲染方式，不能在前端分叉规则。尚未迁移的信息角色继续原后端题型，直到其候选、校验、界面和AI适配一起通过测试。

## 4. 首知身份干扰专项补修（2026-12-06，已实施）

- 后端 `first-night-info.ts` 使用角色专用断言求解：二人信息只枚举所选两人的命中／不命中类别，无人信息检查全部在场玩家；同类身份优先实际身份，不先弹出全场登记筛选。
- `InformationOutcome.messages` 将每份依据限制在已求解的断言域内，继续由原网关验证 plan／revision／option／variant，最终才提交登记及发送；其他信息角色的原求解路径保留。
- 选人池与无人判定包含死者；陌客／间谍死亡仍可登记、醉毒不能登记，沿 core 纯候选规则，不在前端重算。
- 前端 `currentSelection` 同时提供实时候选和合法组合；GameRoom 快照刷新优先使用该主卡约束。先选角色时玩家组合按角色收窄，部分玩家草稿保留兼容角色。
- 验证仅覆盖该共享链路：真实登记与穷举对照、首知既有组合及通用信息计划、实际 GameRoom 刷新与选人联动，外加受影响包类型与生产构建。结果见 validation；无需视觉检查。

## 5. 全部登记调用链专项补修（2026-12-06，已实施）

- [逐角色核查](./audit-registration.md)覆盖39个消费角色及陌客、间谍、哲学家三个提供／转发入口，区分源码核查与实际运行验证。
- `registrationOutcomesByQuery` 增加调用者声明的等价键，按实际读取维度合并候选后再计预算；不全局把角色查询改成类型查询。国王改为逐条存在／不存在见证。
- 哲学家补齐 `onIdentityRegistrationOptions`；独立解析器接收答案后复核原权威签名，防止中途醉毒／换角等变化后继续采用旧登记。
- `identity` 增加可选 queryId；杂耍每条猜测独立，原行动关联及白天冻结计数保留。气球驾驶员在所有信息政策下保留上次／本次两个查询用途。
- `InformationPlanChoice` 取消任一槽位编辑时恢复整组草稿，支持筑梦师的相互依赖角色对。
- 新增后端15项矩阵／作用域／真实死亡管道检查，核心1项过期检查、UI1项取消恢复检查；其余复用相关既有测试并按名字筛选。最终类型、构建、差异和覆盖检查见 validation。
