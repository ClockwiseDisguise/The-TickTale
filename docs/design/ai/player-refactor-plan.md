# AI Player Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking. 本文是执行方案，本轮没有实施运行时代码改造。

**Goal:** 以 prompt.md 为核心完成 AI 玩家整体替换，模型自行理解聊天并维护认知，保留真实操作和机械调度，完整退出旧协议与旧代码。

**Architecture:** 原始授权事实、三个模型状态块和当前任务组成唯一输入；模型返回 update + answer。每席协调器串行提交完整回合，操作沿用正式房间/引擎入口。正文不参与程序决策。

**Tech Stack:** Node.js >=22、仓库锁定 pnpm@10.8.1、TypeScript、Vitest；现有 llm/client、room、protocol、core 和 characters 工作区包，新增 @ticktale/content 共享资料包。

**Spec:** [目标架构](player-refactor-architecture.md)、[回合协议](prompt.md)、[玩家状态](player-state.md) 与 [策略与表达](strategy-model.md)。

## Global Constraints

- 代码不分析聊天正文，不识别角色声明、假跳、退水、读数、引用、旁证、矛盾、附和、重复、问句或点名。
- 全部本席可见原始记录进入模型；不使用旧证据提取、摘要、关键词排序或静默裁剪。
- memory、strategy、persona 由模型维护；仅允许明确的结构检查、数值规范化与局部合并。
- 保留正式操作接口、权限与游戏规则裁决；不能读取隐藏真相帮助模型决策。
- 保留机械调度；所有同席可写任务共用一个协调器和状态版本。
- 只有一套玩家协议、一条生产调用链、一份座位状态；不设 feature flag、双读双写、旧字段转换或旧协议回退。
- 共享说书人、Wiki、账户模型配置、传输/计费能力保留；说书人/Wiki 的资料读取迁移到新包，brief 不作为例外保留。
- 通用硬提示、阵营协议和任务文案放 packages/llm/content/player；角色策略卡、人设卡、完整知识 full 放新 packages/content。代码只加载、拼装和生成结构契约，无代码内提示兜底。
- 中间开发提交不部署；最终发布先排空旧局，再启用唯一新实现。

## 0. 执行前提与本轮核对结果

当前工作树正在迁目录：旧 server 路径有删除，新 apps/server/src/application/ai-player 与 test/ai-player 目录是未跟踪文件。执行者必须以磁盘当前内容为基线，不能恢复 Git 旧路径，也不能只用 git grep。不要执行 git reset、git clean 或 git add -A。

本轮只读审计还发现依赖环境异常：仓库要求 pnpm@10.8.1，本机入口探测到 12.4.1；包管理器探测触发了依赖验证，随后 node_modules/.pnpm 不可用，包级 junction 悬空。相关探测进程已停止，原因未确认，安装/恢复尚未执行。测试入口已从 package.json 核对，但测试通过与否必须在环境恢复后重新验证。

- [x] 记录当前 git status、目标目录文件清单和已有改动；为本次改造建立可恢复的工作基线，包含未跟踪迁移文件。
- [x] 确认实际使用的包管理器是仓库锁定的 10.8.1；不要用机器上另一主版本自动修复依赖。
- [x] 在执行环境允许网络或完整离线缓存后，用锁文件安装恢复依赖；不更新依赖版本或重写锁文件。核对关键模块可加载，再运行基线测试。
- [ ] 后续每个任务的提交只暂存本次明确修改的文件，避免把已有目录迁移和用户其他改动顺带提交。

基线检查：

~~~powershell
git status --short --untracked-files=normal
node --version
node -e "for (const p of ['packages/llm/node_modules/vitest/vitest.mjs','apps/server/node_modules/typescript/bin/tsc','packages/characters/node_modules/tsx/dist/cli.mjs']) console.log(p, require('fs').existsSync(p))"
~~~

只有依赖恢复后执行下文 pnpm 命令。此处没有“已通过”的预设。

执行记录（2026-11-24）：已在 `codex/ai-player-refactor` 分支保存包含未跟踪文件的工作基线，使用本地 pnpm 10.8.1 离线恢复 153 个依赖，锁文件摘要未变。LLM 基线 371 项、服务端 AI/说书人基线 267 项通过。修复网页测试引用迁移前 view-mapper 路径的问题后，各包类型检查及该文件 3 项测试通过。后续代码改造仍需各任务重新验证。

## 1. 任务依赖与工作分配

~~~text
任务1 协议/示例统一
  ├─ 任务2 状态/输出契约
  ├─ 任务3 授权事实与全日志
  └─ 任务4A 共享资料包与 full 迁移
         ├─ 任务4B 说书人改接 full、brief 全退出
         └─ 任务4C llm 提示目录、卡片加载与拼装
         ↓
任务5 新 provider
         ↓
任务6 同席协调器与回执
  ├─ 任务7 机械发言调度
  └─ 任务8 全部操作接入
         ↓
任务9 组合根/配置/发布切换
         ↓
任务10 旧代码、测试、评测、文档退出
         ↓
任务11 全链验收与发布
~~~

任务 1 完成后，2/3/4A 可由不同工作者并行；共享 types.ts 由任务 2 独占，其他任务先使用任务 1 冻结的契约。4B/4C 在 4A 后并行，4C 的玩家类型依赖任务 2；5 在 2/3/4C 后开始，最终切换必须包含 4B。任务 6 完成后，7/8 可并行，但 room-ai-players.ts 的最终装配由任务 9 统一完成。其余依赖顺序执行。

每个代码任务按“先补可失败的行为测试 → 最小实现 → 定向测试 → 类型检查 → 审查 → 独立提交”完成。允许开发分支暂时未接线的新模块存在；不允许最终产物残留旧模块或同时装配两套实现。

## 任务 1：冻结唯一协议与职责边界

**Files**

- 修改 docs/design/ai/prompt.md。
- 保留 docs/design/ai/player-state.md 和 strategy-model.md 文件名，重写为唯一协议的状态与模型指引。
- 同步本文与架构文档。

**Interfaces**

- 统一 PlayerContext 的 self/information/actions/log/memory/strategy/persona。
- suspicion 的输入、回写和持久状态使用五档标签，其他座位初始为中立。
- PlayerTask 使用 speech 与 choosePlayers/chooseRole/chooseAlignment/nominate/vote/ability/confirm。
- 所有模型输出必须为 TurnOutput<A>={update:PlayerStatePatch,answer:A}。
- speak/decide 仍分别接收发言/行动任务，内部不暴露旧 intent/memo。

- [x] 修正角色与 ID 示例；以当前 characters 注册表为准，移除大小写别名和错误读数示例。
- [x] 明确 update 必填、{}、数组替换、按席位合并、显式 null、换 bluff.roleId 的完整替换。
- [x] 补入操作任务、空选择、死亡票、公开技能、魔典授权和失败/回执规则。
- [x] 把 bluff 进度、disclose 一致性、情绪与策略写成模型指导；删代码与日志做语义核对的要求。
- [x] 写入状态初始化值、数值约束顺序、全量日志超限行为和缓存失效条件。
- [x] 自查三个活动设计文档没有第二种状态结构、平铺输出或代码扫描正文的指令。

**验收**：读者仅凭三个文档即可确定一个有效发言、一个有效投票和一次局部更新的完整结构；不存在同名字段不同含义。文档任务不运行产品测试。

## 任务 2：实现唯一状态与答案契约

**Files**

- 重写 packages/llm/src/player/types.ts、chat.ts、decision.ts。
- 新建 packages/llm/src/player/state.ts、contract.ts。
- 修改 validation.ts。
- 新建 test/player-state.test.ts、test/player-contract.test.ts；重写 test/player-chat.test.ts、test/player-decision.test.ts。

**Interfaces**

~~~ts
type SpeechAnswer = { say: string } | { silent: true };
type TurnOutput<A> = { update: PlayerStatePatch; answer: A };
type StateScope = {
  seats: readonly number[];
  roleIds: readonly string[];
};
interface PersonaText {
  habit: string;
  example: string;
}
declare function createInitialPlayerState(
  otherSeats: readonly number[], persona: PersonaText
): PlayerState;
declare function applyStatePatch(
  before: PlayerState, patch: PlayerStatePatch, scope: StateScope
): PlayerState;
declare function parseSpeechAnswer(value: unknown): SpeechAnswer;
declare function parseDecisionAnswer(
  value: unknown, task: PlayerActionTask
): PlayerActionAnswer;
declare function parseTurnOutput(
  value: unknown, task: PlayerTask, state: PlayerState, scope: StateScope
): TurnOutput<SpeechAnswer | PlayerActionAnswer>;
~~~

parseTurnOutput 只检查 patch 结构与操作答案，不提交状态；applyStatePatch 是无 I/O 纯函数。只保留一个行动资格解析器，不在 provider 和宿主复制两套条件。

- [x] 先写单条原文透传、silent 互斥、旧字段拒绝测试。

~~~ts
it('保留内容错误且重复的原文', () => {
  const say = '我共情者，查到三名恶魔。我共情者，查到三名恶魔。';
  expect(parseSpeechAnswer({ say })).toEqual({ say });
});
it('拒绝旧发言协议', () => {
  expect(() => parseSpeechAnswer({ kind: 'public', body: '我先听。' })).toThrow();
});
~~~

- [x] 写按席位局部合并、空更新、数组清空、显式 null、换身份不继承旧字段测试。
- [x] 验证 suspicion 使用高度怀疑、有些怀疑、中立、比较信任、高度信任五档。初始化时为每个其他座位写入中立，回写时接受任意有效档位，拒绝数字与未知标签。
- [x] 状态初始化只从人设卡取 habit/example；mood 在 state.ts 初始化为 calm/1。测试模型回写的 mood 留在本席状态，不写入人设文案卡。
- [x] 写数值边界：0/1、NaN、Infinity，以及候选 sure 的 ±0.15、新旧并集、归一后上下限仍成立、排序稳定。两个相邻回合前后结果分别比较，避免只验证某个工具函数。
- [x] 写行动非法目标、重复目标、数量、死亡票与不可跳过的拒绝测试；内容不参与。
- [x] 实现这些纯函数；不导入 evidence、speech-text、role-mechanics 或原始 chat。
- [x] 运行定向测试及本任务文件的严格类型检查，并完成独立审查；本次先保留工作树改动，不混入已有迁移提交。

执行记录：本任务四个测试文件共 116 项通过，十个任务文件严格类型检查通过。全包检查仍有 365 条旧调用者/旧测试诊断，后续任务负责迁移，未增加兼容出口。独立审查无阻塞项。

~~~powershell
pnpm --filter @ticktale/llm exec vitest run test/player-state.test.ts test/player-contract.test.ts test/player-chat.test.ts test/player-decision.test.ts
pnpm --filter @ticktale/llm typecheck
~~~

## 任务 3：构建授权事实与完整原始日志

**Files**

- 新建 apps/server/src/application/ai-player/runtime/room-ai-context.ts。
- 重写 packages/llm/src/player/context.ts 和 runtime/room-ai-player-reference.ts。
- 从 room-ai-players.ts 迁出事实读取与日志摄取。
- 新建 apps/server/test/ai-player/room-ai-context.test.ts。
- 迁移 room-ai-player-evidence.test.ts、room-ai-prompt-wiring.test.ts 的隐私/投递用例。
- 同步修改 packages/communication/src/ports.ts、packages/room/src/game-session.ts、chat-log.ts、room-manager.ts 及其内部授权历史读取/聊天测试，保留服务器内部 publishOrder；不要把全局计数加入公开聊天 DTO。

**Interfaces**

~~~ts
interface SeatFacts {
  revision: string; // 授权事件游标和快照版本，不含正文计算
  self: PlayerSelf;
  information: readonly PlayerInformation[];
  actions: readonly PlayerActionRecord[];
  log: readonly PlayerLogEntry[];
}
declare function createSeatFactsStore(binding: SeatBinding): {
  initialize(): Promise<void>;
  read(): SeatFacts;
  accept(event: AuthorizedSeatEvent): void;
  dispose(): void;
};
~~~

SeatBinding 仅提供该席 application snapshot/history/journal 接口和经授权事件订阅；AuthorizedSeatEvent 是这些接口的正式结果，不接收整个 GameState。

- [x] 先测试仅改变隐藏身份/醉毒/无关私聊时，该席完整模型输入逐字相同。
- [x] 测试公聊与本席私聊正文、标点、角色词、引用和重复原样保留；相同文本不同事件 ID 保留两条。
- [x] 完整保留说书人、观战者和已经离席成员的授权聊天；发送时参与者身份不被改写为当前席位。私聊回复使用预先绑定的合法成员，不能因对方没有座位而漏掉回复能力。
- [x] 测试历史读取与实时订阅交叉时，以 ID 去重且不丢事件；重建能看到启动前聊天。
- [x] 先复现同 publicJournalHead 下公聊和私聊都为 seq=1 时无法精确排序的问题。正式发布时分配内部 publishOrder，历史接口和订阅都保留它；按本席受众筛选后排序，送模型前移除该内部计数。
- [x] 测试跨频道相同 seq、相同时间戳、公开日志插入与订阅重放时顺序不变；正式信息和操作保留其独立顺序，不泄露隐藏事件或其他席私聊条数。
- [x] 从原 evidence 迁出纯 ID 工具；禁止迁移 claimedRoleId、sourceIds 归并、position 和证词排序。
- [x] 删除私有状态推断；只把席位可见快照与原文送入模型。
- [x] 运行投影、聊天和隐私测试并完成独立审查；工作树暂不提交。

~~~powershell
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/ai-player/room-ai-context.test.ts test/ai-player/room-ai-prompt-wiring.test.ts
pnpm --filter @ticktale/room test test/chat.test.ts test/chat-log.test.ts
pnpm --filter @ticktale/protocol test test/chat.test.ts
~~~

## 任务 4A：建立共享资料包并迁移 full

**Files**

- 新建 packages/content/package.json、tsconfig.json、README.md、manifest.json。
- 迁移 packages/characters/src/knowledge/full/ 到 packages/content/knowledge/full/；迁移知识 manifest、provenance 和说明文件，保留原文及来源凭证。
- 原 catalog.ts、types.ts、full/loaders.ts 迁为 packages/content/src/knowledge/{full,types,loaders}.ts。
- 公开角色描述与 Wiki 链接元数据迁为 packages/content/src/role-catalogue.ts、wiki-reference.ts；characters 中实际信息渲染直接 import 新包，旧转发导出删除。
- 新建 packages/content/role-strategies/{注册表角色ID}.md、unknown.md，personas/{plain-spoken,check-wording,neutral}.json；新增 src/role-strategies.ts、personas.ts 及独立 Node 资产入口。
- 迁移 wiki-source.ts、wiki-import.ts、wiki-local.ts、wiki-verify.ts 到 packages/content/scripts/，迁移完整知识与本机快照测试；parse5 等工具依赖随所有权迁移。
- 更新 apps/web/package.json、apps/server/package.json、packages/characters/package.json、packages/llm/package.json 的正式子路径/依赖声明及 workspace 锁文件；不升级既有依赖版本。
- 更新 apps/web/src/features/wiki/ 下全部 full/Wiki 引用与 Wiki 测试、apps/web/vite.config.ts 的清单/类型/资产目录解析。

**Interfaces**

~~~ts
// @ticktale/content/personas；本包不依赖 llm 的 Persona 类型。
interface PersonaCard {
  id: string;
  name: string;
  habit: string;
  example: string;
}
interface CardSnapshot<T> {
  version: string;
  digest: string;
  rulesSource: Readonly<{ version: string; digest: string }>;
  cards: Readonly<Record<string, T>>;
}
declare function loadRoleStrategies(
  registeredRoleIds: readonly string[]
): Promise<CardSnapshot<string>>;
declare function loadPersonas(): Promise<CardSnapshot<PersonaCard>>;
// @ticktale/content/knowledge/full
// readFull/readRoleArticle 与 FullSection/ReadingSection 使用迁入后的正式实现。
~~~

- [x] 先建立新包独立 typecheck/test/exports；pnpm-workspace.yaml 的 packages/* 已覆盖新目录，不新增第二种包发现规则。
- [x] 迁移 full JSON、静态动态-import 表和溯源材料，保持可观察正文、段落 ID、固定修订和来源链接；不得复制成两份长期资料源。
- [x] 新包不依赖 characters/llm。把 full 所需的公开角色元数据迁入；characters 可单向依赖新包的纯数据子路径，避免循环。
- [x] 为 /role-strategies、/personas、/roles、/wiki-reference、/knowledge/full 和独立 Node 资产读取定义子路径；CardSnapshot/PersonaCard 等共享类型从正式卡片子路径导出。浏览器 full 入口不能导入 node:fs 或一次加载所有 Markdown 卡片。
- [x] 修改所有网页/宿主消费者直接使用新包；从 characters/package.json 删除 ./knowledge/full 和 ./wiki-reference，不留 re-export。
- [x] 更新 Vite 本机快照插件的 manifest/type/full roles 路径，使用新包资产入口，禁止跨包 ../src 路径探测。
- [x] 核对角色页、规则文章、独立 Wiki、来源链接和本机快照展示与迁移前一致；角色能力执行与正式日志渲染仍工作。
- [x] 建立纯文本策略卡、人设卡清单和读取测试；mood/intensity 不进入人设卡。
- [x] 新知识验证器只验证 full、授权来源与共享元数据，不再读 brief 文件；根 build 的 wiki:verify 入口改到 @ticktale/content。
- [x] 定向测试与类型检查后提交。本任务完成不意味着 brief 已可删除，须紧接 4B 与玩家新链路切换。

~~~powershell
pnpm --filter @ticktale/content typecheck
pnpm --filter @ticktale/content test
pnpm --filter @ticktale/content wiki:verify
pnpm --filter @ticktale/characters test
pnpm --filter @ticktale/web exec vitest run test/wiki
~~~

## 任务 4B：说书人改接完整资料并退出 brief

**Files**

- 修改 apps/server/src/application/storyteller/room-llm-storyteller.ts。
- 修改 packages/llm/src/storyteller/provider.ts、prompts/context.ts 的异步上下文与规则资料白名单。
- 更新 apps/server/test/storyteller/room-llm-storyteller.test.ts 和 packages/llm/test/llm-storyteller.test.ts、context-history.test.ts。
- 删除 packages/characters/src/knowledge/brief.ts、brief/ 和 ./knowledge/brief 导出。
- 删除 BriefSelection、AssertionPacket、ReviewedPacket、selectBrief、briefVersion、简卡审核哈希/指纹/生成分支和只针对 brief 的测试。

**Interfaces**

~~~ts
interface FullRuleKnowledge {
  version: string;
  sections: readonly {
    roleId: string;
    section: 'ability' | 'operation' | 'rules';
    title: string;
    text: string;
    sourceRevision?: number;
    paragraphIds: readonly string[];
  }[];
}
// StorytellerPromptContext.ruleKnowledge 使用 FullRuleKnowledge，
// 删除旧 packets 字段，不接收或自动转换旧结构。
// LlmStorytellerOptions.context 可返回上下文或其 Promise，provider 统一 await。
~~~

- [x] 以问题的 roleId、registrationQuery.abilityRole 顺序去重，读取完整 ability、存在时的运作方式和 rules；不分析聊天，不按标签抽取精简断言。
- [x] 用圣徒、调查员、主谋测试完整能力与结算条件仍被提供；用间谍等长章节测试不会被旧 600 字门槛排除或截断。
- [x] 固定答案路径仍先于上下文/资料读取，保持零无谓加载；异步读取在模型调用之前完成，并服从取消和 deadline。
- [x] 首次请求固定授权工作快照，同题并发读取共享 Promise；失败可重试但仍沿用首次快照，不悄悄换现场事实。
- [x] 更新 ruleKnowledge 白名单为完整章节与来源元数据；没有有效章节时明确缺资料，整体超过容量时明确报错，不回退 brief 或重建摘要包。
- [ ] 清除全仓生产/工具对 brief 的 import 与读取。旧玩家仍在开发中的调用需随任务 5/9 同批删除，最终验收为零，不能为中间编译临时留下转发 API。
- [x] 移除简卡相关版本、计数和指纹，重建 full 清单；保留原始知识与历史审查记录。
- [x] 定向说书人、资料与既有规则测试通过后提交。

~~~powershell
pnpm --filter @ticktale/llm exec vitest run test/llm-storyteller.test.ts test/context-history.test.ts
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/storyteller/room-llm-storyteller.test.ts
pnpm --filter @ticktale/content wiki:verify
~~~

## 任务 4C：llm 提示目录与共享卡片拼装

**Files**

- 重写 packages/llm/src/player/prompts.ts。
- 新增 packages/llm/content/player/README.md、manifest.json、common.md、output.md、repair.md，alignments/{good,evil,unknown}.md 和 tasks/{speech,choose-players,choose-role,choose-alignment,nominate,vote,ability,confirm}.md。
- 新增 packages/llm/src/player/content.ts 和 @ticktale/llm/player-content 独立 Node 加载子路径；卡片使用任务 4A 的新包接口。
- 新增 @ticktale/llm/player 纯接口入口，聚合当前状态初始化、契约、类型和提示拼装，不引入 provider 或文件读取。共享卡片快照携带同次读取校验的 rulesSource，组合时核对两份卡片摘要一致。
- 服务端机械参数仅放 config/timing.json，不再新增服务端文案文件加载器。
- 重写 runtime/room-player-model.ts 的资料装配。
- 新增 apps/server/src/interfaces/cli/ai-player-content.ts，在 apps/server/package.json 注册 content:check、content:preview。
- 新建 packages/llm/test/player-prompts.test.ts。
- 新建 apps/server/test/ai-player/player-content.test.ts、player-config.test.ts。

**Interfaces**

~~~ts
interface PlayerPromptText {
  protocolVersion: string;
  contentVersion: string;
  digest: string;
  common: string;
  output: string;
  repair: string;
  alignments: Readonly<Record<'good' | 'evil' | 'unknown', string>>;
  tasks: Readonly<Record<PlayerTask['kind'], string>>;
}
interface PlayerContent {
  prompts: PlayerPromptText;
  strategies: CardSnapshot<string>;
  personas: CardSnapshot<PersonaCard>;
  rulesSource: { version: string; digest: string };
}
// 此方法仅在 llm 的独立 Node 子路径导出，按包内模块 URL 定位文本。
declare function loadPlayerPromptText(): Promise<PlayerPromptText>;
interface FixedPrompt {
  version: string;
  key: string;
  system: string;
  readonly scriptRoleIds: readonly string[];
}
declare function buildFixedPrompt(content: PlayerContent, input: {
  perceivedRole: string | null;
  perceivedAlignment: 'good' | 'evil' | null;
  scriptRoleIds: readonly string[];
  scriptRoles: readonly PublicRoleCard[];
}): FixedPrompt;
declare function buildPlayerMessages(
  content: PlayerContent, fixed: FixedPrompt,
  context: PlayerContext, task: PlayerTask
): readonly [
  { role: 'system'; content: string },
  { role: 'user'; content: string }
];
~~~

- [x] llm 的 manifest 声明协议/提示版本和所有提示路径；新共享包声明卡片与知识版本。组合根组合两份明确快照，不扫描旧目录、不支持旧清单结构。
- [x] 先写内容加载测试：缺文件、空文案、重复 ID、路径越出内容根、角色缺卡、未知清单字段和规则版本错误均无法启用，错误包含具体文件；不回退内嵌文本。
- [x] 检查卡片名称与注册表 ID 一致；unknown 仅适用于正式认知未知，不替代缺失角色卡。
- [x] 测试每包相同内容不同读取顺序产生相同 digest，正文变化必然改变相应摘要，README 变化不影响运行时摘要。
- [x] 写测试：恰好 system/user 两条，根字段顺序固定；发言与投票都带三个状态块，只有 task/contract 按任务变化。
- [x] tasks 下的指引进入 user.task.instruction，正式任务原文仍保留；任务类型变化不改变同席固定 system。
- [x] 写测试：聊天变化不改变 system；认知角色、阵营、剧本、规则版本、提示摘要或共享卡片摘要变化必须改变缓存键。
- [x] 固定角色表覆盖当前公开剧本；每个支持的认知角色有一张短打法卡，验证覆盖集合，不硬写“72”作为永久事实。
- [x] 公开能力描述引用 @ticktale/content/roles 与迁入 full 的资料版本，不另复制 ability.md；打法卡只读取 @ticktale/content/role-strategies，不建立运行时抓取或声明补卡。
- [x] 人设文件只含管理用 id/name 和 habit/example 文案，加载时拒绝 mood、intensity 等运行时参数；构造状态时显式取 habit/example，不把整张内容卡展开进 persona。timing 只有数值时间和额度，没有正文条件或策略权重。
- [x] 增加未知身份的公共中性前缀；不得默认为真实阵营或凭系统内部状态补身份。
- [ ] prompts.ts、chat.ts、decision.ts、provider.ts 和宿主任务生产器不再内嵌玩家提示自然语言；枚举、结构字段与正式游戏投递原文不做文案复制。
- [x] content:check 调用两个包的正式加载器，content:preview 用合成席位/任务打印实际 system/user 和各摘要，不调用模型、不加载密钥；不另造演示拼装器。
- [x] 各包通过模块 URL 加载，不依赖 cwd 或跨包相对源码路径；测试切换工作目录仍可加载，验证发布产物内必需 Markdown/JSON 文件齐全。
- [ ] 启动加载后冻结内容，每局绑定同一快照；不加文件热监听，不用磁盘变化覆盖进行中席位的状态或提示。
- [x] 两包 README 记录各自编辑入口、角色 ID、版本、检查/预览命令及生效时机；不把文案再复制到服务器、代码字符串或 prompt.md 作为备用源。
- [x] 执行提示与内容测试；审查卡片规则依据并提交。

~~~powershell
pnpm --filter @ticktale/llm exec vitest run test/player-prompts.test.ts
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/ai-player/player-content.test.ts test/ai-player/player-config.test.ts
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona plain-spoken --task speech
~~~

后两条是本任务新建的命令，当前尚未实现，不能在实施前宣称已经可运行。

## 任务 5：替换唯一模型调用实现

**Files**

- 重写 packages/llm/src/player/provider.ts。
- 同步 src/index.ts 和 test/llm-player.test.ts、test/player-fixtures.ts。
- 保留 src/client 的共享请求、鉴权、取消和用量设施。

**Interfaces**

~~~ts
interface PlayerTurnResult<A> extends TurnOutput<A> {
  gameId: string;
  playerId: string;
  requestId: string;
}
interface LlmPlayer {
  speak(context: PlayerContext, task: PlayerSpeechTask, call: PlayerCallOptions):
    Promise<PlayerTurnResult<SpeechAnswer>>;
  decide(context: PlayerContext, task: PlayerActionTask, call: PlayerCallOptions):
    Promise<PlayerTurnResult<PlayerActionAnswer>>;
}
~~~

playerId 等标识由宿主封装，不要求模型生成；不提供接受旧 PlayerContext 或旧结果的重载。

PlayerCallOptions 必须带宿主专用 requestTask 用量类别（不含 storyteller），按正式任务和参与者元数据生成；AI 对 AI 的 reply 仍归 ai-private-chat，不能借 reply 触发词绕过其额度。provider 拒绝缺少或不匹配的类别，不把该字段发给模型。

- [x] 用注入传输捕获真实请求体，断言两条消息、全量日志和 task 契约。
- [x] 先测试旧 intent/memo、旧平铺 say/suspect、followUps 全部拒绝。
- [x] 测试重复/错读数/自相矛盾的合法 JSON 不引发修复或二次请求。
- [x] 测试输出预算包含 update；投票不再使用 96 token 上限。初始统一上限 4096 tokens。
- [x] 删除 16K 上下文裁剪、动态补卡和语义 repair；完整输入超容量给明确容量错误。
- [x] 网络或结构解析失败最多重试一次同一新协议，服从现有 deadline/abort/预算；取消后晚响应不能返回有效结果。
- [x] 保留每次物理请求用量/额度计量；不要删除说书人共享的 repair 能力或消息类型。
- [x] 定向测试与类型检查通过后提交。

~~~powershell
pnpm --filter @ticktale/llm exec vitest run test/llm-player.test.ts test/player-chat.test.ts test/player-decision.test.ts test/chat-completion.test.ts
pnpm --filter @ticktale/llm typecheck
~~~

## 任务 6：唯一状态存储、同席协调与稳定回执

**Files**

- 新建 runtime/room-ai-state.ts、room-ai-turns.ts。
- 新建 test/ai-player/room-ai-state.test.ts、room-ai-turns.test.ts。
- 修改 packages/room/src/room-manager.ts、apps/server/src/application/create-application.ts 的内部聊天接受回执。
- 修改 packages/room/test/chat.test.ts 与 apps/server/test/transport/chat.integration.test.ts。

**Interfaces**

~~~ts
interface TurnReceipt {
  gameId: string;
  playerId: string;
  operationId: string;
  accepted: true;
  entryId?: string;
  seq?: number;
}
interface SeatStateSnapshot {
  revision: number;
  state: PlayerState;
}
interface SeatStateStore {
  read(): SeatStateSnapshot;
  commit(requestId: string, expectedRevision: number,
         patch: PlayerStatePatch): SeatStateSnapshot;
}
~~~

commit 对相同 requestId 幂等；版本不符拒绝，不能覆盖。协调器在执行外部写入前持有提交权，成功写入后不允许其他任务插入状态提交。执行者应把这一事务约束写入 room-ai-turns.ts 的模块注释。

- [x] 先写同席公聊/私聊/投票交错的测试：仅一个进入生成/提交区，强制操作抢占未提交可选草稿，已进入提交区的操作先完成；不同席可以并行。
- [x] 写有效 silent/skip 提交一次、取消/超时/非法结果零提交、迟到结果零提交测试。
- [x] 为内部 chatSend 返回稳定回执；deliveredOperations 从正文 fingerprint 改为操作标识对应的回执。operationId 重试返回原回执，不再次追加日志，不需要重复广播；新调用者冻结待提交消息，不在同一操作 ID 下更换草稿。
- [x] 用操作 ID、席位、频道和目标关联回执；删除正文相等匹配。接收重复回执、先回调后 Promise、推送失败但写入成功的场景。
- [x] 写入成功后只提交一次 update；操作结果未知时先查已接受状态，不能立即再选默认目标。
- [x] 新状态按 gameId/seat 隔离；game dispose 取消所有请求、清状态和提交记录，旧局晚事件不得污染新局。
- [ ] 运行并发/回执/房间集成测试；审查后提交。

任务 6 执行记录：房间全套 325 项、协调器/状态/上下文 17 项通过，房间和通信包类型检查通过；独立复审通过。真实 WebSocket 聊天集成测试暂被待退出的旧预设导入阻断，任务 9/11 切换后必须重跑。按本次工作树保留约束未创建提交。

~~~powershell
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/ai-player/room-ai-state.test.ts test/ai-player/room-ai-turns.test.ts test/transport/chat.integration.test.ts
pnpm --filter @ticktale/room test test/chat.test.ts
~~~

## 任务 7：保留机械调度，删除所有正文判断

**Files**

- 重写 runtime/room-ai-speech-queue.ts、room-ai-delivery.ts。
- 新建 runtime/room-ai-budget.ts、speech-types.ts、speech-timing.ts。
- 删除迁移后的 packages/llm/src/player/speech-scheduler-types.ts、speech-timing.ts 及旧出口。
- 重写 room-ai-speech-queue.test.ts、room-ai-delivery.test.ts。

**Interfaces**

- 队列消费 PlayerSpeechTask 与完整 PlayerTurnResult<SpeechAnswer>。
- 队列完成事件区分 speech-ready、silent、cancelled、expired、failed，均包含 requestId；不只返回可发送 intent。
- delivery 只把单条 say 原文交给 chat.send，并把 TurnReceipt 交给协调器。
- budget 只使用任务类别、额度、时钟、账号和请求用量，不读取正文或推断战术。

- [ ] 迁移延迟、冷却、输入暂停、私聊隔离、过期、阶段变化、机会 ID 去重和 dispose 测试。
- [ ] 写参数化对照：相同元数据配不同正文，调度请求的席位、trigger、截止和数量完全相同。

~~~ts
it.each(['你好。', '3号你是不是恶魔？', '我退水，我刚才说错了。'])(
  '正文不影响机会调度：%s', body => {
    const left = scheduleTrace({ seq: 7, senderSeat: 1, channel: 'public', body });
    const right = scheduleTrace({ seq: 7, senderSeat: 1, channel: 'public', body: '普通消息。' });
    expect(left).toEqual(right);
  }
);
~~~

scheduleTrace 是本任务测试内的夹具：注入固定时钟/随机源，只返回被安排任务的 seat、trigger、deadline，不调用模型、不返回正文。

- [ ] 删除 questionOrRequest、echoOnly、acknowledgement、normalizeContribution、directedQuestion、seenQuestions、openQuestions、waitingHumans、pendingQuestion 及正文点名分支。
- [ ] 删除重复发言拦截、multi-bubble group、followUps 和按字数计算阅读窗口；保留固定间隔/真人输入暂停。
- [ ] 移除 tacticalWhisper 的战术选择；合法私聊对象按机械规则轮转，模型决定 say/silent，额度不增加。
- [ ] 结构化提名事件仍产生辩护机会；私聊由收件人触发回复；无结构化 @ 时不再识别文本点名。
- [ ] queue 保存完整草稿并交协调器提交；不直接调用 memory.rememberResult。
- [ ] 定向测试通过并提交，删除原 LLM 调度文件而不是留 re-export。

~~~powershell
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/ai-player/room-ai-speech-queue.test.ts test/ai-player/room-ai-delivery.test.ts test/ai-player/room-ai-turns.test.ts
~~~

## 任务 8：完整接入原有游戏操作

**Files**

- 新建 runtime/room-ai-actions.ts。
- 收缩 room-ai-players.ts，迁移 choicePlan/votePlan/nominationPlan/abilityPlan/grimoire/commit。
- 删除 room-ai-vote-evidence.ts 及原投票证词复核状态。
- 新建 test/ai-player/room-ai-actions.test.ts；迁移 room-ai-players.test.ts 的操作场景。
- 涉及可空角色选择时同步 packages/protocol/src/dto/game.ts 与 apps/server/src/application/rooms/view-mapper.ts，以及对应 DTO/视图测试。
- 同时补齐 packages/core/src/engine/context.ts 与 storyteller/decision-point.ts 的正式可空角色元数据；实际 parser 已支持可空，但发布问题原来未携带权限。

**Interfaces**

~~~ts
interface ActionExecution {
  accepted: Promise<TurnReceipt>;
  completed: Promise<void>;
}
declare function executePlayerAction(
  task: PlayerActionTask, answer: PlayerActionAnswer, operationId: string
): ActionExecution;
~~~

接口内部沿用 application.request 的 actor 授权。accepted 与 completed 分开：技能可能先接受、后完成结算，不应一直占用本席模型回合。

- [ ] 三种选择均调用真正 decision.answer；测试候选、重复目标、min/max、空数组和可空角色，不能仅断言模型 JSON。
- [ ] 提名经过当前窗口、资格与候选检查，最终调用 game.command；全桌实际写入按现有房间串行机制执行。
- [ ] 投票保留 cursor、期限、管家资格、死亡票显式消费、写入暂停和恢复；先前接受票在失败重试中保持。
- [ ] 删除基于退水、旁证、圣徒字样和 focusEvidenceIds 的复投；若在资格变化或新公开事件游标到来后重新考虑，使用固定最多一次的复议额度，所有同类事件一视同仁，不检查正文。
- [ ] 猎手和月之子均保留真实 publicClaim 命令、目标、时间与次数；聊天“我开枪”不能触发技能。
- [ ] 魔典仍按 grant open/viewing/finish；无授权拒绝，内容只进入本席 information。
- [ ] confirm 保留类型/解析测试但不代答说书人；没有玩家授权生产者时不制造调用。
- [ ] 失败默认值用当前正式候选的稳定顺序；删除旧根据 imp/存活偏好排序的策略。默认操作不生成假的模型 update。
- [ ] 测试实际引擎继续推进，而不是把本地任务标 completed 就算成功；类型检查后提交。

~~~powershell
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/ai-player/room-ai-actions.test.ts test/ai-player/room-ai-players.test.ts test/ai-player/room-ai-matrix.test.ts
pnpm --filter @ticktale/protocol test
pnpm --filter @ticktale/core test
~~~

## 任务 9：组合根、配置与发布清单一次切换

**Files**

- 修改 runtime/room-ai-runtime.ts、room-ai-players.ts、room-player-model.ts、apps/server/src/server.ts。
- 修改 apps/server/src/application/rooms/room-game-usage.ts。
- 修改 scripts/ai-release.mjs、scripts/ai-release.test.mjs、scripts/ai-release-remote.sh、scripts/ai-release-remote.test.sh，以及根 package.json 的新资料验证入口。
- 修改 .github/workflows/deploy.yml，删除内嵌旧部署脚本，改为上传唯一受测 helper，并从实际产物校验资料、生成发布指纹、排空和验收。
- 修改 apps/server/src/infrastructure/release-gate.ts、test/infrastructure/release-drain.test.ts。
- 删除 player-presets.ts、presets/、player-wiki-knowledge.ts、room-ai-memory.ts 及其初始化/dispose 接线。

**Interfaces**

- 唯一组合根先通过 @ticktale/llm/player-content 与 @ticktale/content 正式子路径加载提示和资料快照，再创建 facts、state、turns、actions、speech、provider；不接受 mode/legacy/v1/v2 开关。
- 发布清单只接受 playerBundleSha256 和当前唯一协议标识；旧 presetsSha256 不作为可选 fallback。
- AI 用量记录从新 bundle/task 取元数据；不读取旧 presets 切片或旧 promptVersion 2。

- [ ] 先写组合根测试：创建一局只生成一组所有者；每席绑定正确账号模型、隔离状态；停局取消和清理。
- [ ] 从 server.ts 删除 createWikiKnowledge 注入、异常清理与 close dispose；保留 playerFetch 和账户模型工厂能力。
- [ ] 替换 playerBundleSha256 来源为提示摘要、共享内容摘要、规则源摘要和机械 timing；knowledgeSha256 改读 packages/content/knowledge/manifest.json。将旧目录查找 fallback 与旧清单字段一起删除。
- [ ] 把 packages/llm/content/player 和 packages/content 资产明确加入服务端、房间实验室、网页与回放所需发布文件；从发布产物实际目录运行 content:check，避免只在源码树查到文件。
- [ ] 用假文件树测试新发布可验、旧清单明确拒绝、产物缺少提示/卡片时明确失败。
- [ ] 保留共享账户的 /api/ai-presets、/api/admin/ai-presets；它们配置模型地址和凭据，不是旧玩家策略预设。
- [ ] 更新用量标签和样本输出版本；取消正文问答识别指标，保留机会/请求/接受/失败/取消计数。
- [ ] 跑运行时与发布测试，审查并提交；该提交仍不直接部署。

~~~powershell
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/ai-player/room-ai-runtime.test.ts test/infrastructure/release-drain.test.ts
node --test scripts/ai-release.test.mjs
~~~

Linux/CI 另运行 bash scripts/ai-release-remote.test.sh，不能在没有 bash 的环境标成通过。

## 任务 10：删除旧代码和活动文档入口

**Files**

- 删除 LLM 的 evidence.ts、disclosure.ts、speech-text.ts、role-mechanics.ts、task-context.ts、role-selection.ts、role-advice.ts。
- 清理 packages/llm/src/index.ts 的旧类型/函数导出及所有调用者。
- 删除仅覆盖旧机制的 player-disclosure.test.ts、player-mechanics.test.ts、player-knowledge.test.ts、player-task-context.test.ts；保密/结构测试迁到新文件后再删。
- 删除服务端旧 player-presets、player-wiki-knowledge、server-ai-wiki-knowledge 测试；迁移必要资料覆盖断言到 player-config.test.ts。
- 重写 test/support/room-ai-quality-fixture.ts、test/ai-player/saint-counterclaim.test.ts、packages/llm/test/player-quality/ 与 player-quality.test.ts、scripts/validate-five-seat.mjs。
- 更新 README.md、apps/server/README.md、packages/llm/README.md、AIPlayerPlan.md、docs/README.md、docs/design/README.md、docs/design/platform/ProjectStructure.md、docs/guides/gameplay/ai-seats.md、docs/reference/ai/。

**Interfaces**

- 评测只通过新正式组合根和新 TurnOutput 运行。
- 活动文档只链接新规范和真实存在的源码路径。
- 历史报告不参与执行，不转换成新版训练/评分契约。

- [ ] 先逐文件查询 import/export 和工具调用，迁移纯 ID 工具后删除整套正文模块；禁止留下空壳 re-export。
- [ ] 删除 publicRoleMechanic 这类仅供旧玩家语义校验的跨包映射；同步其生成/验证脚本，保留 UI/规则仍需的公开角色资料。
- [ ] 确认 full、公开角色数据、Wiki 链接和导入核验工具已迁入 packages/content，所有消费者使用新包；删除 characters 的知识旧目录与导出，不留下转发模块。
- [ ] brief 全量删除，包括 rules/play/bluff 数据、选择器、生成与审核分支；说书人只接完整章节，新 ruleKnowledge 不接受 packets。完整 Wiki 的 play/bluff 原文继续供页面阅读，独立说书人质量评测继续保留并更新资料结构。
- [ ] 评测脚本删除三代源码路径探测、旧结果解析和旧字段自动补齐，只加载当前实际路径；统一使用 llm 提示加载器与新 content 包接口，不各自保存硬提示或卡片。
- [ ] 将“模型说错被代码拦住”的断言改为“合法文本透传”；将内容质量判断放在离线评测，不接回生产链。
- [ ] 清理旧设计索引；历史文档留在 records/old 并明确历史用途。冻结基准不要求零旧词命中。
- [ ] 对下节旧符号扫描逐项归零或记录真实共享用途；不通过改名、注释掉调用或放进 legacy/ 达标。
- [ ] 定向质量/资料/发布测试通过后提交。

## 任务 11：全链验收与发布退出

### 必须通过的行为矩阵

| 场景 | 必须观察到 |
| --- | --- |
| 错读数、重复、改口、荒谬角色声明 | 结构合法原文可发送；无语义修复调用 |
| 文本变化、事件元数据不变 | 机械调度轨迹相同 |
| 私聊/隐藏身份变化 | 无关席位输入不变化 |
| 空更新/沉默 | 状态按规则保留或提交；无聊天和冷却 |
| 同席公聊、私聊、投票并发 | 唯一提交者；过期草稿不覆盖新状态 |
| 回执重复/先事件后返回/推送失败 | 外部操作与状态各确认一次 |
| 夜间三类选择 | 正式 decision 被回答，游戏继续 |
| 可选选择为空 | 真实提交空答案，未把本地 skip 当完成 |
| 投票资格/死亡票/暂停恢复 | 正式票务规则不回退 |
| 提名/猎手/月之子/魔典 | 每个接口真实执行且保留权限 |
| 全日志增长超容量 | 明确失败；不静默删历史或换旧提示 |
| full 迁包后的 Wiki/本机快照 | 正文、来源链接、懒加载和独立页面正常 |
| 说书人完整规则与长章节 | 能力/运作方式/规则细节齐全；无 brief/600 字截断 |
| 新局/换角/停局 | 初始化、缓存失效和旧请求取消正确 |
| 旧模型输出/配置/发布清单 | 明确拒绝，无转换和 fallback |

- [ ] 定向验证上述矩阵后运行包级、跨包和全仓检查。
- [ ] 使用脚本模型跑完一个涵盖夜间选择、聊天、提名、投票、死亡票与终局的房间流程；额外夹具覆盖猎手、月之子、魔典与换角。
- [ ] 真实模型样本单独记录模型配置、协议/卡片版本、token、延迟、原始两消息和输出；未经明确授权不消耗外部付费模型。没有真实采样时写“未执行”，不影响离线事实的报告。
- [ ] 执行零残留扫描，并人工审查剩余命中是否属于共享组件或历史证据。
- [ ] 发布前停止新局进入旧实例、排空既有局和请求；部署只含新实现的产物。
- [ ] 验证新局使用新 bundle 指纹，生产不加载旧路径；回退只能整版本且先排空，不能在线切换旧玩家实现。

### 验证命令

~~~powershell
pnpm --filter @ticktale/llm test
pnpm --filter @ticktale/server exec vitest run --fileParallelism=false test/ai-player
pnpm --filter @ticktale/room test
pnpm --filter @ticktale/protocol test
pnpm --filter @ticktale/content typecheck
pnpm --filter @ticktale/content test
pnpm --filter @ticktale/content wiki:verify
pnpm --filter @ticktale/web exec vitest run test/wiki
pnpm --filter @ticktale/server content:check
node --test scripts/ai-release.test.mjs
pnpm typecheck
pnpm test
pnpm build
~~~

根 build 原来在 characters 执行资料验证，实施后改为 @ticktale/content wiki:verify 加 Web 构建；不能把它宣称为服务端打包。服务端由自身 typecheck、集成测试和启动冒烟覆盖。Linux CI 追加远端发布 shell 测试。

### 零残留命令

~~~powershell
rg -n 'buildSeatViewpoint|ownPlayerClaimText|ownRoleChange|validateSkillReport|reportsSpecificReading|focusEvidenceIds|optionalMemo|disclosedToAudience|considerRoleId|reconsiderOn|speechStyleForOpportunity|loadPlayerPresets|FrozenPlayerPresets|followUps|createPlayerWikiKnowledge|presetsSha256' apps/server/src packages/llm/src scripts
rg -n 'questionOrRequest|echoOnly|normalizeContribution|directedQuestion|tacticalWhisper|voteEvidence|loadRoleAdvice|loadRoleRules' apps/server/src/application/ai-player packages/llm/src/player
rg -n 'src/ai-player|src/application/services/room-ai|playerPromptVersion: 2' scripts apps/server/src packages/llm/test/player-quality
rg -n '@ticktale/characters/knowledge|@ticktale/characters/wiki-reference|characters/src/knowledge|selectBrief|BriefSelection|AssertionPacket|ReviewedPacket|briefVersion' apps packages scripts package.json --glob '!**/node_modules/**' --glob '!**/dist/**'
rg --files apps/server/src/application/ai-player packages/llm/src/player
~~~

第一组生产和执行工具命中应为零；如果 shared client/storyteller 使用相似概念，按真实作用域核对，不能机械删共享 API。测试可含明确拒绝旧协议的字符串；历史 docs/records 和 docs/design/ai/old 不属于生产零残留范围。

另做人工依赖审查：当前组件调用图中不允许存在 legacy/、v1/v2 双实现、tryNewThenOld、旧字段默认补齐、旧目录搜索、旧稿生成器或以旧提示重试。全文 grep 不能代替这一步。

## 交付物与完成定义

1. llm/content/player 提示文案与 @ticktale/content 共享资料各有唯一来源，新两消息提示与发言/行动唯一协议。
2. 唯一 per-game/per-seat 认知状态及版本化提交。
3. 原始可见日志、固定角色资料和无语义调度；full 完整迁入新包，brief 所有生产用途退出。
4. 所有现有真实操作路径与合法性校验继续工作。
5. 旧模块、入口、字段、配置、工具回退、活动文档和相关测试完成退出。
6. 离线行为矩阵、全量检查及零残留报告；真实模型验证单独标注执行状态。
7. 单版本发布/排空与回退说明，无在局旧状态转换或兼容通道。

实施结束时按此清单逐项提供证据。仅“新路径能跑”或“主要测试通过”不足以宣布重构完成。
