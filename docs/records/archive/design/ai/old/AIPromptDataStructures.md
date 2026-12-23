# AI 玩家五段提示词数据结构规格

日期：2026-11-23。状态：设计规格草案。

本规格在 [AI 玩家提示词的生成架构](AICognitionArchitecture.md) 的五段职责内，定义提示词的逻辑内容、相关知识资产、模型输入视图与输出契约。第三段采用多套竞争解释：保留不同解释及其依据、矛盾和待区分信息，不强制收敛成唯一局势判断。

这里定义的是数据的含义、结构、取值、关联和边界，不包含生成算法、检索实现、评分公式、存储方案、调度流程或迁移步骤。类型采用 TypeScript 记法表达数据规格，不是现有代码的接口清单。文中的字段名是本规格的设计命名。

阅读入口：[通用类型](#2-通用标识-时间-证据与条件) · [第一段](#3-第一段-基础规则与剧本角色) · [第二段](#4-第二段-身份-信息与已做操作) · [第三段](#5-第三段记忆对话与认知状态) · [第四段](#6-第四段目标意图策略与计划) · [第五段](#7-第五段人设互动与情绪) · [模型输入输出](#8-请求上下文-模型输入视图与输出契约) · [贯穿示例](#9-贯穿示例与跨字段语义)。

## 1 范围与五段边界

### 1.1 五段内容

| 段 | 顶层结构 | 内容 | 语义责任 |
|---|---|---|---|
| ① | `RulesSegment` | 基础协议、剧本、角色与机制卡 | 描述本局规则允许什么 |
| ② | `KnowledgeSegment` | 本席认知身份、正式送达信息、公开事件、已做操作 | 描述本席正式获知和经历过什么 |
| ③ | `CognitionSegment` | 对话、主张、承诺、证据关系、棋盘、竞争解释 | 描述说过什么，以及当前有哪些可能解释 |
| ④ | `StrategySegment` | 长期目标、当前意图、候选、选定计划 | 描述准备实现什么变化、采取什么内容与行动 |
| ⑤ | `PersonaSegment` | 稳定人设、互动语境、可表现情绪、本次表达约束 | 描述已选内容以何种方式表达 |

五段是平行的逻辑结构，统一归属一个本席快照。第三段的渲染文字不是第四段的事实来源；第五段不能以人设或情绪为由改写第四段的计划。章节中出现的共同类型、任务上下文、输出契约均为配套结构，不增加第六段。

### 1.2 三种数据边界

| 边界 | 含义 | 典型对象 |
|---|---|---|
| 逻辑内容 | 一次认知快照中五段各自拥有的完整业务内容 | 主张、竞争解释、当前计划、人设 |
| 输入视图 | 本次模型被允许看到的五段内容子集 | 选择者的候选与解释，表达者的简报与风格 |
| 支撑资产或内部记录 | 用来定义业务语义，但不应整库进入一次提示词 | 原语目录、角色参数、机制校验约束、完整情绪依据 |

有类型定义不意味着该对象必须出现在每次请求。第8章明确两个模型的输入边界。任何输入视图都不能扩大本席原有的信息可见范围。

### 1.3 阅读约定

所有接口字段默认必填。`null` 表示字段适用但当前没有确定值；联合类型中不存在的字段表示该分支不适用。空数组表示该集合当前确实没有条目，不能用来暗示数据已完整而实际尚未取得或被裁剪。涉及筛选、未知或省略的集合另有状态或覆盖字段。

类型声明说明结构；随后的字段表说明语义、单位、范围和引用对象。标识符只表示关联，不包含结论；自然语言说明不能覆盖结构化字段的含义。接口继承的字段沿用父接口完整定义，不在每张表里重复。

`string` 用于名称、原话、解释或版本化词汇标识，不是可以随意塞入一段未定义 JSON 的容器。除原话与可读说明外，影响判断的语义必须有对应结构化字段。

## 2 通用标识 时间 证据与条件

### 2.1 基础标量

```ts
type EntityId = string;
type SourceId = string;
type RoleId = string;
type Seat = number;
type UnitInterval = number;
type SignedScore = number;
type Alignment = 'good' | 'evil';
type RoleCategory = 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'traveler' | 'fabled';
type Phase = 'setup' | 'night' | 'day' | 'ended';
```

| 类型 | 含义与取值 |
|---|---|
| `EntityId` | 某个业务对象的稳定非空标识，例如一条命题、一个解释、一个计划。字段所在接口决定引用对象类别；不同类别不得因文本相同而互认 |
| `SourceId` | 本席可见原始来源的稳定标识，指向正式送达、公开事件、动作记录或聊天原文。聊天标识的身份包含对局、频道与频道内序号，不把公私聊同序号视作同源 |
| `RoleId` | 当前规则版本中一个角色的稳定标识；显示名称变化不改变角色身份 |
| `Seat` | 当前对局内从1开始的整数座位号；不是用户账号或跨局玩家身份 |
| `UnitInterval` | 闭区间 `[0, 1]` 的数。具体字段定义它是强度、置信或匹配程度，不能一概解释为概率 |
| `SignedScore` | 闭区间 `[-1, 1]` 的有符号评价。正向有利、负向不利；只在同一评价维度和版本内比较 |
| `Alignment` | `good` 为善良阵营，`evil` 为邪恶阵营。未知以使用处的 `null` 表示，不凭角色类别补成已知阵营 |
| `RoleCategory` | `townsfolk` 镇民、`outsider` 外来者、`minion` 爪牙、`demon` 恶魔、`traveler` 旅行者、`fabled` 传奇角色。类别是规则分类，与一名玩家当前阵营不是同一字段 |
| `Phase` | `setup` 设置阶段、`night` 夜间、`day` 白天、`ended` 对局结束；阶段内更细的可见位置由 `GameTime.step` 表示 |

### 2.2 时间与观察顺序

```ts
interface GameTime {
  day: number;
  phase: Phase;
  step: number | null;
}

interface ObservationStamp {
  occurredAt: GameTime | null;
  observedAt: GameTime;
  observedSeq: number;
}
```

| 字段 | 含义与边界 |
|---|---|
| `GameTime.day` | 非负整数轮次编号；0用于正式夜昼轮次开始前，第一夜与第一天标记为1。它不是现实日期 |
| `GameTime.phase` | 所指游戏阶段；`ended` 表示已结束，而不是尚未开始 |
| `GameTime.step` | 本席可知的阶段内逻辑位置，非负整数；不知道更细位置时为 `null`。不暴露隐藏引擎事件序号 |
| `ObservationStamp.occurredAt` | 事件实际所指时间，未知则为 `null`；不能把获知时间当成发生时间 |
| `ObservationStamp.observedAt` | 本席收到该来源时的游戏时间 |
| `ObservationStamp.observedSeq` | 本席观察流中的非负单调序号；同一来源的重复引用不产生新的观察事件 |

第二天才获知的第一夜消息，`occurredAt` 可以指向第一夜，`observedAt` 必须保持第二天。它不属于第一天当时已经掌握的知识。

### 2.3 受众与快照

```ts
type Audience =
  | { kind: 'public' }
  | { kind: 'private'; seats: Seat[] }
  | { kind: 'self' };

interface SnapshotRef {
  gameId: EntityId;
  seat: Seat;
  observationRevision: number;
  rulesVersion: string;
  schemaVersion: string;
}
```

| 字段或分支 | 含义与边界 |
|---|---|
| `Audience.kind = public` | 本局公共频道范围；不表示所有现实账号在任意时刻都实际读过消息 |
| `Audience.kind = private` | 明确参与者组成的私密范围 |
| `Audience.seats` | 私密范围内全部参与座位，含说话人；无重复，至少两席。不能只列接收方而省略发言方 |
| `Audience.kind = self` | 仅该对象所属本席可知，例如私有计划；不是允许公开的默认值 |
| `SnapshotRef.gameId` | 本次对局标识 |
| `SnapshotRef.seat` | 本快照的认知主体。所有可见性均相对于该席判断 |
| `SnapshotRef.observationRevision` | 本席已纳入快照的观察版本，非负整数；不是全局隐藏世界的版本 |
| `SnapshotRef.rulesVersion` | 本局规则与机制资产绑定的版本 |
| `SnapshotRef.schemaVersion` | 本规格的结构与词汇语义版本；与角色资料版本分开 |

来源受众和计划受众各有含义：前者界定知识来自哪里，后者界定准备向谁表达。知道某条私聊内容并不自动授权在公共受众面前转述。

### 2.4 证据与依据性质

```ts
interface TextSpan {
  start: number;
  end: number;
}

interface EvidenceRef {
  sourceId: SourceId;
  span: TextSpan | null;
  relation: 'supports' | 'opposes' | 'context';
}

interface Provenance {
  evidence: EvidenceRef[];
  basis: 'observation' | 'mechanical' | 'interpretation';
  explanation: string;
}

type TruthValue = 'true' | 'false' | 'unknown' | 'conflicted';
```

| 字段或枚举 | 含义与边界 |
|---|---|
| `TextSpan.start` | 原文中的起始 UTF-16 码元偏移，含该位置，非负整数 |
| `TextSpan.end` | 原文中的结束 UTF-16 码元偏移，不含该位置，必须大于 `start` 且不超过原文长度 |
| `EvidenceRef.sourceId` | 原始来源引用，必须属于本席可见来源集合 |
| `EvidenceRef.span` | 引用的原文片段；`null` 表示引用整条来源或来源本来不是自由文本 |
| `EvidenceRef.relation` | `supports` 支持当前对象；`opposes` 反对当前对象；`context` 仅提供语境。它描述用途，不证明来源真实 |
| `Provenance.evidence` | 该判断使用的来源。不得通过引用另一个判断掩盖缺失原始来源；纯规则结论可为空，但其适用规则须在所属结构中有明确引用 |
| `Provenance.basis` | `observation` 直接可见记录；`mechanical` 规则关系或确定性约束；`interpretation` 对语言、可信度或局势的解释。此字段不是生产者名称 |
| `Provenance.explanation` | 对依据关系的简短说明；不可新增 `evidence` 和规则引用都不存在的事实 |
| `TruthValue.true` | 在注明的条件与依据下成立 |
| `TruthValue.false` | 在注明的条件与依据下不成立；不是没有找到证据 |
| `TruthValue.unknown` | 依据不足或语义尚未确定 |
| `TruthValue.conflicted` | 同时存在支持与反对材料，尚不能消解 |

“有人说过X”为真，与“X为真”是不同命题。即使前者来自直接观察，后者仍可能是 `unknown` 或 `conflicted`。

### 2.5 语义值与命名参数

```ts
type EntityRef =
  | { kind: 'seat'; seat: Seat }
  | { kind: 'role'; roleId: RoleId }
  | { kind: 'entity'; entityId: EntityId }
  | { kind: 'table' };

type Datum =
  | { kind: 'seat'; value: Seat }
  | { kind: 'seats'; value: Seat[] }
  | { kind: 'role'; value: RoleId }
  | { kind: 'roles'; value: RoleId[] }
  | { kind: 'alignment'; value: Alignment }
  | { kind: 'number'; value: number; unit: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'text'; value: string }
  | { kind: 'entity'; value: EntityId }
  | { kind: 'time'; value: GameTime }
  | { kind: 'audience'; value: Audience }
  | { kind: 'reading'; value: ReadingValue };

interface NamedValue {
  name: string;
  value: Datum;
}

interface ReadingValue {
  shapeId: EntityId;
  fields: NamedValue[];
}
```

| 字段或分支 | 含义与边界 |
|---|---|
| `EntityRef.kind` | 所指对象类别：`seat` 座位、`role` 规则角色、`entity` 其他有类型的业务对象、`table` 整个局面 |
| `EntityRef.seat / roleId / entityId` | 对应分支的引用值；`table` 分支没有额外身份字段。`entityId` 的目标类型由使用处约定 |
| `Datum.kind = seat / seats` | 单个座位或有序座位列表；列表顺序是否有意义由所属机制或语义字段规定，不隐式排序 |
| `Datum.kind = role / roles` | 单个角色或角色列表，不包含未在本局规则资产中定义的角色 |
| `Datum.kind = alignment` | 一个明确阵营值 |
| `Datum.kind = number` | 有限数值。`unit` 是所属字段规定的单位，如 `players`、`votes`、`uses`；不能把数量和评价分数混用 |
| `Datum.kind = boolean` | 一个确定布尔值；未知状态不能写成 `false` |
| `Datum.kind = text` | 无法进一步拆分的规则文本值或原话；不是供后续任意执行的指令 |
| `Datum.kind = entity` | 业务对象标识，例如被撤回的声明ID；目标类别由参数定义限定 |
| `Datum.kind = time / audience` | 完整的游戏时间或受众对象 |
| `Datum.kind = reading` | 一个完整结构化读数，允许同时包含两个座位、角色、数量等多个有关系的字段；不能把复合读数压成无类型字符串 |
| `Datum.value` | 各分支的具体值，必须符合该分支定义。所有 `kind` 互斥 |
| `NamedValue.name` | 所属规则或语义签名中定义的参数名；同一参数集合内唯一 |
| `NamedValue.value` | 参数绑定的类型化值，不能用显示名称代替角色或座位标识 |
| `ReadingValue.shapeId` | 第一段 `ReadingShape.id`，界定这些字段组合表示什么结果；未知形状的原话保留为未解析，不伪造形状ID |
| `ReadingValue.fields` | 与该结果形状一一对应的实际字段值。每个必需字段出现一次；字段可以引用另一个有明确形状的读数，但不能形成循环对象 |

### 2.6 参数化谓词与条件表达式

```ts
interface PredicateRef {
  name: string;
  arguments: NamedValue[];
}

type ConditionExpr =
  | { kind: 'predicate'; query: PredicateRef }
  | { kind: 'all' | 'any'; terms: ConditionExpr[] }
  | { kind: 'not'; term: ConditionExpr }
  | { kind: 'unresolved'; text: string; evidence: EvidenceRef[] };
```

| 字段或分支 | 含义与边界 |
|---|---|
| `PredicateRef.name` | 已定义查询的稳定名称，例如“某席被提名”。谓词名称与参数签名一起界定含义，不能仅凭自然语言名称猜测 |
| `PredicateRef.arguments` | 查询参数；零参数谓词使用空数组，目标、时间、受众等参数不得遗漏 |
| `ConditionExpr.kind = predicate` | 单个条件；`query` 为所查询的谓词 |
| `ConditionExpr.kind = all` | `terms` 中所有条件同时满足；`terms` 必须非空 |
| `ConditionExpr.kind = any` | `terms` 中至少一个条件满足；`terms` 必须非空 |
| `ConditionExpr.kind = not` | `term` 的否定；未知的否定仍为未知，冲突不因加否定而变成确定 |
| `ConditionExpr.kind = unresolved` | 原话有条件，但尚不能明确结构化；`text` 保留条件文字，`evidence` 保留出处。它不能充当已经成立的前提 |

`ConditionExpr | null` 中的 `null` 表示无附加条件，不表示条件未知。条件未知必须使用 `unresolved`。谓词的具体答案和依据由第三段的 `CognitionPredicateResult` 表达。

### 2.7 谓词词汇的定义

```ts
interface PredicateDefinition {
  name: string;
  purpose: 'state-query' | 'semantic-content' | 'both';
  parameters: PredicateParameterDefinition[];
  meaning: string;
  epistemicClass: 'deterministic' | 'interpretive' | 'not-applicable';
}

interface PredicateParameterDefinition {
  name: string;
  valueKind: Datum['kind'];
  required: boolean;
  meaning: string;
}
```

| 字段 | 含义与边界 |
|---|---|
| `PredicateDefinition.name` | 稳定词汇名；同一语义版本中唯一，不能因消费者不同而改变含义 |
| `purpose` | `state-query` 对认知状态提出查询；`semantic-content` 表达一个计划中的命题、问题或行动内容；`both` 可在两种语境中使用。表达一个命题不等于已经查询得知它为真 |
| `parameters` | 具名参数签名，名称唯一；无参数谓词可为空。`PredicateRef.arguments` 不能传入签名未定义的字段 |
| `meaning` | 完整说明该谓词的主体、关系、参数意义与适用范围 |
| `epistemicClass` | `deterministic` 可按明确可见事实及规则判断；`interpretive` 含信念判断；纯表达而无状态查询含义的条目为 `not-applicable`。条件假设会进一步限制确定性 |
| `PredicateParameterDefinition.name` | 此谓词的参数名，与引用处的 `NamedValue.name` 对应 |
| `valueKind` | 参数的 `Datum` 分支；结果形状、具体角色等约束在谓词含义与关联机制中明确 |
| `required` | 是否必须绑定；非必需参数缺失只具有该谓词明确定义的意义，不默认为全桌或所有时间 |
| `meaning` | 参数的业务含义、单位及遗漏时的意义 |

这份词汇定义属于各段共用的语义资产，不是附加的长篇提示词。第三段第5.10节列出局势查询词汇；角色资产可提供相关机制词汇。第四段的 `PredicateRef` 也可以使用明确的表达词汇，例如：

| 表达词汇 | 必需参数 | 含义 |
|---|---|---|
| `has-role` | `player: seat`、`role: role` | 内容命题“某席是该角色”；否定表示不是该角色，不表示从未声称过 |
| `has-alignment` | `player: seat`、`alignment: alignment` | 内容命题“某席属于该阵营”；与本人如何声明分开 |
| `alignment-count` | `players: seats`、`alignment: alignment`、`count: number` | 所列互异座位中恰有指定数量属于该阵营；数量单位为 `players`，为0至座位数的整数 |
| `claims-role` | `speaker: seat`、`role: role` | 元命题“说话人曾声称该角色”；否定只表示没有作过该声明，不表示不是该角色 |
| `reports-reading` | `speaker: seat`、`reading: reading` | 报告一份完整读数；所指游戏时间由该语义项的 `refersToTime` 给出，真假与归属另行限定 |
| `requests-reading` | `from: seat` | 请求指定对象说明读数；所问时间由 `refersToTime` 给出，本词汇本身不声称读数内容 |
| `withholds-role` | `speaker: seat` | 本次暂缓披露身份，不附带未来披露期限或承诺 |
| `supports-nominee` | `speaker: seat`、`target: seat` | 表达对特定提名对象的支持，不直接执行举手动作 |

前三项可以作为内容或状态查询，`purpose=both`，涉及他人隐藏身份时属于 `interpretive`；`claims-role` 的存在性可以据已观察声明判断，`purpose=both`、`epistemicClass=deterministic`。其余条目为 `semantic-content`，`epistemicClass=not-applicable`。表中参数均为必需。其他词汇必须同样具有明确签名，不能仅用一个新字符串冒充已定义语义。

外层的 `polarity` 否定整个 `content`，不否定前置 `condition`，也不改变 `attribution` 的归属。“我不是某角色”使用负极性的 `has-role`；“我从未声称该角色”使用负极性的 `claims-role`。表达词汇中的内容主体与引用说话人是两种角色：引用4号对6号的判断时，内容对象是6号，归属仍是4号。`reports-reading.speaker` 表示当前被表达的报告者，必须等于该语义的归属说话人；`claims-role.speaker` 表示被谈论的历史声明者，可以与当前叙述归属不同。

单一内容时点以 `refersToTime` 为权威，不在参数中重复一个可独立变化的 `at`。确需比较多个时点的词汇，必须在签名中说明各时间参数的不同作用，不能用它们悄悄改写外层所指时间。


## 3 第一段 基础规则与剧本角色

### 3.1 RulesSegment 与规则文本

```ts
interface RulesSegment {
  script: ScriptDescriptor;
  protocol: ProtocolClause[];
  basicRules: PublicRuleStatement[];
  roles: RoleCard[];
}

interface ScriptDescriptor {
  id: EntityId;
  name: string;
  version: string;
  roleIds: RoleId[];
  publicRuleIds: EntityId[];
}

interface ProtocolClause {
  id: EntityId;
  category: 'identity' | 'mechanics' | 'evidence' | 'output';
  text: string;
}

interface PublicRuleStatement {
  id: EntityId;
  topic: 'setup' | 'time' | 'communication' | 'nomination' | 'vote' | 'death' | 'victory' | 'exception';
  text: string;
  relatedRoleIds: RoleId[];
}
```

| 字段 | 含义与边界 |
|---|---|
| `RulesSegment.script` | 本局剧本身份与版本；不包含本局实际角色分配 |
| `RulesSegment.protocol` | 对模型行为的基础协议，不携带座位私有事实 |
| `RulesSegment.basicRules` | 本局适用的公开基础规则；规则例外仍须明确标记 |
| `RulesSegment.roles` | 本剧本全部角色的机制卡，不等于这些角色全部实际在场 |
| `ScriptDescriptor.id / name` | 剧本稳定标识与显示名称 |
| `ScriptDescriptor.version` | 剧本配置版本，与 `SnapshotRef.rulesVersion` 指向同一套冻结规则资产中的配置 |
| `ScriptDescriptor.roleIds` | 剧本角色全集，无重复；包括未在本局实际出现的可用角色 |
| `ScriptDescriptor.publicRuleIds` | 此剧本采用的公开规则条目标识 |
| `ProtocolClause.id` | 协议条目稳定标识 |
| `ProtocolClause.category` | `identity` 玩家身份与任务边界；`mechanics` 机制表述边界；`evidence` 来源引用边界；`output` 输出契约边界 |
| `ProtocolClause.text` | 一条完整、可读的协议说明；不会授权越过其他段的可见性与权限 |
| `PublicRuleStatement.id` | 公开规则的稳定标识，可被机制卡或依据引用 |
| `PublicRuleStatement.topic` | `setup` 设置、`time` 时间阶段、`communication` 沟通、`nomination` 提名、`vote` 投票、`death` 死亡、`victory` 胜负、`exception` 特殊例外 |
| `PublicRuleStatement.text` | 该规则的完整语义说明，保留适用条件与例外 |
| `PublicRuleStatement.relatedRoleIds` | 与该规则直接有关的角色；空数组表示通用规则，不表示未知角色集合 |

第一段里的“本局有某角色”表示该角色属于剧本，不能据此推断它已被分配给玩家。模型的本席身份只在第二段给出。

### 3.2 RoleCard 与 AbilityCard

```ts
interface RoleCard {
  id: RoleId;
  name: string;
  category: RoleCategory;
  defaultAlignment: Alignment | null;
  text: string;
  abilities: AbilityCard[];
  setupConstraintIds: EntityId[];
  coverage: 'complete' | 'partial' | 'unsupported';
}

interface AbilityCard {
  id: EntityId;
  summary: string;
  triggers: AbilityTrigger[];
  actor: 'self' | 'storyteller' | 'automatic';
  targets: TargetSpec | null;
  results: ReadingShape[];
  usage: UsageLimit;
  impairments: ImpairmentRule[];
  exceptions: MechanicException[];
  ruleIds: EntityId[];
}
```

| 字段 | 含义与边界 |
|---|---|
| `RoleCard.id / name` | 角色稳定标识与公开名称；两者均不能因正文省略而消失 |
| `RoleCard.category` | 规则分类，不是本席当前阵营 |
| `RoleCard.defaultAlignment` | 规则通常赋予该角色的阵营；无单一默认值则为 `null`，不能覆盖正式告知的当前阵营 |
| `RoleCard.text` | 角色能力的简短通俗说明；不增加结构与正式规则未提供的机制 |
| `RoleCard.abilities` | 该角色所有独立能力或规则效果，顺序仅作阅读顺序，不隐含执行顺序 |
| `RoleCard.setupConstraintIds` | 与人数构成、角色数量或设置有关的机制约束ID；指向内部 `MechanicConstraintDefinition` |
| `RoleCard.coverage` | `complete` 该版本所需机制已被完整描述；`partial` 只覆盖部分机制；`unsupported` 仅有角色身份与公开说明、没有可靠结构化机制。不能把后两者当成“任意报法都合法” |
| `AbilityCard.id` | 角色能力的稳定标识；一个角色多项能力不可共用同一ID |
| `AbilityCard.summary` | 这一项能力的可读说明 |
| `AbilityCard.triggers` | 能力生效或被询问的条件列表；列表项是各个适用入口，不表示全部同时发生 |
| `AbilityCard.actor` | `self` 本席作出能力选择；`storyteller` 说书人决定相关操作；`automatic` 自动规则效果。它不表示能力目标是谁 |
| `AbilityCard.targets` | 对目标的结构约束；能力无选择目标时为 `null` |
| `AbilityCard.results` | 该能力允许的结果形状集合；空数组表示不向本席返回信息，不代表可以自由编造返回值 |
| `AbilityCard.usage` | 使用次数或频率的规则上限，不是本席当前剩余次数 |
| `AbilityCard.impairments` | 失能或错误信息条件的规则描述；不表示本席实际处于这些状态 |
| `AbilityCard.exceptions` | 明确的机制例外；空数组表示该卡没有列出的例外 |
| `AbilityCard.ruleIds` | 解释本能力所需的公开规则ID |

### 3.3 触发 目标与使用限制

```ts
interface AbilityTrigger {
  timing: 'setup' | 'first-night' | 'each-night' | 'each-night-except-first' | 'day' | 'on-death' | 'on-execution' | 'passive' | 'custom';
  condition: ConditionExpr | null;
  ruleId: EntityId;
}

interface TargetSpec {
  domain: 'player' | 'role' | 'alignment';
  min: number;
  max: number;
  distinct: boolean;
  maySelectSelf: boolean | null;
  eligibility: ConditionExpr | null;
}

interface UsageLimit {
  scope: 'game' | 'day' | 'night' | 'trigger';
  maxUses: number | null;
  consumesOn: 'submission' | 'valid-attempt' | 'resolution' | 'never';
  ruleId: EntityId;
}
```

| 字段 | 含义与边界 |
|---|---|
| `AbilityTrigger.timing` | `setup` 设置；`first-night` 首夜；`each-night` 每夜；`each-night-except-first` 除首夜外每夜；`day` 白天；`on-death` 死亡时；`on-execution` 处决时；`passive` 被动持续；`custom` 由所引规则明确的特殊时机 |
| `AbilityTrigger.condition` | 时机之外的附加条件；`null` 表示没有附加条件 |
| `AbilityTrigger.ruleId` | 对应公开规则或角色规则条目的ID；`custom` 不得缺少可读规则说明 |
| `TargetSpec.domain` | 目标是座位、角色还是阵营，不同领域不可混选 |
| `TargetSpec.min / max` | 最少和最多目标数，非负整数且 `min <= max`；固定数量时两值相等 |
| `TargetSpec.distinct` | 多个目标是否必须互异 |
| `TargetSpec.maySelectSelf` | 玩家目标时是否允许选择自己；非玩家目标为 `null` |
| `TargetSpec.eligibility` | 对目标资格的附加条件，例如存活资格；`null` 表示没有额外资格条件 |
| `UsageLimit.scope` | 限额作用范围：整局、每天、每夜或每次规则触发 |
| `UsageLimit.maxUses` | 该范围最多允许的次数，非负整数；`null` 表示规则未设次数上限，不表示次数未知 |
| `UsageLimit.consumesOn` | `submission` 提交即计次；`valid-attempt` 有效尝试计次；`resolution` 结算时计次；`never` 不消耗次数。具体何为有效由 `ruleId` 界定 |
| `UsageLimit.ruleId` | 次数与消耗语义的规则出处 |

这些字段表达规则能力，不授予当前行动机会。即使规则允许某种动作，本次请求仍只能使用第8章任务给出的行动选项。

### 3.4 结果形状

```ts
interface ReadingShape {
  id: EntityId;
  kind: 'count' | 'role' | 'alignment' | 'pair-with-role' | 'relation' | 'notice' | 'custom';
  description: string;
  fields: MechanicFieldSpec[];
  conditions: ConditionExpr[];
}

interface MechanicFieldSpec {
  name: string;
  valueKind: Datum['kind'];
  description: string;
  required: boolean;
  minimum: number | null;
  maximum: number | null;
  allowedValues: Datum[] | null;
}
```

| 字段 | 含义与边界 |
|---|---|
| `ReadingShape.id` | 结果模式的稳定标识，同形状可被不同能力引用 |
| `ReadingShape.kind` | `count` 数量；`role` 角色；`alignment` 阵营；`pair-with-role` 两席与某角色的关系；`relation` 其他关系；`notice` 正式通知；`custom` 已明确字段定义的扩展结果 |
| `ReadingShape.description` | 结果的完整解释，尤其说明“其中之一”与“分别都是”等关系差别 |
| `ReadingShape.fields` | 结果所含命名字段；字段名唯一。实际值由 `NamedValue[]` 表达 |
| `ReadingShape.conditions` | 字段之间与结果适用条件的关系，例如数量范围依赖当时存活人数。无额外条件时为空数组 |
| `MechanicFieldSpec.name` | 结果字段名，如 `players`、`role`、`count`；与实际读数的 `NamedValue.name` 对应 |
| `MechanicFieldSpec.valueKind` | 允许的 `Datum.kind`，不能以文本值替代明确的座位或角色值 |
| `MechanicFieldSpec.description` | 字段的领域含义、列表顺序含义和数值单位 |
| `MechanicFieldSpec.required` | 一个完整结果是否必须包含此字段 |
| `MechanicFieldSpec.minimum / maximum` | 数值型字段的数值下上界，列表型字段的元素数量下上界；其他类型为 `null`。某侧为 `null` 表示该侧没有静态界限，动态界限由 `conditions` 说明 |
| `MechanicFieldSpec.allowedValues` | 封闭枚举值集合；`null` 表示不设静态枚举。空数组意味着该字段没有可接受值，不能用它表示“不限制” |

结果形状是内容契约。例如 `pair-with-role` 可以包含两个座位和一个角色，但不能被表达者改写成“我单独查验了其中某人”。`custom` 的存在不允许省略具体字段与规则意义。

### 3.5 干扰 例外与内部规则约束

```ts
interface ImpairmentRule {
  state: 'drunk' | 'poisoned' | 'custom';
  effect: 'ability-disabled' | 'information-unreliable' | 'registration-change' | 'custom';
  condition: ConditionExpr | null;
  text: string;
  ruleId: EntityId;
}

interface MechanicException {
  id: EntityId;
  condition: ConditionExpr;
  effect: string;
  ruleId: EntityId;
}

interface MechanicConstraintDefinition {
  id: EntityId;
  scope: 'setup' | 'ability' | 'result' | 'registration';
  roleIds: RoleId[];
  assumption: ConditionExpr | null;
  requirement: ConditionExpr;
  text: string;
}
```

| 字段 | 含义与边界 |
|---|---|
| `ImpairmentRule.state` | `drunk` 醉酒、`poisoned` 中毒、`custom` 所引规则定义的其他状态；本字段描述规则可能性 |
| `ImpairmentRule.effect` | `ability-disabled` 能力失效；`information-unreliable` 信息不可靠；`registration-change` 登记改变；`custom` 规则明确的其他影响 |
| `ImpairmentRule.condition` | 影响成立的附加条件，`null` 为无附加条件 |
| `ImpairmentRule.text / ruleId` | 影响的可读说明及规则出处；不得写入本局未向本席披露的实际干扰状态 |
| `MechanicException.id` | 例外条目标识 |
| `MechanicException.condition` | 例外的适用条件；不能把例外描述成无条件通则 |
| `MechanicException.effect` | 规则层面的结果说明，不是预测玩家反应 |
| `MechanicException.ruleId` | 例外出处 |
| `MechanicConstraintDefinition.id` | 内部约束标识，可被角色卡与依据引用 |
| `MechanicConstraintDefinition.scope` | 约束作用于设置、能力使用、信息结果或登记关系 |
| `MechanicConstraintDefinition.roleIds` | 涉及的角色；空数组表示不限定角色的通用约束 |
| `MechanicConstraintDefinition.assumption` | 此约束成立所依赖的假设，例如“信息未受干扰”；`null` 表示无额外假设 |
| `MechanicConstraintDefinition.requirement` | 在假设成立时应满足的条件 |
| `MechanicConstraintDefinition.text` | 约束的可读含义 |

`MechanicConstraintDefinition` 属于内部规则资产，不是额外塞入提示词的校验长文。带假设的约束不能被当成无条件事实。机制卡中允许列出干扰机制，但不能因此向本席揭示真实的幕后状态。

## 4 第二段 身份 信息与已做操作

### 4.1 KnowledgeSegment

```ts
interface KnowledgeSegment {
  self: SelfKnowledge;
  players: PlayerPublicState[];
  information: InformationDelivery[];
  publicFacts: PublicFact[];
  actions: OwnActionRecord[];
}

interface SelfKnowledge {
  seat: Seat;
  perceivedRoleId: RoleId | null;
  knownAlignment: Alignment | null;
  grantedAbilityIds: EntityId[];
  identitySourceIds: SourceId[];
  alignmentSourceIds: SourceId[];
}

interface PlayerPublicState {
  seat: Seat;
  name: string;
  life: 'alive' | 'dead' | 'unknown';
  deadVote: 'available' | 'spent' | 'not-applicable' | 'unknown';
  sourceIds: SourceId[];
}
```

| 字段 | 含义与边界 |
|---|---|
| `KnowledgeSegment.self` | 本席被正式告知的认知身份，不是后台真实身份 |
| `KnowledgeSegment.players` | 本席可见的完整座位与公开状态清单，不含猜测角色 |
| `KnowledgeSegment.information` | 正式送达本席的全部信息记录；包括仍未公开的信息 |
| `KnowledgeSegment.publicFacts` | 本席已收到的公开事件记录 |
| `KnowledgeSegment.actions` | 本席已提交或已获知处理结果的操作记录；不是尚未执行的计划 |
| `SelfKnowledge.seat` | 认知主体，必须与快照席位相同 |
| `SelfKnowledge.perceivedRoleId` | 当前正式认知身份；尚未获知时为 `null`。不能用推理出来的“真实身份”替换它 |
| `SelfKnowledge.knownAlignment` | 本席正式获知的当前阵营；未知为 `null`，不由角色默认阵营强行填充 |
| `SelfKnowledge.grantedAbilityIds` | 正式告知本席拥有或可使用的能力ID；空数组表示当前没有已授予能力，不揭示未告知的失效状态 |
| `SelfKnowledge.identitySourceIds` | 当前认知身份的正式来源；身份尚未知时可为空 |
| `SelfKnowledge.alignmentSourceIds` | 当前阵营认知的正式来源；阵营未知时可为空 |
| `PlayerPublicState.seat / name` | 当前座位与显示名；显示名不是来源归属的主键 |
| `PlayerPublicState.life` | `alive` 已知存活、`dead` 已知死亡、`unknown` 尚无足够公开信息 |
| `PlayerPublicState.deadVote` | `available` 已知仍有亡者票；`spent` 已知已耗尽；`not-applicable` 当前不适用该资源；`unknown` 状态未获知 |
| `PlayerPublicState.sourceIds` | 上述状态所依据的正式来源，不能引用玩家未经核实的自述作为公开状态依据 |

第二段不含玩家聊天。一个人公开说自己死亡，仍属于第三段主张；引擎正式宣布死亡，才进入本段事实。

### 4.2 正式来源头与信息送达

```ts
interface OfficialFactHeader {
  id: SourceId;
  stamp: ObservationStamp;
  audience: Audience;
}

interface InformationDelivery extends OfficialFactHeader {
  kind: 'identity' | 'alignment' | 'ability-result' | 'private-notice';
  abilityId: EntityId | null;
  shapeId: EntityId | null;
  values: NamedValue[];
  text: string;
  aboutTime: GameTime | null;
}
```

| 字段 | 含义与边界 |
|---|---|
| `OfficialFactHeader.id` | 不可混淆的正式来源ID；一条记录被多处引用仍为同一来源 |
| `OfficialFactHeader.stamp` | 原事件所指时间、本席收到时间与观察顺序 |
| `OfficialFactHeader.audience` | 此次正式送达允许知悉的受众；必须包含本席或为本席自己 |
| `InformationDelivery.kind` | `identity` 身份告知；`alignment` 阵营告知；`ability-result` 技能信息；`private-notice` 其他正式私有通知 |
| `InformationDelivery.abilityId` | 产生信息的能力ID；非能力消息或未获知来源能力时为 `null` |
| `InformationDelivery.shapeId` | 对应第一段结果形状ID；不适用或没有可可靠对应的结构形状时为 `null` |
| `InformationDelivery.values` | 正式告知的类型化结果值；不能把推断结果补入此数组。无结构化字段的正式通知可为空，但 `text` 仍保留完整意义 |
| `InformationDelivery.text` | 本席实际收到的信息内容，保留主体、否定、数量、时间与条件 |
| `InformationDelivery.aboutTime` | 信息内容描述的游戏时间，例如“昨夜”；未给出时为 `null`，不自动等于送达时间 |

本结构确认“信息以这个内容送达过”。它不保证其内容准确反映真实世界，不携带后台醉毒、登记或隐藏身份的纠正值。

### 4.3 公开事件

```ts
interface PublicFact extends OfficialFactHeader {
  audience: { kind: 'public' };
  kind: 'phase' | 'nomination' | 'vote-result' | 'execution' | 'death' | 'revival' | 'announcement' | 'game-result';
  subjects: Seat[];
  values: NamedValue[];
  text: string;
  relatedFactIds: SourceId[];
}
```

| 字段 | 含义与边界 |
|---|---|
| `audience` | 固定为公共范围；私有系统消息属于 `information` |
| `kind` | `phase` 阶段公告；`nomination` 提名；`vote-result` 票数结果；`execution` 处决；`death` 死亡；`revival` 复活；`announcement` 其他公开公告；`game-result` 对局结果 |
| `subjects` | 公告明确涉及的座位；全局事件且不指向具体座位时为空 |
| `values` | 公告实际公开的字段，如票数、是否通过、阶段；未公开死因不能在此补入 |
| `text` | 公开公告的完整意义，不能加入解释性猜测 |
| `relatedFactIds` | 明确相关的先前正式事件，例如票决结果关联某次提名；未知关联时为空而不猜测 |

### 4.4 本席操作

```ts
interface OwnActionRecord extends OfficialFactHeader {
  actionId: EntityId;
  kind: 'nominate' | 'vote' | 'ability' | 'pass' | 'choice' | 'confirm';
  actor: Seat;
  targetSeats: Seat[];
  choices: NamedValue[];
  state: 'submitted' | 'accepted' | 'resolved' | 'rejected';
  resultFactIds: SourceId[];
  text: string;
}
```

| 字段 | 含义与边界 |
|---|---|
| `actionId` | 一次具体动作的身份。同一动作的提交记录与结算记录可引用相同动作ID，但各自拥有不同来源ID |
| `kind` | `nominate` 提名；`vote` 当前投票选择；`ability` 技能操作；`pass` 明确放弃机会；`choice` 其他规则选项；`confirm` 确认规则提示 |
| `actor` | 本席座位；本结构不承载其他人的动作历史 |
| `targetSeats` | 已提交的目标座位；无玩家目标时为空 |
| `choices` | 动作的其他明确参数，如是否举手、选择角色、技能ID；使用该动作规定的命名字段 |
| `state` | `submitted` 已提交但尚未知是否受理；`accepted` 已受理；`resolved` 已知结算；`rejected` 已明确拒绝。未获确认不能写成成功 |
| `resultFactIds` | 已收到的正式处理结果或技能反馈来源ID；尚无结果时为空 |
| `text` | 对这次操作及已知处理状态的可读说明 |

一次计划、一个生成好的气泡或模型建议均不属于已做操作。已发言内容属于第三段聊天记录，其实际披露由第三段受众记录表达。

### 4.5 完整性边界

第二段的正式信息、事件与操作不因预算不足而丢行。每条事实可以采用更紧凑的表达，但其语义字段、来源身份及条件必须完整。任何集合为空都表示该快照确实没有相应记录，不能表示“这些记录省略了”。

本席身份与玩家列表是当前事实投影，正式来源记录保留历史含义。例如当前认知身份变化不会把先前收到的身份消息改写成新身份。聊天、局势评估、假设和计划不混入本段。


## 5 第三段：记忆、对话与认知状态

### 5.1 职责、边界与顶层对象

第三段描述本席在指定观察时点记得什么、听到了哪些主张、有哪些相互竞争的解释，以及哪些问题尚不能确定。它不决定长期目标、当下目的或选用战术。第二段中的正式投递和行动仍是第二段内容；本章以来源引用表达这些事实对认知状态的意义，不复制一份引擎事实正文。

本章的结构化状态与第三段的呈现文字是两种对象。策略模块、第三段渲染器与第五段约束渲染器可查询同一份结构化状态；任何一段都不以另一段已经写好的文本作为输入。五段的 `SnapshotRef` 必须相同。本章定义的是这一快照里的数据含义，不规定转写、检索、评分、存储或更新算法。

以下 `EntityId`、`SourceId`、`Seat`、`RoleId`、`GameTime`、`ObservationStamp`、`Audience`、`SnapshotRef`、`TextSpan`、`EvidenceRef`、`Provenance`、`EntityRef`、`Datum`、`PredicateRef`、`ConditionExpr`、`TruthValue`、`UnitInterval` 均沿用第二章。所有本章实体 ID 在本局内唯一；来源 ID 指向账本，不得以派生文字代替原文来源。文本字段不允许空字符串，明确没有文本时使用 `null`。

```ts
interface CognitionSegment {
  snapshot: SnapshotRef;
  messages: CognitionMessage[];
  records: SpeechRecord[];
  propositions: CognitionProposition[];
  assertions: PlayerAssertion[];
  retractions: RetractionLink[];
  commitments: SpeechCommitment[];
  evidenceGraph: CognitionEvidenceGraph;
  board: CognitionBoard;
  hypothesisSets: HypothesisSet[];
  credibility: CredibilityAssessment[];
  values: CognitionValueAssessment[];
  disclosures: AudienceDisclosure[];
  predicates: CognitionPredicateResult[];
  unknowns: CognitionUnknown[];
  presentation: CognitionPresentation;
  coverage: CognitionCoverage[];
}
```

| 字段 | 含义与有效值 |
|---|---|
| `snapshot` | 本席、本局、观察修订与规则版本的共同边界；不含本席未获准看到的状态。 |
| `messages` | 本次认知对象涉及的已送达聊天元信息；空数组表示覆盖范围内没有聊天。 |
| `records` | 已接受的转写原子记录；候选解释中的记录不属于此数组。 |
| `propositions` | 独立命题内容，既可被主张，也可仅在假设中出现；存在于此不表示已发生或为真。 |
| `assertions` | 谁在什么受众范围内维持哪些主张；空数组表示没有已识别主张。 |
| `retractions` | 撤回与被撤回对象的关系，包括目标尚不明确的撤回。 |
| `commitments` | 已表达的可核对承诺，不含仅在心中选定的策略计划。 |
| `evidenceGraph` | 可见来源锚点、同源组及证据关系；图不表示所有关系都是支持。 |
| `board` | 当前局面确定量与各座位角色空间，不包含隐藏真身份。 |
| `hypothesisSets` | 围绕不同疑点保留的多套局部竞争解释；空数组不表示不存在不确定性。 |
| `credibility` | 关于命题、主张或解释是否可信的评估。 |
| `values` | 威胁、合作、信息价值等与任务有关的评估，不能当作身份概率。 |
| `disclosures` | 按受众区分的本席实际披露情况；不把准备发送当成已经披露。 |
| `predicates` | 已显式列出的参数化谓词答案；缺席的查询没有隐含 `false`。 |
| `unknowns` | 解析、来源、机制、解释和时效上的明确缺口。 |
| `presentation` | 第三段对话、记忆和分析的文字视图，引用上述实体，不产生新事实。 |
| `coverage` | 各集合的覆盖声明；未知或裁剪的集合不能仅凭空数组解释为零项。 |

### 5.2 聊天来源、转写原子与歧义

聊天来源保持“谁向谁说过什么”的事件身份。主张是否可信不影响聊天确实送达这一事实。`occurredAt` 指话语或事件发生时间，`observedAt` 指本席获知时间；第二天才获知的第一夜信息不得成为第一天认知快照的已知内容。`TextSpan` 的单位及半开区间约定沿用共享定义，必须对应账本原文，不能对应去标点后的文本。

```ts
type MessageInterpretationStatus =
  'resolved' | 'partial' | 'ambiguous' | 'abstained' | 'non-propositional';
type VerbatimReason = 'parse-uncertain' | 'own-commitment' | 'wording-disputed';
interface CognitionMessage {
  sourceId: SourceId;
  speaker: Seat;
  audience: Audience;
  stamp: ObservationStamp;
  status: MessageInterpretationStatus;
  recordIds: EntityId[];
  alternatives: InterpretationAlternative[];
  unresolvedSpans: TextSpan[];
  verbatimReasons: VerbatimReason[];
}
interface ParseAssessment {
  confidence: UnitInterval | null;
  basis: 'rule' | 'retrieval' | 'model' | 'human';
  referenceIds: EntityId[];
  note: string | null;
}
interface InterpretationAlternative {
  id: EntityId;
  candidates: SpeechRecord[];
  agreement: UnitInterval | null;
  unresolvedDimensions: ParseDimension[];
}
type ParseDimension =
  'speaker' | 'quotation' | 'polarity' | 'condition' | 'kind' | 'value' | 'reference';
```

| 接口字段 | 含义、范围与空值 |
|---|---|
| `CognitionMessage.sourceId` | 唯一聊天来源；同一 ID 的说话人、受众和原文不能有两个版本。 |
| `speaker` | 实际发送者座位，不是引号中的说话人。 |
| `audience` | 实际送达范围；不等于本次待生成发言的受众。 |
| `stamp` | 本席收到该聊天的时序锚点；`observedSeq` 单调，不借用隐藏的全局顺序。 |
| `status` | 转写覆盖状态，逐值含义见下表。 |
| `recordIds` | 已接受记录的 ID；空数组表示当前没有接受任何原子解释。 |
| `alternatives` | 尚未接受的不同解读；各候选可以含多条记录。空数组表示未保留候选，不代表成功理解。 |
| `unresolvedSpans` | 尚不能确定含义的原文区间；空数组表示没有已标记的局部未解区间。 |
| `verbatimReasons` | 必须保留原话的理由，可同时命中多个；空数组表示没有强制逐字理由。 |
| `ParseAssessment.confidence` | 对抽取含义与原话相符的把握，范围 `[0,1]`；`null` 表示未给出数值。不是话语真实性。 |
| `basis` | `rule` 规则依据；`retrieval` 样本近邻；`model` 模型解释；`human` 人工核对。来源身份不自动保证正确。 |
| `referenceIds` | 规则或参考样本等审计对象 ID；不是对局证据，不得计作独立证词。空数组表示没有外部参考对象。 |
| `note` | 对抽取限制的短说明；`null` 表示无补充。 |
| `InterpretationAlternative.id` | 此次候选解读的 ID，与已接受记录的身份区分。 |
| `candidates` | 该解读下的完整候选原子集合；至少一条，不得混入另一候选解读的原子。 |
| `agreement` | 对此解读的一致程度，范围 `[0,1]`；各候选不要求加和为 1，`null` 表示无评分。 |
| `unresolvedDimensions` | 该候选仍有歧义的维度；空数组只表示候选内部无已标记歧义，不表示它已被接受。 |

| 枚举值 | 精确定义 |
|---|---|
| `resolved` | 已解释所有与认知有关的片段；可以包含多条记录。 |
| `partial` | 一部分原子已接受，其他片段仍未确定。 |
| `ambiguous` | 有两个及以上竞争解读，尚不能接受其中一个；完整候选放在 `alternatives`。 |
| `abstained` | 对有关片段拒绝作确定解释；不是认定这句话没有内容。 |
| `non-propositional` | 已识别为没有应入认知索引的主张或行为，例如纯寒暄。 |
| `parse-uncertain` | 歧义或拒绝转写需要原文兜底。 |
| `own-commitment` | 涉及本席承诺，原始措辞必须可逐字核对。 |
| `wording-disputed` | 当前争议针对具体措辞，概括不足以替代原话。 |
| `speaker` / `quotation` | 分别是不确定归属说话人、不确定引语边界。 |
| `polarity` / `condition` | 分别是不确定肯定否定、不确定成立条件。 |
| `kind` / `value` / `reference` | 分别是不确定言语行为类别、具体内容值、被引用的对象或来源。 |

```ts
type SpeechRecordKind =
  'claim' | 'refuse' | 'commit' | 'retract' | 'question' |
  'accuse' | 'defend' | 'ally' | 'split' | 'meta';
type CognitionSubject =
  'role' | 'reading' | 'alignment' | 'vote' | 'ability' |
  'wording' | 'relationship' | 'behavior';
interface SpeechRecord {
  id: EntityId;
  sourceId: SourceId;
  span: TextSpan;
  speaker: Seat;
  attributedSpeaker: Seat | null;
  audience: Audience;
  stamp: ObservationStamp;
  kind: SpeechRecordKind;
  subject: CognitionSubject;
  content: ConditionExpr;
  refersToTime: GameTime | null;
  about: EntityRef[];
  value: Datum | null;
  polarity: 'positive' | 'negative';
  condition: ConditionExpr | null;
  certainty: 'assertive' | 'tentative' | 'unspecified';
  channel: 'own' | 'reported' | 'quoted';
  reportedSources: EvidenceRef[];
  parse: ParseAssessment;
}
```

| 字段 | 含义与边界 |
|---|---|
| `id` / `sourceId` | 分别为原子记录 ID、其所属聊天来源 ID；同一消息允许多个不同 `id`。 |
| `span` | 该原子的原文范围，长度必须大于零；多命题记录允许共享必要上下文区间。 |
| `speaker` / `attributedSpeaker` | 前者是发送者；后者是转述或引用所指的说话人，未知时为 `null`；自述时应为 `speaker`。 |
| `audience` / `stamp` | 沿用该消息的实际受众和观察时序，不可由被引内容另行扩展。 |
| `kind` / `subject` | 言语行为类别与所谈内容领域，是两条独立轴。 |
| `content` | 这次言语行为承载的完整命题结构，可用单谓词、`all`、`any`、`not` 表示复合关系；无法明确时使用 `unresolved` 保留原话与出处。它与作为前置条件的 `condition` 分开 |
| `refersToTime` | 原话内容所指的游戏时点，与这条话被说出和被听到的时间不同；未提及或无法确定时为 `null`，无法确定的时间含义在 `parse.note` 中说明并保留原文 |
| `about` | 内容明确涉及的实体；空数组表示无具体对象，不表示解析失败。 |
| `value` | 内容值，使用共享 `Datum`；确实没有单一值或不能确定时为 `null`，后者须有歧义说明。 |
| `polarity` | `positive` 表示肯定该内容；`negative` 表示否定该内容，不表示善恶或支持程度。 |
| `condition` | 内容附带的条件；`null` 表示无条件，解析不清必须使用 `unresolved` 条件而不是 `null`。 |
| `certainty` | 原话的语气：`assertive` 明确断言，`tentative` 试探或不确定，`unspecified` 未表明；不是解析置信度。 |
| `channel` | `own` 本人的主张；`reported` 转述他人的话；`quoted` 引用措辞但没有确认将其作为本人主张。 |
| `reportedSources` | 已找到的被引用原文；空数组表示没有可核对的原文，不允许为转述补造独立来源。 |
| `parse` | 对这一原子解释的解析评估，不能写入身份可信度。 |

`SpeechRecordKind` 逐值含义：`claim` 声明内容；`refuse` 拒绝说明或表态；`commit` 作出承诺；`retract` 撤回旧说法；`question` 提问；`accuse` 指控；`defend` 辩护；`ally` 表示合作或支持；`split` 表示切割或不合作；`meta` 谈论措辞、流程等元信息。它们记录说了什么，不断言真实意图。

`CognitionSubject` 逐值含义：`role` 角色身份；`reading` 技能读数；`alignment` 阵营；`vote` 票型；`ability` 技能使用；`wording` 具体措辞；`relationship` 明示的合作关系；`behavior` 已说出的行为评价。条件句、反问和引用不能因为包含角色名就升级为无条件角色声明。

### 5.3 命题、主张及撤回

命题是“谈论的内容”，主张是“某人维持这个内容”的可见行为。同一命题可以被不同人主张；同一人的重复表达可以指向一个主张，但每次来源仍保留。内容相同、夜晚不同的读数不是同一命题；肯定、否定和带条件的说法也不能互相替代。

```ts
interface CognitionProposition {
  id: EntityId;
  subject: CognitionSubject;
  content: ConditionExpr;
  about: EntityRef[];
  value: Datum | null;
  polarity: 'positive' | 'negative';
  condition: ConditionExpr | null;
  refersToTime: GameTime | null;
  wording: string;
}
interface PlayerAssertion {
  id: EntityId;
  claimant: Seat;
  propositionId: EntityId;
  ownRecordIds: EntityId[];
  witnessRecordIds: EntityId[];
  audienceStates: AssertionAudienceState[];
}
interface AssertionAudienceState {
  audience: Audience;
  status: 'active' | 'withdrawn' | 'superseded';
  recordIds: EntityId[];
  retractionIds: EntityId[];
  replacementAssertionId: EntityId | null;
}
type RetractableRef =
  { kind: 'assertion'; id: EntityId } |
  { kind: 'commitment'; id: EntityId };
interface RetractionLink {
  id: EntityId;
  recordId: EntityId;
  actor: Seat;
  audience: Audience;
  target: RetractableRef | null;
  candidates: RetractableRef[];
  resolution: 'resolved' | 'ambiguous' | 'unmatched';
}
```

| 接口字段 | 含义与空值语义 |
|---|---|
| `CognitionProposition.id` | 语义命题 ID，不属于任何特定说话人。 |
| `content` | 命题正文的完整逻辑关系，是复合命题的语义依据。`subject/about/value` 是内容分类与索引，不得提供与 `content` 相反的解释；没有单一值的复合内容以 `value=null` 表示 |
| `subject` / `about` / `value` | 内容领域、对象及内容值；含义同转写原子。存在命题不代表有人说过它。 |
| `polarity` / `condition` | 内容的肯否与条件；`null` 条件仅表示确实无条件。 |
| `refersToTime` | 内容所指的夜晚、白天或时点；未提及或无法确定为 `null`，两种情况在 `wording` 中说明。 |
| `wording` | 对内容的忠实短句，不附加可信度或动机；不是新来源。 |
| `PlayerAssertion.id` | 主张实例 ID；同一命题由不同主张者维持时必须能区分。 |
| `claimant` / `propositionId` | 主张者座位及其主张的命题 ID。 |
| `ownRecordIds` | 该主张者自述的已接受记录，至少一项；仅有转述时不建立其直接主张。 |
| `witnessRecordIds` | 转述或引用这一主张的记录；可以为空，不因此降低自述事件的确定性。 |
| `audienceStates` | 各可核对受众范围里的维持状态，至少一项；不猜测听众是否相信。 |
| `AssertionAudienceState.audience` | 该状态适用的实际送达范围；向一人私下退水不等于已向公众退水。 |
| `status` | `active` 仍在维持；`withdrawn` 已明确撤回；`superseded` 已被明确的新主张替代。均不表示内容真假。 |
| `recordIds` / `retractionIds` | 分别为这一受众下的自述来源记录和明确撤回关系；前者非空，后者可空。 |
| `replacementAssertionId` | 替代主张 ID；只在明确替代时非空，单纯撤回为 `null`。 |
| `RetractableRef.kind` / `id` | `assertion` 分支的 ID 指主张；`commitment` 分支的 ID 指承诺，两者不能混用。 |
| `RetractionLink.id` / `recordId` | 撤回关系 ID、实际撤回话语的记录 ID。 |
| `actor` / `audience` | 谁向哪些受众说了撤回；不允许第三人的撤回替原主张者撤回。 |
| `target` | 唯一明确目标；尚未确定为 `null`。 |
| `candidates` | 有可能被撤回的对象；无候选为空，明确目标时可以只列该目标。 |
| `resolution` | `resolved` 已唯一配对；`ambiguous` 有多个候选；`unmatched` 仍没有可配对对象。后两种不能让全部候选自动失效。 |

主张的维持状态与证据可信度分开。被撤回的内容仍可能是真的；被多次复述的内容仍可能是假的。已知某人说过某句属于观察事实，不能由模型的局势判断删除或改写。

例如“3号或5号是某角色”的 `content` 是两个 `has-role` 的 `any`；“3号和5号都是某角色”是 `all`；“3号与5号恰有一人邪恶”是 `alignment-count(players=[3,5], alignment=evil, count=1)`。这些是不同命题，不能仅凭相同 `about` 与 `value` 归成一条。`content` 内部的否定有其自身作用域；外层 `polarity` 只否定整个正文，不能在两个位置重复编码同一个否定。

### 5.4 可核对承诺

```ts
type CommitmentAction =
  'vote-for' | 'vote-against' | 'nominate' | 'reveal' | 'withhold' |
  'answer' | 'use-ability' | 'abstain-action';
interface SpeechCommitment {
  id: EntityId;
  speaker: Seat;
  audience: Audience;
  recordIds: EntityId[];
  action: CommitmentAction;
  targets: EntityRef[];
  contentPropositionIds: EntityId[];
  trigger: ConditionExpr | null;
  due: GameTime | null;
  status: 'pending-trigger' | 'active' | 'fulfilled' | 'violated' |
    'withdrawn' | 'expired' | 'indeterminate';
  outcomeEvidence: EvidenceRef[];
  retractionId: EntityId | null;
}
```

| 字段 | 含义、范围与空值 |
|---|---|
| `id` / `speaker` / `audience` | 承诺身份、承诺者和实际听到承诺的受众；私下承诺仍是本席已说过的话。 |
| `recordIds` | 作出承诺的已接受记录，至少一项；纯内心计划不得充当来源。 |
| `action` | 可被观察的行为类别，逐值定义见下文。 |
| `targets` | 承诺针对的座位、角色或实体；没有具体对象时可空，不能以空数组抹去未解析对象。 |
| `contentPropositionIds` | 要披露、回答或保留的命题内容；投票类可空，未解析内容须另记未知。 |
| `trigger` | 生效条件；`null` 为无条件，不是条件尚未弄清。 |
| `due` | 明确期限；`null` 为没有已知期限，不能据此判定立即违约。 |
| `status` | 承诺状态，逐值含义见下表。 |
| `outcomeEvidence` | 履行、违反或期限结论的可见来源；尚无结论时为空。 |
| `retractionId` | 明确撤回该承诺的关系 ID；没有或不确定时为 `null`，不确定情形另列未知。 |

`CommitmentAction`：`vote-for` 对目标举手；`vote-against` 对目标不举手；`nominate` 提名目标；`reveal` 披露指定内容；`withhold` 不披露指定内容；`answer` 回答指定问题；`use-ability` 使用指定技能；`abstain-action` 不执行所指行动。它们表达原话中的承诺，不把“我支持你”自动解释成特定投票。

| 状态 | 含义 |
|---|---|
| `pending-trigger` | 条件尚未确定为满足，不能按已生效承诺判违约。 |
| `active` | 已生效且尚未完成，适用机会仍存在。 |
| `fulfilled` / `violated` | 分别有足够可见证据支持履行或违反；不能只凭听众评价定案。 |
| `withdrawn` | 已向相应受众明确撤回，历史承诺及撤回均保留。 |
| `expired` | 适用时段结束且无继续履行义务；不是“没做到”的默认同义词。 |
| `indeterminate` | 条件、机会、对象或结果不足以确定，不能用作硬性违约指控。 |

### 5.5 证据同源与关系图

证据图区分“存在一条话语”“它支持某内容”“它转述另一来源”。不同说话人不天然构成独立证人。未找到原文的转述保留未知来源，不能凭多次复述补足证明强度。

```ts
interface EvidenceSourceAnchor {
  sourceId: SourceId;
  category: 'chat' | 'delivery' | 'public-event' | 'action';
  audience: Audience;
  stamp: ObservationStamp;
}
interface EvidenceOriginGroup {
  id: EntityId;
  roots: SourceId[];
  members: EvidenceRef[];
  relation: 'same-origin' | 'origin-unresolved';
  explanation: string;
}
type CognitionNodeRef = {
  kind: 'source' | 'record' | 'proposition' | 'assertion' | 'commitment' | 'hypothesis';
  id: EntityId;
};
interface CognitionEvidenceLink {
  id: EntityId;
  from: CognitionNodeRef;
  to: CognitionNodeRef;
  relation: 'supports' | 'opposes' | 'reports' | 'retracts' | 'qualifies' | 'incompatible';
  underHypothesisIds: EntityId[];
  provenance: Provenance;
}
interface CognitionEvidenceGraph {
  sources: EvidenceSourceAnchor[];
  originGroups: EvidenceOriginGroup[];
  links: CognitionEvidenceLink[];
}
```

| 接口字段 | 定义 |
|---|---|
| `EvidenceSourceAnchor.sourceId` | 可见账本来源，允许来自第二段；这里只放锚点，不重复其正式内容。 |
| `category` | `chat` 玩家话语；`delivery` 正式私有信息；`public-event` 公开事件，含死亡公告；`action` 已提交动作。 |
| `audience` / `stamp` | 来源本身的受众与本席观察时序；推断不能扩大它的受众。 |
| `EvidenceOriginGroup.id` | 同源关系组 ID，不是额外的一份证据。 |
| `roots` | 可核对的根来源；未知根时为空，不能把组 ID 当根来源。 |
| `members` | 有此同源关系的来源及具体片段，至少一项。 |
| `relation` | `same-origin` 有依据确认共享来源；`origin-unresolved` 尚不能确定独立性。没有入组也不自动代表独立。 |
| `explanation` | 同源或独立性未定的原因，必须具体到相关来源。 |
| `CognitionNodeRef.kind` / `id` | `source` 指账本来源；`record` 指已接受记录；`proposition` 指内容；`assertion` 指主张；`commitment` 指承诺；`hypothesis` 指竞争解释。`source` 分支的 ID 按 `SourceId` 解释。 |
| `CognitionEvidenceLink.id` / `from` / `to` | 关系 ID、起点和终点；方向由关系类型决定，不推断逆向关系。 |
| `relation` | `supports` 支持；`opposes` 反对；`reports` 转述；`retracts` 撤回；`qualifies` 限定适用条件；`incompatible` 内容不可同时成立。 |
| `underHypothesisIds` | 关系仅在哪些解释下成立；空数组表示不依赖额外列出的解释，不等于关系必然可信。 |
| `provenance` | 关系的证据与依据性质；“存在关系”与“关系内容为真”仍须区别。 |
| `CognitionEvidenceGraph.sources` | 本对象使用的可见来源锚点闭包；每个对局来源引用必须可解析到其中一项。 |
| `originGroups` / `links` | 分别为同源分组和语义关系；空数组只表示覆盖范围内没有已确定关系。 |

同源组之间可能交叠；交叠不增加独立证据数量。矛盾关系描述内容不能同时成立，并不自动指定哪个人说谎。不同受众下的身份说法冲突也应保留，不可用一个“最新身份”覆盖全部历史。

### 5.6 局面与角色可能性

```ts
interface CognitionCountRange {
  minimum: number;
  maximum: number;
}
interface CognitionExecutionState {
  nominee: Seat | null;
  currentLeader: Seat | null;
  threshold: number | null;
  raisedCount: number | null;
  reachableVotes: CognitionCountRange | null;
  provenance: Provenance;
}
interface RoleExclusion {
  roleId: RoleId;
  provenance: Provenance;
}
interface SeatRoleSpace {
  seat: Seat;
  hardPossibleRoleIds: RoleId[];
  exclusions: RoleExclusion[];
  completeness: 'complete' | 'partial' | 'unavailable';
  assertionIds: EntityId[];
}
interface CognitionBoard {
  time: GameTime;
  aliveCount: number;
  execution: CognitionExecutionState;
  seats: SeatRoleSpace[];
  sourceEvidence: EvidenceRef[];
}
```

| 接口字段 | 含义与单位 |
|---|---|
| `CognitionCountRange.minimum` / `maximum` | 最小、最大计数，均为非负整数且前者不大于后者；不是置信区间，也不是概率。 |
| `CognitionExecutionState.nominee` | 当前被提名座位；没有当前提名为 `null`。 |
| `currentLeader` | 当前处决领先者；无人领先或规则上并列不产生领先者时为 `null`，原因见依据。 |
| `threshold` | 本次投票所需票数，非负整数，单位“票”；不适用或尚不能确定为 `null`。 |
| `raisedCount` | 本席已看到的已计举手数，非负整数；尚无可见计票值为 `null`，真实零票必须为 `0`。 |
| `reachableVotes` | 合法资格与已知状态允许的最终票数范围；不是对玩家愿意举手的预测，无法给界时为 `null`。 |
| `provenance` | 这一投票局面的可见依据；字段不适用的解释也放在此。 |
| `RoleExclusion.roleId` / `provenance` | 被确定约束排除的角色及证明依据；不能仅依据可疑度或玩家自称排除。 |
| `SeatRoleSpace.seat` | 被讨论座位，必须属于本局可见座位集合。 |
| `hardPossibleRoleIds` | 无条件可见规则尚未排除的角色，不表示同等可信，也不是该席真实身份。 |
| `exclusions` | 硬排除明细，可为空；软怀疑和条件性排除放在竞争解释中。 |
| `completeness` | `complete` 已覆盖本局角色域；`partial` 尚有未判定部分；`unavailable` 无可用角色空间。只有完整集合的空值才表示约束无解，且必须列为未知/冲突，不能当作该席不存在。 |
| `assertionIds` | 此座位有关身份的自述主张 ID；空数组表示没有已识别的直接身份声明。 |
| `CognitionBoard.time` | 当前快照的可见游戏时间。 |
| `aliveCount` | 当前存活人数，非负整数，单位“人”；不由角色假设改变。 |
| `execution` | 当前投票与处决局面；非投票阶段仍使用明确的 `null` 字段。 |
| `seats` | 本局各玩家座位的角色空间；结构不因对话文字预算而丢座位。 |
| `sourceEvidence` | 支撑局面量的第二段来源引用；不得引用不可见的真相日志。 |

“收到某个读数”是确定观察；“读数准确反映真实身份”可以是假设。醉酒、中毒和登记例外保留在适用的解释中，不以隐藏机制真值修正第二段认知身份。`hardPossibleRoleIds` 不要求枚举全局所有身份排列；跨座位依赖由命题关系和局部解释表达。

### 5.7 多套竞争解释与缺失解释

竞争解释围绕明确疑点保留，例如两份读数为什么冲突。一个解释只声明它需要的局部角色限制、信息可靠性或事件关系；未涉及座位的身份保持开放。解释集合不是完整世界列表，缺失解释必须显式可见，不能把“没有想到”记成“不可能”。

```ts
interface HypothesisAssumption {
  id: EntityId;
  propositionId: EntityId | null;
  statement: string;
  status: 'assumed' | 'supported' | 'opposed';
  evidence: EvidenceRef[];
}
interface HypothesisRoleConstraint {
  seat: Seat;
  possibleRoleIds: RoleId[];
}
interface HypothesisPrediction {
  id: EntityId;
  propositionId: EntityId;
  expectedTruth: boolean;
  byTime: GameTime | null;
  observedTruth: TruthValue;
  evidence: EvidenceRef[];
}
interface CompetingHypothesis {
  id: EntityId;
  label: string;
  status: 'live' | 'contradicted' | 'unresolved';
  assumptions: HypothesisAssumption[];
  roleConstraints: HypothesisRoleConstraint[];
  supportingEvidence: EvidenceRef[];
  opposingEvidence: EvidenceRef[];
  predictions: HypothesisPrediction[];
  fit: UnitInterval | null;
  limitation: string | null;
}
interface ExplanationGap {
  id: EntityId;
  question: string;
  unexplainedEvidence: EvidenceRef[];
  relatedHypothesisIds: EntityId[];
  effect: 'alternatives-missing' | 'premise-unresolved' | 'mechanism-uncovered';
}
interface HypothesisSet {
  id: EntityId;
  question: string;
  scope: EntityRef[];
  alternatives: CompetingHypothesis[];
  relationship: 'exclusive' | 'overlapping';
  coverage: 'closed' | 'open';
  preferredHypothesisId: EntityId | null;
  gaps: ExplanationGap[];
}
```

| 接口字段 | 精确定义与空值 |
|---|---|
| `HypothesisAssumption.id` | 某解释中的前提 ID，不能充当观察事实 ID。 |
| `propositionId` | 可规范为命题的前提所对应 ID；只能自然语言描述时为 `null`。 |
| `statement` | 必要前提的完整含义，例如“第一夜该次信息没有受到干扰”。 |
| `status` | `assumed` 尚无独立支持；`supported` 有支持但仍是前提；`opposed` 有反证尚待处理。 |
| `evidence` | 支持或反对前提的可见来源；空数组表示没有独立观察依据。 |
| `HypothesisRoleConstraint.seat` / `possibleRoleIds` | 在该解释成立条件下，此座位允许的角色集合；活跃解释中的集合非空。不列某座位表示本解释未额外限制它。 |
| `HypothesisPrediction.id` / `propositionId` | 可区分解释的预期 ID、预期涉及的命题 ID。 |
| `expectedTruth` | `true` 预期命题成立；`false` 预期命题不成立。它是预测，不是已知真值。 |
| `byTime` | 预期可核对的时间边界；`null` 表示没有明确期限。 |
| `observedTruth` | 截至快照的核对结果；`unknown` 未能判断，`conflicted` 可见依据相互冲突，不得强选真或假。 |
| `evidence` | 核对依据；尚无可见结果为空。 |
| `CompetingHypothesis.id` / `label` | 解释 ID 和短名称，名称不得伪装成已确认结论。 |
| `status` | `live` 尚可成立；`contradicted` 已与足够确定的约束冲突；`unresolved` 关键前提或机制不足，暂不能评判。 |
| `assumptions` | 解释所依赖的显式前提；纯观察即可解释时可以为空。 |
| `roleConstraints` | 该解释的局部身份限制；空数组表示不增加角色分配前提。 |
| `supportingEvidence` / `opposingEvidence` | 分别为支持和反对来源；均可为空，空反证不等于证明为真。 |
| `predictions` | 可区分此解释与其他解释的预期；无可见区分点时为空，并在限制或缺口中说明。 |
| `fit` | 与已有证据的吻合程度，`[0,1]`，不是后验概率；`null` 表示尚未评价。不同解释无需加和为 1。 |
| `limitation` | 解释尚未覆盖的限制；没有额外限制说明为 `null`。 |
| `ExplanationGap.id` / `question` | 缺口 ID 与具体未解问题，不能只写“信息不足”。 |
| `unexplainedEvidence` | 当前解释未充分容纳的证据；缺口来自未观察事件时可空。 |
| `relatedHypothesisIds` | 受缺口影响的解释；与整个问题有关但无特定解释时为空。 |
| `effect` | `alternatives-missing` 仍可能有未列解释；`premise-unresolved` 已列解释的前提未定；`mechanism-uncovered` 缺少所需机制知识。 |
| `HypothesisSet.id` / `question` / `scope` | 解释集合身份、共同要回答的问题、涉及的实体范围；`scope` 至少一项。 |
| `alternatives` | 并存的解释，通常至少两项；若暂时只有一项或零项，必须用开放覆盖及缺口说明，不能编造解释凑数。 |
| `relationship` | `exclusive` 在本问题限定下不能同时成立；`overlapping` 可以同时成立，例如干扰与说谎并存。 |
| `coverage` | `closed` 有可见依据证明已覆盖此问题全部解释；`open` 仍可能遗漏。有限条目数不构成封闭证明。 |
| `preferredHypothesisId` | 当前较倾向的活跃解释；不能区分为 `null`。偏好不会删除其他解释，也不成为硬事实。 |
| `gaps` | 本问题的解释缺口；开放集合至少有一条，封闭集合也可有尚未核实的前提缺口。 |

两个不同集合的首选解释不保证彼此兼容；已知不兼容关系必须进入证据图。角色可能性须能同时呈现“规则尚未排除”和“在某个解释下被限定”，不能把首选解释的角色集合冒充无条件角色集合。

### 5.8 可信程度、价值与可被否决的评估

解析置信度回答“是否正确理解这句话”；可信程度回答“该内容或解释有多大支持”；价值回答“它对当前立场有什么意义”。三者的单位均可使用 `[0,1]`，但意义不可互换。本章不把任何数值默认定义为概率，也不设统一的“聪明程度”或“可信玩家总分”。

```ts
interface CredibilityAssessment {
  id: EntityId;
  target: CognitionNodeRef;
  judgment: 'unassessed' | 'supported' | 'opposed' | 'mixed' | 'established' | 'refuted';
  strength: UnitInterval | null;
  underHypothesisIds: EntityId[];
  basisRevision: number;
  provenance: Provenance;
}
interface CognitionValueAssessment {
  id: EntityId;
  target: EntityRef;
  dimension: 'threat' | 'cooperation' | 'information-value' | 'exposure' | 'pressure';
  value: UnitInterval | null;
  perspectiveSeat: Seat;
  underHypothesisIds: EntityId[];
  basisRevision: number;
  provenance: Provenance;
}
```

| 接口字段 | 含义与边界 |
|---|---|
| `CredibilityAssessment.id` / `target` | 评估 ID 及对象；对象仅允许命题、主张或解释，不评价原文是否“值得存在”。 |
| `judgment` | `unassessed` 未评；`supported` 有支持；`opposed` 有反对；`mixed` 同时有支持和反证；`established` 足够确定的可见规则与事实确认；`refuted` 足够确定的依据否定。 |
| `strength` | 对该项 `judgment` 的支持强度，`[0,1]`；`null` 表示无数值。`mixed` 的高强度表示冲突明确，不表示内容偏真。 |
| `underHypothesisIds` | 该评估成立所依赖的解释集合；空数组表示不附加解释前提。条件性确认不得标成无条件确认。 |
| `basisRevision` | 评估实际依据的本席观察修订，非负整数且不大于快照修订；较旧不自动错误，但不得隐瞒相关新证据缺口。 |
| `provenance` | 支持评估的来源及解释；同源复述只能提供同源支持。 |
| `CognitionValueAssessment.id` / `target` | 价值评估 ID 与座位、信息或其他具体实体对象。 |
| `dimension` | `threat` 对本方目标的威胁；`cooperation` 合作价值；`information-value` 澄清局势的价值；`exposure` 暴露代价；`pressure` 当前受到的行动压力。 |
| `value` | 此维度的强度，`[0,1]`，越大该维度越强；`null` 表示没有估值，不能解释为零。 |
| `perspectiveSeat` | 评价所服务的席位，必须为当前认知快照的席位；不借用其他席位私有目标。 |
| `underHypothesisIds` / `basisRevision` / `provenance` | 分别为解释前提、观察依据版本、来源与理由，语义同可信评估。 |

第四段的选择者允许挑战解释、偏好、软谓词与评估数值，并提出有来源的其他解释。挑战不能修改来源原文、实际受众、已发生动作或确定计数；不能把“我不相信他说的”写成“他没说过”。具体模型输出字段归第八章，本章只定义可被挑战的对象及不可被改写的事实边界。表达者不能直接获得完整评估与假设集合后自行选立场。

### 5.9 按受众区分的披露状态

```ts
interface DisclosureEvent {
  id: EntityId;
  sourceId: SourceId;
  audience: Audience;
  stamp: ObservationStamp;
  kind: 'role' | 'reading' | 'alignment' | 'commitment' | 'retraction' | 'inference';
  relatedEntityIds: EntityId[];
  informationSourceIds: SourceId[];
  extent: 'full' | 'partial' | 'unresolved';
}
interface AudienceDisclosure {
  audience: Audience;
  events: DisclosureEvent[];
  unsharedInformationIds: SourceId[];
  unresolvedInformationIds: SourceId[];
}
```

| 字段 | 定义与空值 |
|---|---|
| `DisclosureEvent.id` / `sourceId` | 披露事件身份、实际送达的本席发言来源；草稿、沉默和未送达尾句均不是来源。 |
| `audience` / `stamp` | 这一气泡的实际受众与送达时序；不是本组发言的预期总受众。 |
| `kind` | `role` 身份；`reading` 读数；`alignment` 阵营；`commitment` 承诺；`retraction` 撤回；`inference` 明说的推断。披露不保证内容真实。 |
| `relatedEntityIds` | 对应的主张、命题、承诺或撤回 ID；无法确定关联时为空并使用 `unresolved` 程度。 |
| `informationSourceIds` | 这一表达确实涉及的本席正式信息来源；编造的读数或无正式信息关联的内容为空。 |
| `extent` | `full` 已表达所关联内容的全部相关要点；`partial` 只表达一部分；`unresolved` 不能确定表达覆盖程度。 |
| `AudienceDisclosure.audience` | 本条受众视图，例如公众或指定私聊席位集合。 |
| `events` | 已送达该受众的本席披露事件；公开表达也可被私人受众视图引用同一事件，不新增送达事实。 |
| `unsharedInformationIds` | 可以确定尚未向这一受众完整表达的信息来源；部分披露的信息仍可在此。 |
| `unresolvedInformationIds` | 是否完整表达尚不能确定的信息；与前一集合不重叠。 |

没有列出的受众视图意味着本对象未声明该受众的披露结论，不意味着“什么都没告诉他”。“送达了内容”“听众理解了内容”“听众相信了内容”是不同断言，本节只确立第一项及其内容范围。转述他人的身份也不能登记为本席已公开自己的身份。

### 5.10 参数化谓词与领域查询结果

谓词是策略模块、闸门与约束渲染器共同使用的领域语义，不是第三段文字里的关键词。查询由共享 `PredicateRef` 给出名称与具名参数；以下表格是本章名称及参数的含义。无参数查询的 `arguments` 为空；有参数时每个名称至多出现一次，不接受无定义参数。

```ts
interface CognitionPredicateResult {
  id: EntityId;
  query: PredicateRef;
  value: TruthValue;
  category: 'deterministic' | 'interpretive';
  underHypothesisIds: EntityId[];
  strength: UnitInterval | null;
  provenance: Provenance;
}
```

| 字段 | 含义 |
|---|---|
| `id` / `query` | 本快照内的答案 ID、具名参数查询；同名不同参数不是同一个答案。 |
| `value` | `true` 满足；`false` 不满足；`unknown` 不能确定；`conflicted` 存在不能同时采纳的依据。未知与冲突都不等于假。 |
| `category` | `deterministic` 从可见事实和明确语义成立；`interpretive` 依赖可信度、价值或解释选择。确定抽取的“他声明了”也不等于身份为真。 |
| `underHypothesisIds` | 条件性答案的解释前提；空数组表示不附加解释前提。 |
| `strength` | 软判断的支持强度，`[0,1]`；确定判断及未估值判断为 `null`，不能混成一个概率。 |
| `provenance` | 具体依据；作为硬性前提的答案必须能回到确定来源，软判断不能靠标签升级。 |

| 名称 | 参数与其单位 | 判定内容及性质 |
|---|---|---|
| `day-1` | 无 | 当前是否第一天；确定性。 |
| `final-3` / `final-2` | 无 | 分别为存活人数是否为 3 / 2；确定性，不自动断言游戏必然结束。 |
| `one-mistake-left` | 无 | 当前立场下是否仅剩一次安全犯错余量；依赖角色风险时必须是条件性或未知。 |
| `i-am-nominee` / `under-nomination` | 无 | 分别为本席是否被提名、场上是否存在当前提名；确定性。 |
| `vote-threshold-reachable` | 无 | 当前合法可达票数是否能够达到门槛；不预测玩家意愿。 |
| `dead-vote-available` | 无 | 本席亡者票是否当前可用；确定性。 |
| `i-claimed-publicly` | 无 | 是否存在仍有效的本席公开身份自述；不包括纯转述与条件句。 |
| `i-claimed-privately` | `peer`：`seat` | 是否向指定席位私下维持身份声明；公聊不充当私聊。 |
| `i-have-unshared-info` | `audience`：`audience` | 是否有确定未向此受众完整披露的正式信息；披露未解时不得据此断言已全说。 |
| `i-am-expendable` | 无 | 本席存活的边际价值是否低；解释性，不能授权违反规则。 |
| `someone-counter-claims-my-role` | `assertion`：`entity`，指本席主张 | 是否有其他席位维持同角色的相冲突自述；身份排他性以相应机制为前提。 |
| `my-claim-disputed` / `my-claim-believed` | `assertion`：`entity`；`audience`：`audience` | 指定主张在该受众范围被明确质疑/有被接受的依据；“believed”是评估，不读心。 |
| `target-believed-good` / `target-believed-evil` | `target`：`seat` | 分别是对目标善良/邪恶的当前判断；均为可挑战的解释性答案。 |
| `target-is-threat` / `target-is-ally` | `target`：`seat` | 目标对本席立场的威胁/合作关系；不与阵营判断画等号。 |
| `my-info-corroborated` / `my-info-disputed` | `information`：`entity`，值为正式来源 ID | 指定信息分别有独立支持/受到可见反驳；同源复述不构成独立互证。 |
| `proposition-holds` | `proposition`：`entity` | 指定命题在所列解释前提下是否成立；必须保留依据性质，不默认硬事实。 |

第四段只依赖这些语义及同快照实体引用，不需要了解棋盘内部字段排列。计划复查可以引用谓词身份，但计划何时选定、有效期及战术本身仍属于第四段。第五段只能取得与表达有关的确定约束及允许的引用内容，不能把可疑评分作为事实转述。

### 5.11 未知、记忆视图与呈现覆盖

```ts
interface CognitionUnknown {
  id: EntityId;
  kind: 'unparsed' | 'unresolved-source' | 'missing-interpretation' |
    'mechanical-gap' | 'conflicting-evidence' | 'stale-assessment' | 'missing-observation';
  question: string;
  relatedEntityIds: EntityId[];
  evidence: EvidenceRef[];
  impact: 'blocks-certainty' | 'blocks-comparison' | 'wording-only';
}
type DialogueDisplay =
  { kind: 'conclusion'; sourceIds: SourceId[]; recordIds: EntityId[]; text: string } |
  { kind: 'verbatim'; sourceId: SourceId; body: string; reasons: VerbatimReason[] };
interface CognitionMemoryItem {
  id: EntityId;
  kind: 'experienced' | 'heard' | 'resolved';
  text: string;
  relatedEntityIds: EntityId[];
  evidence: EvidenceRef[];
}
interface CognitionPresentation {
  dialogue: DialogueDisplay[];
  memory: CognitionMemoryItem[];
  analysisText: string | null;
  omittedMessageCount: number;
  omissionReasons: ('merged' | 'budget' | 'irrelevant')[];
}
type CognitionCollection =
  'messages' | 'records' | 'propositions' | 'assertions' | 'retractions' |
  'commitments' | 'evidenceGraph' | 'board' | 'hypothesisSets' | 'credibility' |
  'values' | 'disclosures' | 'predicates' | 'unknowns' | 'presentation';
interface CognitionCoverage {
  collection: CognitionCollection;
  status: 'complete' | 'partial' | 'unavailable';
  knownTotal: number | null;
  includedCount: number;
  omittedCount: number | null;
  explanation: string | null;
}
```

| 接口字段 | 定义与边界 |
|---|---|
| `CognitionUnknown.id` / `question` | 缺口 ID 和需要澄清的具体问题；不能用无来源的猜测冒充缺口事实。 |
| `kind` | `unparsed` 话语未解；`unresolved-source` 原始出处未定；`missing-interpretation` 缺少解释；`mechanical-gap` 机制资料不足；`conflicting-evidence` 依据冲突；`stale-assessment` 评估未覆盖相关新材料；`missing-observation` 缺少可见观察。 |
| `relatedEntityIds` / `evidence` | 相关领域对象和已知证据；无已知对象或观察时可空，未知事项本身不是证据。 |
| `impact` | `blocks-certainty` 阻止确定结论；`blocks-comparison` 阻止可靠比较；`wording-only` 只影响措辞解释。 |
| `DialogueDisplay.kind` | `conclusion` 表示忠实结论；`verbatim` 表示逐字原话，两个分支互斥。 |
| `conclusion.sourceIds` / `recordIds` | 结论覆盖的消息及接受记录，均非空；未接受候选不允许作为已定结论。 |
| `conclusion.text` | 对这些记录的忠实短句；保留主体、受众、条件、否定与未核实性质。 |
| `verbatim.sourceId` / `body` | 单条消息的来源与完整原文，原文不可通过“顺句子”改变。 |
| `verbatim.reasons` | 逐字呈现理由，至少一项；与消息中强制逐字理由一致。 |
| `CognitionMemoryItem.id` / `text` | 记忆条目身份和来源支持的概括；不能引入新事实或没有出处的往事。 |
| `kind` | `experienced` 本席亲历的认知意义；`heard` 听到的主张或转述；`resolved` 已澄清、撤回或被推翻的认知关系。 |
| `relatedEntityIds` / `evidence` | 记忆指向的领域对象与事实依据；依据至少一项，不能只有模型自己的旧摘要。 |
| `CognitionPresentation.dialogue` / `memory` | 对话和记忆的呈现条目；同一消息不在两处重复展开正文。可引用同一 ID，但不是复制原话。 |
| `analysisText` | 对结构化棋盘的可读说明，必须标明推断；没有额外说明为 `null`。它不是另一份独立局势真相。 |
| `omittedMessageCount` | 可见但没有展开正文的消息数，非负整数，单位“条”；被归并成结论仍计为已表达，不计入遗漏。 |
| `omissionReasons` | `merged` 省去已由其他条目覆盖的重复展开；`budget` 普通文字因预算未展开；`irrelevant` 无当前相关内容。零遗漏且无重复省略时为空。 |
| `CognitionCoverage.collection` | 所述集合的顶层字段名；枚举每个值均对应 `CognitionSegment` 的同名字段，不含 `snapshot` 与覆盖声明自身。 |
| `status` | `complete` 指明确范围内全部包含；`partial` 有已知缺项；`unavailable` 没有可用内容。范围必须由快照或说明界定。 |
| `knownTotal` / `includedCount` / `omittedCount` | 分别为范围内总项数、已含项数、缺项数；均为非负整数，前后两项可因未知为 `null`。已含项数必须确定；完整覆盖时总数等于已含数且缺项为 `0`。 |
| `explanation` | 部分覆盖、不可用或特殊统计范围的原因；完整且无额外说明时为 `null`。 |

覆盖计数以对应集合的顶层项为单位；`board` 以座位项计，`evidenceGraph` 以图关系项计，`presentation` 以对话与记忆条目合计。内部缺口仍需用各自状态或未知条目表达，不能用一个总数掩盖。完整集合的空数组表示已知零项；不完整集合的空数组只表示本对象没有提供条目。

原话与结论共用第三段呈现空间；强制逐字消息、承诺核对所需原文及棋盘结构不能以预算为由消失。可缩短的是普通说明文字，不是座位、竞争解释、矛盾或未知的存在。第三段省略普通消息时显式保留数量，不暗示本席掌握了全部信息。数据字段中的来源引用不等于重复展示聊天正文。

### 5.12 本章整体语义约束

- 一次快照内，确定观察、转写解释、玩家主张、竞争解释与价值评估始终分层；任何数值不能跨层冒充真值。
- 所有来源闭包均限定在本席可见范围；私聊来源不因为参与了公开决策就变成公开来源。
- 同源证据不重复增强独立支持；撤回不抹除历史，冲突不凭覆盖最新值而消失。
- 多套解释保持独立前提与反证；首选只表示倾向，开放解释集合始终承认尚未列出的可能性。
- 结构化领域状态是各段的共同查询对象；第三段文字、第四段方案与第五段约束都是同快照的平行视图。
- 选择者可挑战软推断并提出新解释；事实原文、送达受众、实际动作和确定机制边界不可被 `override` 改写。


## 6 第四段：目标、意图、策略与计划

本章定义第四段的数据含义，不规定搜索算法、权重公式、调用流程或实现位置。五段职责保持不变：长期目标是查表结果，短期意图来自闭集，策略包含程序提供的候选与模型选择，表达内容由选定计划约束。
第四段与其他段平行使用同一 `SnapshotRef`。它引用共同快照中的结构化解释、声明和承诺，不读取或复制第三段的渲染文字。第三段保留的竞争解释在本章以解释 ID 引用，不被合并成唯一真相。
本章把阵营胜利目标与角色职责分开，把机制／权限边界与策略判断分开；这些是五段框架内的数据细化。原语、组合模式与角色参数是结构化资产，不是攻略段落。
除特别说明，ID 是非空稳定标识，文字是非空说明，集合不重复；顺序有语义的集合保留其顺序。`null` 表示明确尚无确定值，不等于零、否、空文本或省略字段。
本章的覆盖对象均限于本次任务和本席视角。空数组表示该范围内已知零项；缺失、未评估和裁剪由覆盖字段表达。评分和强度均不是事实真值，也不是默认校准过的概率。

### 6.1 顶层、资产引用与覆盖范围

```ts
interface StrategySegment {
  snapshot: SnapshotRef;
  assets: StrategyAssetRefs;
  objective: StrategicObjective;
  intents: IntentDecision;
  candidateSet: StrategyCandidateSet;
  selection: StrategySelection;
  plan: StrategyPlan | null;
  feedback: PlanFeedback[];
  feedbackCoverage: StrategyCoverage;
}
interface StrategyAssetRefs {
  version: string;
  objectiveEntryId: EntityId;
  primitiveIds: TacticPrimitiveId[];
  roleProfileIds: EntityId[];
  patternIds: EntityId[];
}
interface StrategyCoverage {
  state: 'complete' | 'partial' | 'unavailable';
  omittedCount: number | null;
  explanation: string | null;
}
```

| 接口／字段 | 含义、范围与空值 |
|---|---|
| `StrategySegment.snapshot` | 本段解释和决策所依据的本席快照；与同次装配其他段一致。 |
| `assets` | 本次策略涉及的资产版本与条目引用，不包含整个策略库正文。 |
| `objective` | 当前认知身份、阵营和阶段对应的长期目标；不允许由选择者临时改写。 |
| `intents` | 闭集意图的绑定、评分和当前选择状态。 |
| `candidateSet` | 本次可供比较的候选及其竞争解释覆盖；不等同于全部理论可行动作。 |
| `selection` | 本次选择结果或尚未选择的明确状态；拒绝候选不自动等于沉默。 |
| `plan` | 当前计划；`null` 表示没有已接受的计划，包括选择尚未完成或全部候选被拒。 |
| `feedback` | 本次相关的既有计划反馈；空数组表示没有相关反馈，不表示所有历史计划都成功。 |
| `feedbackCoverage` | `feedback` 对本次相关历史的覆盖程度。 |
| `StrategyAssetRefs.version` | 所引用目标表、原语、角色参数和组合模式的共同发布版本。 |
| `objectiveEntryId` | 本次目标查表命中的资产条目 ID；不是局内证据 ID。 |
| `primitiveIds` | 本次候选、候选外提案和计划使用的原语 ID；空表示当前没有绑定战术。 |
| `roleProfileIds` | 本次相关角色参数条目；空表示没有额外角色修正，不表示未知角色。 |
| `patternIds` | 本次引用的短组合模式；空表示仅使用单原语或未命名组合。 |
| `StrategyCoverage.state` | `complete`：指定范围全部呈现；`partial`：有未呈现项；`unavailable`：该集合尚无可用内容。 |
| `omittedCount` | 未呈现项数量，非负整数；`complete` 时为 `0`，无法确定数量时为 `null`。 |
| `explanation` | 非完整覆盖的原因；`complete` 时可为 `null`，其余状态必须说明缺口。 |

`StrategySegment` 是完整的第四段契约。选择者视图侧重目标、意图、候选与判断；表达者视图只需要有效计划的语义执行简报及适用边界。内部资产定义本身不因本章列出而全量进入任一模型提示词。

### 6.2 长期胜利目标与角色职责

本章完整 `StrategySegment` 适用于本席已经正式获知认知身份与认知阵营的玩家决策快照。共享身份字段仍为 `null` 的准备／未告知状态不满足此适用条件，不能构造默认善良、默认角色或假目标来填满本接口。该情况的模型任务是否需要第四段，由任务视图契约明确表示，不通过伪造目标解决。

```ts
interface StrategicObjective {
  id: EntityId;
  lookup: ObjectiveLookup;
  victory: VictoryObjective;
  duties: RoleDuty[];
}
interface ObjectiveLookup {
  perceivedRoleId: RoleId;
  perceivedAlignment: Alignment;
  at: GameTime;
  entryId: EntityId;
}
interface VictoryObjective {
  beneficiary: Alignment;
  condition: ConditionExpr;
  ruleEntryIds: EntityId[];
  description: string;
}
interface RoleDuty {
  id: EntityId;
  kind: 'preserve-victory' | 'identify-threat' | 'deliver-information' | 'protect-ally' | 'preserve-cover' | 'use-resource';
  target: EntityRef | null;
  desired: ConditionExpr;
  priority: 'primary' | 'secondary';
  applicableWhen: ConditionExpr;
  description: string;
}
```

| 接口／字段 | 含义、范围与空值 |
|---|---|
| `StrategicObjective.id` | 本次长期目标实例 ID；认知身份或阵营变化后的新实例与旧实例有不同 ID。 |
| `lookup` | 此目标的查表输入及命中条目，不包含后台真实身份。 |
| `victory` | 本席当前认知阵营应争取的胜利条件；优先于下列任何角色职责。 |
| `duties` | 对胜利有贡献的角色职责，按优先级说明；可为空，表示仅有通用胜利目标。 |
| `ObjectiveLookup.perceivedRoleId` | 本席获准知道并认作自身身份的规范角色 ID。 |
| `perceivedAlignment` | 本席认知中的 `good`／`evil` 阵营，不能用真实隐藏阵营纠正。 |
| `at` | 查表结果适用的公开游戏时点；角色职责可因阶段而不同。 |
| `entryId` | 命中的目标表条目，与顶层 `objectiveEntryId` 一致。 |
| `VictoryObjective.beneficiary` | 获益阵营；`good` 为善良方，`evil` 为邪恶方。 |
| `condition` | 胜利的规则条件表达式；表达条件本身，不宣称当前已经满足。 |
| `ruleEntryIds` | 第一段规则资产中的胜利条件条目，至少一项；不能充当局内见证。 |
| `description` | 胜利条件的短说明，不增加条件表达式之外的目标。 |
| `RoleDuty.id` | 当前目标内的职责标识。 |
| `kind` | 职责类别，逐值含义见下表；不限制只能使用某一类战术。 |
| `target` | 职责当前指向的对象；`null` 表示尚无具体对象，不表示目标不存在。 |
| `desired` | 希望获得的状态；职责可以未达成，也可以因胜利利益暂时让位。 |
| `priority` | `primary`：主要角色贡献；`secondary`：次要贡献；两者均低于胜利条件。 |
| `applicableWhen` | 此职责当前适用的条件；未确定条件保留为未确定，不能当成事实。 |
| `description` | 职责及其对胜利的作用，不是固定台词或永久动作命令。 |

| 职责值 | 含义 |
|---|---|
| `preserve-victory` | 避免本角色相关的特殊败局，或维持己方获胜所需状态。 |
| `identify-threat` | 识别阻碍本方胜利的角色、玩家或局势。 |
| `deliver-information` | 将有价值的信息传到能利用它的受众处。 |
| `protect-ally` | 保护对本方胜利重要的同伴或资源持有者。 |
| `preserve-cover` | 维持有利伪装；必要时可以为更高胜利收益放弃伪装。 |
| `use-resource` | 在适当时点利用角色能力、亡者票或其他有限资源。 |

“隐藏”“存活”“传递信息”是服务胜利的职责，不能单独变成压倒阵营利益的终局目标。职责不会证明某他席真实为盟友，其对象绑定仍须来自本席视角。

### 6.3 意图闭集、评分结果与保护条件

```ts
type IntentKind = 'survive-the-day' | 'redirect-vote' | 'force-execution' | 'gather-info' | 'protect-ally' | 'build-trust' | 'stay-quiet' | 'bait';
interface IntentAssessment {
  id: EntityId;
  kind: IntentKind;
  target: EntityRef | null;
  audience: Audience;
  desired: ConditionExpr;
  score: SignedScore;
  reason: Provenance;
  protections: StrategicProtection[];
}
interface StrategicProtection {
  id: EntityId;
  condition: ConditionExpr;
  treatment: 'preserve' | 'accept-with-reason';
  reason: string;
}
interface IntentDecision {
  assessments: IntentAssessment[];
  selectedId: EntityId | null;
  tiedIds: EntityId[];
  status: 'decided' | 'tie-pending' | 'no-applicable-intent';
  reason: string;
}
```

| 意图值 | 希望当前一段时间产生的变化 |
|---|---|
| `survive-the-day` | 本席今天不被处决；不代表永远优先个人存活。 |
| `redirect-vote` | 将处决支持转移到绑定对象；实际投票仍受当前合法菜单约束。 |
| `force-execution` | 促成对绑定对象的处决，不等同于宣称该对象已被证明为恶魔。 |
| `gather-info` | 获取能区分竞争解释的读数、声明或回答。 |
| `protect-ally` | 阻止对重要同伴或可信对象的当前威胁；“同伴”可属于信念。 |
| `build-trust` | 提高指定受众对本席或某项声明的接受程度。 |
| `stay-quiet` | 暂不新增发言或暴露，等待指定条件；沉默是带期限的决定。 |
| `bait` | 主动施压、示弱或制造反应，以获取区分力或改变行动。 |

| 接口／字段 | 含义、范围与空值 |
|---|---|
| `IntentAssessment.id` | 已绑定意图实例 ID；同一意图类别绑定不同对象时可以形成不同实例。 |
| `kind` | 上述八类之一；自由文字不能增加第九类意图。 |
| `target` | 具体对象；不需要单一对象或尚未绑定时为 `null`，需由 `desired` 说明范围。 |
| `audience` | 意图涉及的受众；纯私有判断使用 `self`，不能被解释为已经对外表达。 |
| `desired` | 希望实现的具体变化，含必要对象、数量和时点。 |
| `score` | `[-1,1]` 的相对适合程度；越大越适合当前目标，不是成功概率。 |
| `reason` | 评分所据可见材料、机制或解释；不能使用未获知真相。 |
| `protections` | 达成主意图时希望保留的条件；空表示无额外保护条件。 |
| `StrategicProtection.id` | 保护条件标识，供候选成本和计划引用。 |
| `condition` | 希望维持的状态，例如不暴露某条信息；不是已满足的断言。 |
| `treatment` | `preserve`：当前计划承诺维持；`accept-with-reason`：可在明确理由下承担违反代价。 |
| `reason` | 为什么保护该条件，以及允许承担代价的意义。 |
| `IntentDecision.assessments` | 当前所有已绑定的适用意图及评分；闭集没有被改变。 |
| `selectedId` | 唯一主意图 ID；未决定或无适用意图时为 `null`。 |
| `tiedIds` | 允许选择者作并列取舍的意图 ID；非并列时为空，并列时至少两项。 |
| `status` | `decided`：主意图确定；`tie-pending`：仅在 `tiedIds` 内待选；`no-applicable-intent`：暂无适用主意图。 |
| `reason` | 当前意图状态的说明；无适用意图不等同于规则禁止行动。 |

保护条件是计划承诺，不是新增游戏规则。主动改变它需要新的明确策略决定；选择者不得把普通软代价改名为机制违法，也不得越过意图闭集自行重写长期目标。

### 6.4 结构化策略资产：原语、参数与角色差异

本节类型属于策略资产契约，默认仅供程序内部持有；提示词只包含本次绑定战术所需的名称、参数和值及理由。完整原语库、全部角色参数、所有组合模式不全量进入提示词。

```ts
type TacticPrimitiveId = string;
type TacticGroup = 'info' | 'identity' | 'relation' | 'action' | 'time' | 'resource';
type TacticArgument = { kind: 'literal'; value: Datum } | { kind: 'parameter'; name: string };
interface TemplateNamedArgument { name: string; value: TacticArgument; }
type TacticConditionTemplate =
  | { kind: 'predicate'; name: string; arguments: TemplateNamedArgument[] }
  | { kind: 'all' | 'any'; terms: TacticConditionTemplate[] }
  | { kind: 'not'; term: TacticConditionTemplate };
interface PrimitiveParameterDefinition {
  name: string;
  description: string;
  valueKind: Datum['kind'];
  required: boolean;
  allowedValues: Datum[] | null;
  minimum: number | null;
  maximum: number | null;
}
interface TacticEffectTemplate {
  desired: TacticConditionTemplate;
  certainty: 'own-action' | 'contingent-response';
  explanation: string;
}
interface TacticPrimitiveDefinition {
  id: TacticPrimitiveId;
  name: string;
  group: TacticGroup;
  parameters: PrimitiveParameterDefinition[];
  hardRequirements: TacticConditionTemplate[];
  favorableConditions: TacticConditionTemplate[];
  effects: TacticEffectTemplate[];
  exclusiveWith: TacticPrimitiveId[];
  explanation: string;
}
interface RoleTacticProfile {
  id: EntityId;
  roleId: RoleId;
  alignment: Alignment | null;
  primitiveId: TacticPrimitiveId;
  appliesWhen: TacticConditionTemplate;
  benefit: SignedScore;
  exposureCost: UnitInterval;
  reversible: 'yes' | 'partly' | 'no' | 'uncertain';
  consequences: TacticEffectTemplate[];
  explanation: string;
}
```

| 类型／字段 | 含义、范围与空值 |
|---|---|
| `TacticPrimitiveId` | 某版本原语目录中已定义的非空 ID；可扩展，但候选不能引用未定义的 ID。 |
| `TacticGroup` | `info` 信息披露；`identity` 身份维持；`relation` 人际关系；`action` 游戏动作；`time` 时机；`resource` 资源交换。分类本身不表示互斥。 |
| `TacticArgument.kind = literal`／`value` | 参数取明确的共享 `Datum` 值；不是待替换占位。 |
| `TacticArgument.kind = parameter`／`name` | 引用当前原语或组合模式已声明的参数名；不能引用隐藏全局状态。 |
| `TemplateNamedArgument.name`／`value` | 目标谓词或原语的形参名，以及该参数的常量或参数引用。 |
| `TacticConditionTemplate.kind = predicate`／`name`／`arguments` | 一个已登记谓词及有名参数；参数集合为空仅用于无参谓词。 |
| `kind = all`／`terms` | 所有子条件同时成立；此处要求至少一项，避免用空数组表达无条件。 |
| `kind = any`／`terms` | 至少一个子条件成立；要求至少一项。 |
| `kind = not`／`term` | 对单个子条件取逻辑否定；未知不因此变成真。 |
| `PrimitiveParameterDefinition.name` | 原语内唯一的形参名，如 `target`、`claimedRole`、`reading`。 |
| `description` | 参数的游戏含义，不是通用“附加信息”容器。 |
| `valueKind` | `Datum` 的既定分支类型；各值沿用共享章节解释，不接受类型外的数据。 |
| `required` | `true` 表示每个绑定实例必须有该参数；`false` 表示可以不绑定，未绑定即不承担该项语义。 |
| `allowedValues` | 明确可取值集合；`null` 表示在类型和边界内不额外列举；空数组表示当前资产定义没有可取值。 |
| `minimum`／`maximum` | 数值型参数的上下界，或复数座位／角色参数的数量界；`null` 表示无该边界或不适用。数量界为非负整数，数值界必须有限且下界不大于上界。 |
| `TacticEffectTemplate.desired` | 希望产生或可能产生的状态模板；尚未发生。 |
| `certainty` | `own-action`：本席能决定的行动内容；`contingent-response`：依赖他人、机制结果或后续条件的反应。两者都不是已完成事实。 |
| `explanation` | 效果的条件与限制；不得把“对方可能跟票”写成确定行为。 |
| `TacticPrimitiveDefinition.id`／`name` | 原语规范 ID 与短名称；名称只解释行为，不包含场景台词。 |
| `group` | 行为类别；同组原语也可能顺序兼容。 |
| `parameters` | 所需形参定义；空表示无额外参数。 |
| `hardRequirements` | 仅机制与权限前提；空表示无额外硬前提。 |
| `favorableConditions` | 有利但可被选择者权衡的条件；空表示无额外有利条件，不表示收益为零。 |
| `effects` | 行为预期产生的状态，至少一项；不是写入公共记忆的事实集合。 |
| `exclusiveWith` | 同一动作时点不可同时采用的原语 ID；空表示没有额外互斥，不意味着任意参数绑定都兼容。 |
| `explanation` | 原语用途、边界和失败方式的短定义，不是攻略全文。 |
| `RoleTacticProfile.id`／`roleId`／`primitiveId` | 角色参数条目 ID、适用角色和被修正的原语。 |
| `alignment` | 限定认知阵营；`null` 表示不按阵营区分，不能推断真实阵营。 |
| `appliesWhen` | 此组角色参数适用的条件，允许随时钟、资源和压力不同而不同。 |
| `benefit` | `[-1,1]` 的角色收益倾向，正值有益、负值有害；不是概率。 |
| `exposureCost` | `[0,1]` 的暴露代价强度；零表示该资产认为没有额外暴露代价。 |
| `reversible` | `yes` 可撤销；`partly` 仅部分影响可逆；`no` 已披露等影响不可收回；`uncertain` 可逆性未确定。 |
| `consequences` | 该角色特有的可能后果；空表示没有额外后果条目。 |
| `explanation` | 为什么收益、代价或后果因该角色而异。 |

模板中的每个谓词 `name` 必须对应共享谓词定义；形参名、`Datum` 分支和数量限制与该定义一致。`parameter` 引用的名称必须在当前模式或原语的 `parameters` 中存在，其类型和范围必须适合被引用谓词的对应形参。模板实例化后的语义对应一个共享 `PredicateRef`，不会产生另一套谓词词汇表。

原语 ID 是可扩展目录，而非每次提示词可临时增加的枚举。其初始目录保留权威文档的行为范围：

| 原语 ID | 行为含义 |
|---|---|
| `hard-claim` | 明确认领绑定角色或报告绑定读数。 |
| `soft-claim` | 暗示身份或只给结论，披露范围由参数限定。 |
| `partial-claim` | 公开指定部分读数，保留其他部分。 |
| `false-reading` | 有意给出符合所声称机制形状的虚构读数。 |
| `delay` | 暂缓披露，不自动承诺未来一定披露。 |
| `withdraw` | 撤回指定旧声明或承诺，保留曾经说过的历史。 |
| `counter-claim` | 围绕绑定角色或结果与另一声明正面对立。 |
| `maintain-claim` | 继续维持指定已作出的声明。 |
| `refuse-stance` | 明确拒绝当前表态，不自动改变已有立场。 |
| `pressure` | 对绑定对象和争议施压。 |
| `press-wording` | 就绑定原话中的具体含义追问。 |
| `ally` | 在指定议题上公开支持对象，不证明其真实阵营。 |
| `split` | 与对象或其主张划清指定范围的关系。 |
| `redirect-suspicion` | 将讨论或怀疑引向绑定第三方。 |
| `reframe-victim` | 将自身处境表达为受针对或误解，并指明争议。 |
| `create-collision` | 主动制造可比较的声明冲突；对方响应仍不确定。 |
| `nominate` | 在有资格时提名绑定对象。 |
| `hold-vote` | 对当前实际表决不举手。 |
| `vote-elsewhere` | 争取另一处决目标的票向；不赋予当前表决中投给非提名者的权限。 |
| `use-dead-vote` | 在当前合法表决使用可用亡者票。 |
| `use-ability` | 按所获合法选项使用绑定能力。 |
| `skip-ability` | 在允许跳过时放弃本次能力机会。 |
| `speak-early` | 在已获准的机会范围内较早表达。 |
| `wait-turn` | 等待适用条件或其他发言，不获得额外发言权限。 |
| `silence` | 在本次机会保持沉默，计划仍有观察与结束条件。 |
| `stall-to-deadline` | 利用允许的剩余时间延缓表态，不能阻止必需动作完成。 |
| `trade-info-for-trust` | 用指定信息争取受众信任；信任不是保证结果。 |
| `keep-info-as-leverage` | 暂留指定信息作为后续谈判或核验筹码。 |
| `trade-identity-for-protection` | 披露指定身份信息并请求保护；保护取决于他人。 |

### 6.5 短组合模式与具体战术绑定

```ts
interface TacticPatternDefinition {
  id: EntityId;
  name: string;
  intentKinds: IntentKind[];
  parameters: PrimitiveParameterDefinition[];
  steps: TacticPatternStep[];
  explanation: string;
}
interface TacticPatternStep {
  key: string;
  primitiveId: TacticPrimitiveId;
  bindings: TemplateNamedArgument[];
  afterKeys: string[];
  when: TacticConditionTemplate | null;
}
interface BoundTactic {
  id: EntityId;
  primitiveId: TacticPrimitiveId;
  audience: Audience;
  arguments: NamedValue[];
  afterTacticIds: EntityId[];
  when: ConditionExpr | null;
}
```

| 接口／字段 | 含义、范围与空值 |
|---|---|
| `TacticPatternDefinition.id`／`name` | 可复用短组合模式的资产 ID 和名称，不是当前局的计划 ID。 |
| `intentKinds` | 此模式适合服务的意图类别，至少一项；适合不等于必须选择。 |
| `parameters` | 模式共享的形参，例如先追问再对跳时的共同对象；空表示无共享形参。 |
| `steps` | 一至两个有语义顺序的原语步骤；超过该范围的长期设想不属于本短组合。 |
| `explanation` | 步骤之间的因果联系，以及此组合希望解决的问题。 |
| `TacticPatternStep.key` | 模式内唯一非空步骤名。 |
| `primitiveId` | 本步骤使用的已定义原语。 |
| `bindings` | 原语参数到常量／模式参数的对应；必需形参必须都有对应。 |
| `afterKeys` | 必须在本步骤之前完成的模式步骤；空表示无前置步骤，不允许自引或循环。 |
| `when` | 该步骤的额外条件；`null` 表示在既定前置步骤后无需新增条件。 |
| `BoundTactic.id` | 本次候选或计划中唯一的具体战术 ID。 |
| `primitiveId` | 所绑定的行为类别，必须在本次资产版本中存在。 |
| `audience` | 此行为的实际目标受众；动作本身不对外表达时可为 `self`。 |
| `arguments` | 具名实参，包含目标、角色、读数、信息范围等；值必须符合对应形参类型与边界。 |
| `afterTacticIds` | 同一候选内必须先完成的具体战术；空表示可独立开始。 |
| `when` | 已绑定条件，仍可能尚未满足；`null` 不表示已经执行。 |

组合中的“撤回→新声明”是两步有序行为，同属信息类不构成冲突。第二步尚未发生时，不得把第一步的披露、承诺变更或他人的预期反应视作两步均已完成。

### 6.6 候选、硬边界、软评价与竞争解释预测

```ts
interface StrategyCandidateSet {
  candidates: BoundTacticCandidate[];
  coverage: StrategyCoverage;
  explanationIds: EntityId[];
  explanationCoverage: StrategyCoverage;
  diversity: CandidateDiversity;
}
interface CandidateDiversity {
  highCostHighBenefitIds: EntityId[];
  absenceReason: string | null;
}
interface BoundTacticCandidate {
  id: EntityId;
  intentId: EntityId;
  patternId: EntityId | null;
  tactics: BoundTactic[];
  feasibility: HardFeasibility[];
  judgments: StrategyJudgment[];
  predictions: CandidatePrediction[];
  predictionCoverage: StrategyCoverage;
  score: SignedScore | null;
  protectedConditionIds: EntityId[];
  acceptedProtectionCostIds: EntityId[];
  explanation: string;
}
interface HardFeasibility {
  kind: 'mechanics' | 'permission';
  condition: PredicateRef;
  result: TruthValue;
  ruleEntryIds: EntityId[];
  reason: Provenance;
}
interface StrategyJudgment {
  dimension: 'intent-fit' | 'information-gain' | 'exposure' | 'reversibility' | 'consistency' | 'pressure-relief' | 'opportunity-cost';
  explanationId: EntityId | null;
  value: SignedScore | null;
  reason: Provenance;
}
interface CandidatePrediction {
  id: EntityId;
  explanationId: EntityId | null;
  assumptions: ConditionExpr[];
  outcomes: PredictedOutcome[];
  costs: CandidateCostProfile;
  confidence: UnitInterval | null;
  confidenceNote: string;
}
interface PredictedOutcome {
  id: EntityId;
  target: EntityRef;
  expected: ConditionExpr;
  direction: 'favorable' | 'adverse' | 'mixed' | 'uncertain';
  horizon: GameTime | null;
  reason: Provenance;
}
interface CandidateCostProfile {
  exposure: UnitInterval | null;
  credibility: UnitInterval | null;
  resources: ResourceCost[];
  reversedCommitmentIds: EntityId[];
  reversibility: 'yes' | 'partly' | 'no' | 'uncertain';
  explanation: string;
}
interface ResourceCost {
  kind: 'dead-vote' | 'ability-use' | 'information' | 'time';
  owner: Seat;
  resourceId: EntityId | null;
  quantity: number | null;
  unit: string;
}
```

| 接口／字段 | 含义、范围与空值 |
|---|---|
| `StrategyCandidateSet.candidates` | 本次正式提供的候选；常规为三项，可呈现两项；不能用单一候选冒充充分比较。无可行候选时为空并说明。 |
| `coverage` | 本次拟供比较候选集合的呈现完整性，不声称覆盖全部理论策略空间；唯一可行方案等不足须在说明中保留。 |
| `explanationIds` | 本次比较采用的竞争解释 ID，引用同一快照中的解释；空表示本次没有可用解释。 |
| `explanationCoverage` | 对任务相关竞争解释的覆盖；缺少解释不能用空数组假装无竞争解释。 |
| `diversity` | 高成本高收益候选的保留情况，不表示强制选择冒险方案。 |
| `CandidateDiversity.highCostHighBenefitIds` | 本次候选中兼有较高代价与较高潜在收益的 ID；须实际存在于候选集合。 |
| `absenceReason` | 没有此类候选时的明确原因；存在时为 `null`。不能以尚未考虑冒充局势确实不允许。 |
| `BoundTacticCandidate.id` | 本次候选唯一 ID；候选外提案也有独立 ID。 |
| `intentId` | 候选服务的已绑定主意图 ID，不可以由候选私自新增意图。 |
| `patternId` | 所用短组合资产；`null` 表示没有引用命名模式，具体战术仍完整。 |
| `tactics` | 一至两个已绑定战术，须包含实现候选所需的对象、受众与条件。 |
| `feasibility` | 机制与权限检查的完整声明；空仅表示不需要额外硬检查，不能代表未检查。 |
| `judgments` | 软评价及其依据；空表示无额外评价，不消除预测中的不确定性。 |
| `predictions` | 不同竞争解释下分别预期的结果及代价；空表示尚无预测。 |
| `predictionCoverage` | 对本候选涉及解释和后果的预测覆盖；不得把未评估解释视作零风险。 |
| `score` | `[-1,1]` 的整体适合程度；`null` 表示未形成可比较总评价；不规定计算公式。 |
| `protectedConditionIds` | 本候选明确维持的意图保护条件；空表示未额外承诺维持。 |
| `acceptedProtectionCostIds` | 本候选明确愿意承担违反代价的保护条件；与前一集合不重叠，代价在预测中说明。 |
| `explanation` | 为什么该组动作能服务意图，以及主要取舍；不替代参数绑定。 |
| `HardFeasibility.kind` | `mechanics`：规则允许的操作、触发或结果形状；`permission`：本席资格、可见性、受众与当前任务授权。 |
| `condition` | 待成立的明确硬条件，不使用“我认为对方是坏人”作为合法性条件。 |
| `result` | `true` 已满足；`false` 不满足；`unknown` 无充分信息；`conflicted` 依据冲突。后两者均不等于通过。 |
| `ruleEntryIds` | 所依据的机制或权限条目 ID；至少一项，不是对手身份的证明。 |
| `reason` | 本席可见的判断依据；隐藏真实角色不能用于揭穿或排除伪装。 |
| `StrategyJudgment.dimension` | 下表列出的软评价维度；任何维度都不自行升级成规则禁令。 |
| `explanationId` | 所依赖的竞争解释；`null` 表示该评价不依赖特定解释，不表示解释未知。 |
| `value` | `[-1,1]` 的有利程度，正值有助当前目标、负值不利；`null` 表示无法形成方向明确的评价。 |
| `reason` | 当前软评价的依据；允许选择者给出相反解释。 |
| `CandidatePrediction.id` | 本候选内预测记录 ID，可供反馈引用。 |
| `explanationId` | 所假设成立的竞争解释；`null` 仅用于不依赖某一解释的共同后果。 |
| `assumptions` | 在该解释之外新增的显式前提，例如对方愿意回答；空表示没有额外假设。 |
| `outcomes` | 该条件下的预期后果，至少一项；不是已发生事件。 |
| `costs` | 同一解释和假设下的风险、资源和承诺反转代价。 |
| `confidence` | `[0,1]` 的预测支持强度；`null` 表示没有可靠强度判断，不默认事件发生概率。 |
| `confidenceNote` | 强度的含义与局限；不能只用“高／低”替代依据。 |
| `PredictedOutcome.id` | 具体后果 ID，与所在预测 ID 区分。 |
| `target` | 可能受影响的对象，可为本席、他席、角色、已命名实体或全桌。 |
| `expected` | 预期状态条件；确定动作意图与不确定他人反应都保持未来语义。 |
| `direction` | `favorable` 有利；`adverse` 不利；`mixed` 利弊并存；`uncertain` 方向未定。 |
| `horizon` | 预计出现后果的游戏时点；`null` 表示时点不能确定，不表示已发生。 |
| `reason` | 此后果为何在该解释下可能出现。 |
| `CandidateCostProfile.exposure` | `[0,1]` 的暴露代价；`null` 表示未能判断，零表示明确无额外暴露。 |
| `credibility` | `[0,1]` 的信誉损失代价；`null` 表示无法判断，不等于无需解释改口。 |
| `resources` | 可能消耗的有限资源；空表示没有额外已识别资源消耗。 |
| `reversedCommitmentIds` | 此候选拟撤回、替换或违背的承诺 ID；空表示没有这类反转。 |
| `reversibility` | `yes` 可逆；`partly` 部分可逆；`no` 不可逆；`uncertain` 未确定。撤回声明不能收回他人已经听到的信息。 |
| `explanation` | 代价成立条件和不可逆部分，不要求为主动反转赋予道德负面判断。 |
| `ResourceCost.kind` | `dead-vote` 亡者票；`ability-use` 有限能力次数；`information` 尚未披露的信息优势；`time` 可用游戏时间。 |
| `owner` | 资源归属席位；引用他人资源仅表示可能依赖，不能获得替其使用的权限。 |
| `resourceId` | 具体能力、信息包或票资源 ID；资源本身没有独立 ID 时为 `null`。 |
| `quantity` | 有限非负数量；`null` 表示无法量化，不表示零消耗。 |
| `unit` | 数量单位，如“票”“次”“信息项”“阶段机会”；未知数量也必须说明资源尺度。 |

| 软评价维度 | 含义 |
|---|---|
| `intent-fit` | 对当前主意图的帮助。 |
| `information-gain` | 新信息或对竞争解释的区分价值。 |
| `exposure` | 暴露带来的净利弊，原始暴露代价另见 `costs.exposure`。 |
| `reversibility` | 保留后手或不可逆影响的价值。 |
| `consistency` | 与既有说法的关系及主动解释、撤回后的净影响。 |
| `pressure-relief` | 对当前提名、质疑或时间压力的缓解价值。 |
| `opportunity-cost` | 因选择或不选择该方案而放弃的局势机会，包含沉默代价。 |

只有硬条件明确成立的候选可以成为有效计划。承诺反转、真假主张、可信度与风险承担属于可明确决定的策略范围；相同机制形状的真报与谎报都不能因后台真相而被区别对待。善恶双方共用原语，目标、角色参数和可见局势决定其收益。

### 6.7 选择结果、候选外提案与软判断修正

```ts
type StrategySelection =
  | { kind: 'pending'; reason: 'initial-choice' | 'tie-break' | 'reconsideration' }
  | { kind: 'candidate'; candidateId: EntityId; reason: Provenance; revisions: SoftJudgmentRevision[] }
  | { kind: 'carried'; planId: EntityId; reason: Provenance }
  | { kind: 'improvised'; proposal: BoundTacticCandidate; reason: Provenance; revisions: SoftJudgmentRevision[] }
  | { kind: 'declined'; candidateIds: EntityId[]; reason: Provenance; next: 'wait' | 'clarify' | 'reconsider' };
interface SoftJudgmentRevision {
  query: PredicateRef;
  explanationId: EntityId | null;
  previous: TruthValue;
  proposed: TruthValue;
  reason: Provenance;
}
```

| 分支／字段 | 含义、范围与空值 |
|---|---|
| `pending.kind` | `pending` 表示尚未形成选择；此状态不能被当作已决定沉默。 |
| `pending.reason` | `initial-choice` 首次选择；`tie-break` 并列取舍；`reconsideration` 对已有计划重新考虑。 |
| `candidate.kind`／`candidateId` | `candidate` 表示选择本次候选，ID 必须位于 `candidateSet.candidates`。 |
| `candidate.reason` | 选择该候选的可见依据及取舍，不得重写长期目标。 |
| `candidate.revisions` | 对软判断的修正建议；空表示无修正；不是对账本事实的修改。 |
| `carried.kind`／`planId` | `carried` 表示继续有效旧计划，ID 指向 `plan`；不能复用已失效计划。 |
| `carried.reason` | 当前快照仍支持复用的依据。 |
| `improvised.kind`／`proposal` | `improvised` 表示候选外方案；提案必须包含与普通候选相同的完整绑定、边界与预测。 |
| `improvised.reason` | 现有候选欠缺什么，以及该提案为何更合适。 |
| `improvised.revisions` | 提案依赖的软判断修正；空表示不需要。 |
| `declined.kind`／`candidateIds` | `declined` 表示明确拒绝所列候选；集合可为空，仅用于本次原本无候选。 |
| `declined.reason` | 拒绝的具体依据；不能仅写“都不合适”而不说明差异。 |
| `declined.next` | `wait` 等待新材料；`clarify` 需要澄清条件；`reconsider` 需要新的策略判断；均不是已经对外行动。 |
| `SoftJudgmentRevision.query` | 被修正的信念谓词；不得引用机制合法性或已发生事实作为可改写真值。 |
| `explanationId` | 修正针对的竞争解释；`null` 表示独立软判断，不表示删除其他解释。 |
| `previous` | 原判断的 `true`／`false`／`unknown`／`conflicted` 状态。 |
| `proposed` | 建议改为的四值状态；其含义仍是信念，不成为事实。 |
| `reason` | 修正的证据与解释；无新证据时可重解释旧材料，但必须明示这一点。 |

选择者可选择、否决、提出候选外提案并修正软判断；不能增加权限、修改机制、抹去历史承诺或改写目标查表结果。候选外提案是同等格式的计划来源，不是跳过边界的通道。

### 6.8 语义执行简报、披露范围与承诺操作

```ts
interface SemanticExecutionBrief {
  intentId: EntityId;
  tacticIds: EntityId[];
  summary: string;
  audience: Audience;
  addressees: Seat[];
  acts: PlannedSemanticAct[];
  disclosures: DisclosureConstraint[];
  commitmentChanges: PlannedCommitmentChange[];
  forbiddenAdditions: ('new-claim' | 'new-promise' | 'stronger-certainty' | 'extra-disclosure' | 'new-target')[];
  mechanicCardIds: EntityId[];
  minimumActIds: EntityId[];
}
interface PlannedSemanticAct {
  id: EntityId;
  kind: 'assert' | 'ask' | 'withdraw' | 'refuse' | 'request-action' | 'commit';
  about: EntityRef;
  content: PredicateRef;
  polarity: 'positive' | 'negative';
  refersToTime: GameTime | null;
  attribution: PlannedAttribution;
  basis: 'received' | 'judgment' | 'hypothesis' | 'fabricated' | 'quotation';
  evidence: EvidenceRef[];
  condition: ConditionExpr | null;
  certainty: 'asserted' | 'tentative';
  required: boolean;
  retractionTarget: PlannedRetractionTarget | null;
}
type PlannedAttribution = { kind: 'own' } | { kind: 'reported' | 'quoted'; speaker: Seat; sourceIds: SourceId[] };
type PlannedRetractionTarget = { kind: 'assertion' | 'commitment'; id: EntityId };
interface DisclosureConstraint {
  id: EntityId;
  audience: Audience;
  mode: 'disclose' | 'partial' | 'withhold';
  permitted: PredicateRef[];
  protected: PredicateRef[];
  sourcePolicy: 'identify' | 'omit' | 'may-omit';
}
interface PlannedCommitmentChange {
  id: EntityId;
  kind: 'maintain' | 'withdraw' | 'replace' | 'create' | 'break';
  existingId: EntityId | null;
  replacement: PlannedCommitment | null;
  announcement: 'explicit' | 'none';
  reason: Provenance | null;
}
interface PlannedCommitment {
  id: EntityId;
  audience: Audience;
  action: PredicateRef;
  condition: ConditionExpr | null;
  until: GameTime | null;
}
```

| 接口／字段 | 含义、范围与空值 |
|---|---|
| `SemanticExecutionBrief.intentId` | 正在执行的已选意图，必须与计划一致。 |
| `tacticIds` | 本次表达实际覆盖的具体战术 ID，至少一项；其他受众或后续步骤不因此获得本次表达授权。 |
| `summary` | 一句可执行的内容指令；不规定人格、口癖或情绪，不扩展下列语义。 |
| `audience` | 本次执行适用受众；改变受众需要明确的新计划判断。 |
| `addressees` | 需要明确搭话的席位；空表示不定向称呼。席位必须属于获准受众。 |
| `acts` | 本次允许表达的语义行为，顺序表示内容顺序；纯沉默或纯游戏动作可为空。 |
| `disclosures` | 对本次受众允许披露与必须保留的边界；空表示本计划没有额外信息披露。 |
| `commitmentChanges` | 当前决定的承诺保持、创建或反转操作；空表示没有新增承诺操作，不撤销旧承诺。 |
| `forbiddenAdditions` | 禁止表达者自行增加的语义种类；空也不意味着表达者可改变计划，只表示无额外专门标记。 |
| `mechanicCardIds` | 当前具体声明所需机制卡 ID；空仅适用于无具体能力声明的表达。 |
| `minimumActIds` | 仍能完整表达核心计划的最小语义行为集合；必须包含所有 `required=true` 行为；非沉默发言不得为空。 |
| `PlannedSemanticAct.id` | 此简报内唯一的语义行为 ID。 |
| `kind` | `assert` 陈述；`ask` 提问；`withdraw` 撤回；`refuse` 拒绝表态；`request-action` 请求他人行动；`commit` 本席作出承诺。 |
| `about` | 行为涉及的对象；与句中被引用说话人不同，引用归属由 `attribution` 表达，内容主体由 `content` 的具名参数表达。两者不能互相替代。 |
| `content` | 肯定形式的基础命题或问题，包含角色、目标、读数形状、数量等参数；否定、时间和说话人归属由下面字段明确限定。 |
| `polarity` | `positive` 表达该基础命题；`negative` 否定该基础命题。否定不能再次藏入基础命题造成双重否定歧义。 |
| `refersToTime` | 内容描述的游戏时点，例如第几夜读数；`null` 表示内容没有特定时点，不代表当前夜或时点未知。 |
| `attribution` | 本人主张、转述或逐字引用的归属；详见下列联合分支。 |
| `basis` | `received` 正式所得材料；`judgment` 本席判断；`hypothesis` 假设；`fabricated` 有意编造；`quotation` 引用他人。此字段是私有策略元数据，不能直接说给受众。 |
| `evidence` | 该语义实际依据的可见来源；编造内容可以为空，但不得伪造来源引用。 |
| `condition` | 本句承诺或结论成立的条件；`null` 表示没有条件，不能省略有条件内容的前提。 |
| `certainty` | `asserted` 明确作此主张；`tentative` 保留不确定性；均表示表达强度，不证明真实。 |
| `required` | `true` 必须实现该语义；`false` 可省略但不可换成另一主张。 |
| `retractionTarget` | 撤回的类型化目标；`withdraw` 时必填，其余行为为 `null`，不能填原始聊天记录 ID 代替命题或承诺 ID。 |
| `PlannedAttribution.kind = own` | 本席自己的主张或问题；无额外说话人字段，身份来自本席快照。 |
| `kind = reported` | 转述他人的主张，保留其说话人归属，不冒充本席亲历。 |
| `kind = quoted` | 对他人原话的引用；不能用概括措辞冒充逐字引用。 |
| `speaker` | 被转述或引用的原说话人席位；仅 `reported`／`quoted` 分支存在。 |
| `sourceIds` | 本席确实可见的转述／引用依据，至少一项；只听到转述时引用可见转述消息，不补造不可见原文。 |
| `PlannedRetractionTarget.kind` | `assertion` 旧声明或主张；`commitment` 旧承诺；两者 ID 空间与含义不能混淆。 |
| `id` | 对应已存在的声明／承诺 ID；撤回此主张不表示删除其发生历史。 |
| `DisclosureConstraint.id` | 披露边界实例 ID。 |
| `audience` | 此边界适用受众，必须与执行受众相容，不扩大可见范围。 |
| `mode` | `disclose` 披露所列允许项；`partial` 仅披露允许部分；`withhold` 暂不披露保护项。 |
| `permitted` | 可表达的明确内容；`withhold` 时为空，其他模式至少一项。 |
| `protected` | 本次不得泄露的明确内容；`partial`／`withhold` 时至少一项；与允许项不得语义重叠。 |
| `sourcePolicy` | `identify` 明确来源归属；`omit` 不公开来源；`may-omit` 可省略来源。省略来源不允许冒充亲历或改变主语。 |
| `PlannedCommitmentChange.id` | 本次承诺操作 ID，尚不是已送达承诺的事实 ID。 |
| `kind` | `maintain` 保持；`withdraw` 显式撤回；`replace` 撤回并以新承诺替换；`create` 新承诺；`break` 有意不履行旧承诺但不谎称其已撤回。 |
| `existingId` | 旧承诺 ID；仅 `create` 为 `null`，其余必须引用本席已知且相关的旧承诺。 |
| `replacement` | 新承诺内容；`create`／`replace` 必填，其他为 `null`。 |
| `announcement` | `explicit` 计划明确告知受众；`none` 无对外声明。`withdraw`／`replace` 必须为 `explicit`；`break` 可选择不宣告，但历史与反转代价仍保留。 |
| `reason` | 改变承诺的依据；`withdraw`／`replace`／`break` 必填；单纯保持或创建时可为 `null`。 |
| `PlannedCommitment.id` | 新承诺计划 ID；尚未送达，不能成为他人的已知承诺。 |
| `audience` | 此承诺拟面向的受众；不是已经获知的受众集合。 |
| `action` | 所承诺行动的具名谓词，含对象及数量等必要参数。 |
| `condition` | 履约前提；`null` 表示无条件，不能在措辞中偷偷附加或删除。 |
| `until` | 承诺有效截止；`null` 表示未承诺明确游戏时限，不表示永久不可撤回。 |

| 禁止新增值 | 含义 |
|---|---|
| `new-claim` | 不增添计划未授权的新身份、读数或事实主张。 |
| `new-promise` | 不把暂缓、意向或提问改成新的未来承诺。 |
| `stronger-certainty` | 不把可能、两人之一或个人怀疑升级成确定断言。 |
| `extra-disclosure` | 不披露保护项，也不附带揭露未授权来源。 |
| `new-target` | 不将指控、请求、支持或承诺转向计划外对象。 |

这些约束描述表达必须忠实于什么，不要求善良方永远诚实或邪恶方永远撒谎。每个允许独立送达的表达单元都应保留主语、量词、否定、条件与来源；完整简报不允许用后一句修补前一句已经造成的错误确定性。

### 6.9 计划有效性、事件重审、完成与反馈

```ts
interface StrategyPlan {
  id: EntityId;
  basedOn: SnapshotRef;
  objectiveId: EntityId;
  intentId: EntityId;
  origin: 'selected' | 'carried-over' | 'improvised';
  candidateId: EntityId;
  tactics: BoundTactic[];
  gameActions: PlannedGameAction[];
  brief: SemanticExecutionBrief | null;
  validity: PlanValidity;
  completion: PlanCompletion;
  previousPlanId: EntityId | null;
}
interface PlannedGameAction {
  tacticId: EntityId;
  menuId: EntityId;
  optionIds: EntityId[];
  skip: boolean;
}
interface PlanValidity {
  state: 'active' | 'review-required' | 'invalid' | 'expired' | 'completed';
  validUntil: GameTime;
  reviewedAt: ObservationStamp;
  stableConditions: ConditionExpr[];
  reviewTriggers: PlanReviewTrigger[];
  triggeredIds: EntityId[];
  reason: string | null;
}
interface PlanReviewTrigger {
  id: EntityId;
  eventKind: 'nomination' | 'claim-change' | 'reading' | 'death' | 'vote-result' | 'phase-change' | 'direct-question' | 'evidence';
  afterObservedSeq: number;
  subject: EntityRef | null;
  condition: ConditionExpr | null;
  effect: 'review' | 'invalidate';
}
interface PlanCompletion {
  condition: ConditionExpr;
  result: TruthValue;
  evidence: EvidenceRef[];
  explanation: string | null;
}
interface PlanFeedback {
  id: EntityId;
  planId: EntityId;
  evaluatedAt: ObservationStamp;
  result: 'ongoing' | 'succeeded' | 'partly-succeeded' | 'failed' | 'undetermined';
  aspect: 'coverage' | 'selection' | 'assumption' | 'expression' | 'outcome';
  predictionIds: EntityId[];
  evidence: EvidenceRef[];
  explanation: string;
}
```

| 接口／字段 | 含义、范围与空值 |
|---|---|
| `StrategyPlan.id` | 计划稳定 ID；复用不会伪装成新的公共行动。 |
| `basedOn` | 计划成立时的本席快照；可以早于当前装配快照，当前有效性另由 `validity` 描述。 |
| `objectiveId` | 所服务的目标实例 ID；身份认知改变后不能仍冒用旧目标实例。 |
| `intentId` | 唯一主意图 ID；存在执行简报时与 `brief.intentId` 一致。 |
| `origin` | `selected` 来自候选选择；`carried-over` 本次继续旧计划；`improvised` 来自候选外方案。 |
| `candidateId` | 计划对应候选或提案 ID；复用时可引用旧计划原候选，不要求其重新出现在当前候选列表。 |
| `tactics` | 此计划的完整绑定动作，不仅是战术名称；至少一项，沉默也有相应原语。 |
| `gameActions` | 当前实际可执行的游戏动作菜单绑定；纯发言／沉默计划为空。希望他人行动仅属请求，不能放入本席菜单动作。 |
| `brief` | 发言内容与披露、承诺边界；有发言时必填，纯游戏动作或沉默时可为 `null`；不包含候选评分或竞争解释全文。 |
| `validity` | 当前快照对计划有效性的判断。非有效计划可以保留作诊断，但不可作为表达依据。 |
| `completion` | 目标或已约定动作是否完成的可见判断；预测本身不能作为完成证据。 |
| `previousPlanId` | 被当前计划明确接替的旧计划 ID；没有前任时为 `null`，不能自引。 |
| `PlannedGameAction.tacticId` | 被落实为游戏动作的 `BoundTactic.id`，须属于当前计划。 |
| `menuId` | 当前 `PromptTask` 实际提供的动作菜单 ID；计划不能新增菜单。 |
| `optionIds` | 选择的菜单选项 ID，必须属于该菜单且满足数量和互斥规则；空集合的合法性由菜单明确规定。 |
| `skip` | `true` 表示使用菜单明确允许的跳过，且 `optionIds` 必须为空；`false` 时空集合只有菜单本身允许零选项才合法。 |
| `PlanValidity.state` | `active` 当前可执行；`review-required` 前提变化待重审；`invalid` 适用边界不成立；`expired` 截止已过；`completed` 计划已完成。 |
| `validUntil` | 适用的最晚游戏时点，必填；`step=null` 表示到该游戏日该阶段结束，不是无限期。 |
| `reviewedAt` | 当前有效性判断所基于的观察时点与序号；不是新收到的游戏事实，`occurredAt=null`。 |
| `stableConditions` | 继续计划所依赖的明确条件；空表示无额外持续前提，仍受截止和硬边界限制。 |
| `reviewTriggers` | 面向后续可见事件的重审条件；空表示无额外事件触发，仍不取消有效期。 |
| `triggeredIds` | 已命中的本计划触发条件 ID；空表示尚未命中，未知事件不能填作已命中。 |
| `reason` | 非有效状态的具体原因；`active` 可为 `null`，其余状态必填。 |
| `PlanReviewTrigger.id` | 当前计划内唯一的重审条件标识。 |
| `eventKind` | 下表所列可见事件类别；不是谓词此刻为真的别名。 |
| `afterObservedSeq` | 非负整数，限定严格晚于该本席观察序号的新事件；通常是计划最近一次明确接受的观察边界。 |
| `subject` | 事件涉及对象的匹配范围；`null` 表示不限对象，不表示事件对象未知。 |
| `condition` | 事件还需符合的附加条件；`null` 表示该类事件和对象已足以触发。 |
| `effect` | `review` 需要重新判断；`invalidate` 原计划明确不能继续。软压力变化通常只表示前者，不等于机制违法。 |
| `PlanCompletion.condition` | 完成条件，包括必要动作确认、送达或可见结果；可用共享逻辑表达多个条件。 |
| `result` | `true` 已完成；`false` 明确未完成；`unknown` 不可判定；`conflicted` 依据冲突。 |
| `evidence` | 支持当前完成判断的实际可见证据；不能引用预测条目冒充已发生事件。 |
| `explanation` | 完成或未完成的补充解释；未知／冲突时必填，其余可为 `null`。 |
| `PlanFeedback.id` | 反馈条目 ID，与实际事件 ID 区分。 |
| `planId` | 被评价的既有计划 ID。 |
| `evaluatedAt` | 评价依据的本席观察时点，不能包含该时点之后的信息。 |
| `result` | `ongoing` 仍在进行；`succeeded` 达成；`partly-succeeded` 部分达成；`failed` 未达到且已失败；`undetermined` 尚不能归结。 |
| `aspect` | `coverage` 候选覆盖；`selection` 选择取舍；`assumption` 前提可靠性；`expression` 表达是否落实计划；`outcome` 可见局势结果。 |
| `predictionIds` | 本反馈核对的既有预测 ID；空表示不针对具体预测。 |
| `evidence` | 反馈的真实可见依据；无结果证据时只能说明仍在进行或无法判断。 |
| `explanation` | 具体得失及限制，不能把整局胜负直接当成某一步选择正确与否的证明。 |

| 重审事件值 | 含义 |
|---|---|
| `nomination` | 新发生或变化的提名；计划产生时已存在的提名不再次算新事件。 |
| `claim-change` | 新声明、对跳、质疑、撤回或改口；附加条件区分所关心变化。 |
| `reading` | 正式获得的新读数或其他能力信息。 |
| `death` | 本席获知的新死亡事件。 |
| `vote-result` | 新的公开投票状态或已结束表决结果。 |
| `phase-change` | 可见游戏阶段变化。 |
| `direct-question` | 新的定向提问或回应要求。 |
| `evidence` | 未属于上述专门类别但与计划有关的新可见证据。 |

本章跨字段状态约束：`decided` 必须恰有一个有效 `selectedId`；`tie-pending` 的 `selectedId=null` 且至少两个 `tiedIds`；`no-applicable-intent` 的评估与并列集合为空。所选意图、候选、计划与简报的 ID 必须一致。
完整 `StrategySegment` 中已接受的 `candidate`／`improvised` 选择必须对应同一候选的有效计划；选择者响应中的未接受提案不能被当作有效计划。尚未通过硬边界的提案不可产生可执行简报。`carried` 必须引用当前 `active` 计划；`pending`／`declined` 不隐含可执行的新计划。
每个竞争解释下的预测保留独立 ID、假设与代价；没有覆盖的解释由覆盖标记说明，不能以零风险代替。选择者偏好某解释不等于删除其他解释，表达者不能把这些预测或内部评分说成公开事实。
计划的未来有效截止、持续条件和未命中的失效事件共同限定其适用范围。`review-required` 不自动恢复为 `active`；`completed` 必须对应 `completion.result=true`。到期、失效或待重审计划不能以“最小表达”为由继续执行。
语义行为、披露边界和承诺操作必须相容；`withdraw` 行为引用已有记录，新的承诺由 `commit` 行为承载，显式承诺撤回有对应撤回行为。计划决定反转不等于反转已被听见；尚未送达的声明、承诺和预期他人行为始终保留计划语义。
`brief.tacticIds` 只授权本次受众的表达，所列战术、每条语义行为、披露边界和拟宣布承诺的受众必须相容。逐字引用有可见原文与精确归属；时间未知的读数须保留不确定条件，不能用 `refersToTime=null` 假装无时间语义。纯游戏动作的菜单绑定不能由表达措辞另行改变。


## 7 第五段：人设、互动与情绪

第五段定义本席怎样表达已经选定的内容。它不决定是否开口、向谁披露、相信哪个竞争解释、采用哪种战术或作出何种承诺。第四段的计划通过 `planId` 引用；本章不再次保存计划正文、策略理由或语义执行简报。

权威文档既定的边界是：稳定人设开局冻结，情绪来自本席可见经历，表达者不接收完整棋盘及可疑度，内容优先于人设，表达必须保持计划的战术与承诺。本章在这些边界内细化具体数据类型。互动语境、情绪强度、使用额度及保真结果是本规范新增的明确约定。

### 7.1 顶层与可见范围

```ts
interface PersonaSegment {
  snapshot: SnapshotRef;
  planId: EntityId;
  profile: PersonaProfileRef;
  interaction: InteractionContext;
  emotion: PermittedEmotion;
  realization: StyleRealization;
  fidelity: ExpressionFidelityContract;
}
```

| 字段 | 含义、范围与空值 |
|---|---|
| `snapshot` | 本次五段共同的游戏、席位、观察修订及规则版本；不可为 `null`。它不允许第五段取得其他席位的经历。 |
| `planId` | 本次已选定计划的唯一 ID，不是候选方案 ID；不可为空。第四段更换计划后，原第五段不再代表新计划。 |
| `profile` | 本席本局稳定表达资产的引用及基础参数，不含完整例句库、角色打法或信任倾向。 |
| `interaction` | 针对本次受众的称呼与交谈连续性，不能作为可信度、敌我关系或披露资格。 |
| `emotion` | 允许在当前受众面前表现的情绪，不包含完整私密成因。 |
| `realization` | 本次明确生效的风格指令、例句与口癖额度；其选项不得越过 `fidelity`。 |
| `fidelity` | 对本次计划的语义保持契约；它不包含替代计划，也不赋予额外行动权限。 |

`PersonaSegment` 可以进入表达者视图；选择者不接收它。下文的 `EmotionState` 是本席私有的配套状态定义，不属于 `PersonaSegment`，也不是表达者默认可见字段。独立的 `ExpressionFidelityResult` 属于输出核对结果，不是人设输入。

### 7.2 稳定表达资产

```ts
interface PersonaProfile {
  assetId: EntityId;
  version: string;
  language: 'zh-CN';
  parameters: ExpressionParameters;
  habits: ExpressionHabit[];
  catchphrases: CatchphraseRule[];
  examples: StyleExample[];
}
interface PersonaProfileRef {
  assetId: EntityId;
  version: string;
  language: 'zh-CN';
  parameters: ExpressionParameters;
}
interface ExpressionParameters {
  sentenceLength: 'short' | 'medium';
  formality: UnitInterval;
  openingLeadIn: UnitInterval;
  verbalEmphasis: UnitInterval;
  addressPreference: 'seat' | 'name';
  punctuation: 'restrained' | 'standard';
}
interface StyleExample {
  id: EntityId;
  text: string;
  illustrates: StyleDimension[];
}
type StyleDimension = 'sentence-length' | 'register' | 'opening'
  | 'emphasis' | 'address' | 'punctuation';
```

| 接口.字段 | 含义、范围与空值 |
|---|---|
| `PersonaProfile.assetId` | 稳定表达资产 ID；不编码本局真实身份、阵营或隐藏信息。 |
| `version` | 非空资产版本标识；同一 ID 的不同版本不被视为相同人设定义。 |
| `language` | 固定 `zh-CN`，表示本规范的中文表达资产；不代表其他语言可在缺省值下混入。 |
| `parameters` | 语言表现参数；各值是表达倾向，不是策略概率。 |
| `habits` | 完整的习惯定义，0–8 项，ID 唯一；`[]` 表示没有附加习惯，不代表未知。 |
| `catchphrases` | 完整口癖定义，0–4 项；`[]` 表示不使用口癖。 |
| `examples` | 完整例句资产，0–3 项；`[]` 表示仅靠参数描述风格。例句不得作为本局事实引用。 |
| `PersonaProfileRef.assetId` / `version` | 指向上述完整资产的 ID 与版本，均为非空字符串；引用不表示整份资产已经进入表达者视图。 |
| `language` / `parameters` | 对应资产的语言与稳定表达参数，含义与资产字段一致；该引用不允许另行改写参数值。 |
| `ExpressionParameters.sentenceLength` | `short` 偏好短分句；`medium` 容纳较完整的单句解释。两者均不授权删掉条件、来源或数量，也不是硬性字数限制。 |
| `formality` | 无单位 `[0,1]`；0 偏口语，1 偏正式。不能据此改变礼貌义务、可信度或关系亲疏事实。 |
| `openingLeadIn` | 无单位 `[0,1]`；0 直接进入既定内容，1 可有简短非断言式铺垫。不能新增理由、立场或问题。 |
| `verbalEmphasis` | 无单位 `[0,1]`；0 平缓，1 在措辞与节奏上强调。强势不意味着提高命题确信度。 |
| `addressPreference` | `seat` 优先用座位称呼；`name` 优先用本席已知的公开名字。称呼不能改变计划对象。 |
| `punctuation` | `restrained` 偏少感叹号和语气标点；`standard` 可使用常规标点。均不得用标点改变引用、否定或问句作用域。 |
| `StyleExample.id` | 当前资产版本内唯一例句 ID。 |
| `text` | 非空自然语言例句，只示范形式；座位、身份、读数及承诺内容不得被当作可直接套用的本局内容。 |
| `illustrates` | 例句展示的 1–6 个不同风格维度，不能为空。 |

`StyleDimension` 的六个值分别表示句长、语体正式程度、开头铺垫、措辞力度、称呼形式和标点。它们不包含风险偏好、忠诚、多疑、信息披露或主动性；这些会改变选择的特征不属于第五段。

不同席位可以共享单个维度而拥有不同组合。稳定资产的辨识度不要求每句话都同时显现所有特征，也不要求每席拥有固定人物职业或完整背景故事。

完整 `PersonaProfile` 是资产定义，不直接嵌入第五段。第五段通过 `PersonaProfileRef` 持有稳定参数，实际展示的习惯、例句及口癖定义只出现在 7.7 的本次内容中；未展示资产的 ID 不等于已展示其文本。

### 7.3 习惯的适用边界与口癖额度

```ts
type HabitKind = 'direct-opening' | 'compact-clauses' | 'explicit-address'
  | 'question-wording' | 'light-transition';
interface ExpressionHabit {
  id: EntityId;
  kind: HabitKind;
  instruction: string;
  applicability: HabitApplicability;
}
interface HabitApplicability {
  audienceKinds: ('public' | 'private')[];
  moodKinds: MoodKind[];
  needsPlannedQuestion: boolean;
}
interface CatchphraseRule {
  id: EntityId;
  text: string;
  minOwnBubblesBetween: number;
  maxUsesPerUtterance: 0 | 1;
}
```

| 接口.字段 | 含义、范围与空值 |
|---|---|
| `ExpressionHabit.id` | 当前资产版本内唯一习惯 ID。 |
| `kind` | 下表中的形式习惯类别，不是策略动作。 |
| `instruction` | 非空的形式描述，例如“把完整论述拆成短分句”；不能包含新增读数、反问、立场或承诺的要求。 |
| `applicability` | 习惯有效的受众、情绪与已有问句条件；各条件同时成立才表示适用。这里描述适用范围，不是选择算法。 |
| `HabitApplicability.audienceKinds` | 1–2 个不重复值；`public` 为公聊，`private` 为私聊。`self` 不是对外表达机会，因此不在此集合。 |
| `moodKinds` | 1–3 个不重复情绪值，含义见 7.5；不能以空数组代表“所有情绪”。 |
| `needsPlannedQuestion` | `true` 表示必须存在第四段已批准的问题语义项；`false` 不要求问题存在，但同样不允许新增问题。`question-wording` 必须为 `true`。 |
| `CatchphraseRule.id` | 当前资产版本内唯一口癖 ID。 |
| `text` | 非空口癖原文，只能是语义中性的短语；“我保证”“我确定”“听说”等不能作为无条件口癖。 |
| `minOwnBubblesBetween` | 非负整数，单位为两次使用之间已经送达的本席气泡数，不计草稿、取消气泡或重试回答。0 表示不另设间隔要求。 |
| `maxUsesPerUtterance` | 0 禁用；1 表示本次完整发言最多一次，而不是每个气泡一次。 |

| `HabitKind` 值 | 具体边界 |
|---|---|
| `direct-opening` | 从计划已有内容直接开始，不能把“直接”解释成抢先披露身份。 |
| `compact-clauses` | 改用短分句，保留完整的条件、量词、归属及引用关系。 |
| `explicit-address` | 明示原计划的对象称呼，不新增对象或扩大受众。 |
| `question-wording` | 为计划中已有的问题选择问法；不允许把陈述变成反问，也不允许新增追问。 |
| `light-transition` | 增加不承载新断言的简短连接语；不能添加因果理由或承诺。 |

习惯适用不代表本次必用。任何“被逼问就反问”的描述都只能表示已有追问动作的措辞偏好；是否反问、问什么、是否公开回答，仍由第四段决定。

### 7.4 面向受众的互动语境

```ts
interface InteractionContext {
  audience: Audience;
  coverage: 'complete' | 'partial' | 'unknown';
  partners: InteractionPartner[];
}
interface InteractionPartner {
  seat: Seat;
  knownName: string | null;
  continuity: 'first-exchange' | 'ongoing-exchange' | 'undetermined';
  addressForm: 'seat' | 'name' | 'neutral';
  priorDirectedMessageCount: number | null;
  evidence: EvidenceRef[];
}
```

| 接口.字段 | 含义、范围与空值 |
|---|---|
| `InteractionContext.audience` | 当前表达的合法受众；只能为 `public` 或非空 `private`，与任务及计划一致。它不决定谁有资格得知秘密。 |
| `coverage` | `complete` 表示本次计划涉及的全部对象均有条目；`partial` 表示只呈现其中部分；`unknown` 表示对象互动资料尚未确定。它不是整个历史账本的完整性。 |
| `partners` | 本次直接称呼或回应的对象，不等于所有听众；座位唯一。完整且无直接对象时可为 `[]`，另两种覆盖状态下的 `[]` 不表示没有互动历史。 |
| `InteractionPartner.seat` | 互动对象的座位；必须是当前受众中的计划对象，不可借称呼转移目标。 |
| `knownName` | 本席正式获知的公开名字；`null` 表示不确定名字，不是允许虚构绰号。 |
| `continuity` | `first-exchange` 已知双方尚无此前对话；`ongoing-exchange` 已有交谈；`undetermined` 无法确定。沉默不自动成为冷淡、敌意或回避。 |
| `addressForm` | `seat` 使用座位；`name` 使用 `knownName`，此时名字不得为 `null`；`neutral` 使用无专名的中性称呼，但对象仍须明确。 |
| `priorDirectedMessageCount` | 非负整数，单位为条：此前已送达的双方私聊消息，以及明确由一方向另一方发出的公开回应，每条消息计一条，不把“一问一答”合并。草稿、取消气泡、仅提及对方而未向其发言的消息不计。`null` 为数量未知，0 为已知没有。 |
| `evidence` | 支持已有交谈这一描述的可见来源，可为 `[]`；空集合只表示无附带示例，不能把未知数量升级为 0。不得引用他人的未共享私聊。 |

互动语境不设 `trust`、`ally`、`enemy` 或说服成功率字段。熟悉的称呼不授权更多披露；双方曾有争执也不授权讥讽、攻击或拒答。第三段的竞争解释不能被折叠成这里的“关系事实”。

### 7.5 完整情绪状态及可见经历依据

```ts
type MoodKind = 'calm' | 'pressed' | 'confident';
type EmotionBasisKind = 'self-nominated' | 'direct-question'
  | 'explicit-endorsement' | 'private-delivery' | 'nomination-ended';
interface EmotionState {
  id: EntityId;
  snapshot: SnapshotRef;
  definitionVersion: string;
  kind: MoodKind;
  pressure: UnitInterval;
  confidence: UnitInterval;
  basis: EmotionBasis[];
}
interface EmotionBasis {
  id: EntityId;
  kind: EmotionBasisKind;
  evidence: EvidenceRef[];
  originalAudience: Audience;
  observedAt: GameTime;
  description: string;
}
```

| 接口.字段 | 含义、范围与空值 |
|---|---|
| `EmotionState.id` | 当前情绪状态 ID；不编码私密信息内容。 |
| `snapshot` | 该情绪所依据的本席观察快照；不得包含未送达的实际投毒、真实角色或他人草稿。 |
| `definitionVersion` | 非空状态定义版本；同一版本与同一可见经历对应确定的情绪状态。此字段不指定计算或衰减算法。 |
| `kind` | 对当前主要表达情绪的类别概括，三个值如下表。 |
| `pressure` | 无单位 `[0,1]` 的受压强度；0 无受压，1 为该定义允许的最大强度，不是死亡概率。 |
| `confidence` | 无单位 `[0,1]` 的表达笃定感；0 无增强，1 最大增强，不是任何角色判断或竞争解释为真的概率。 |
| `basis` | 当前状态的全部直接依据，来源 ID 不重复计为不同经历；`[]` 为基线状态且无事件成因，此时 `kind = calm`、两项强度均为 0，不是成因未知。 |
| `EmotionBasis.id` | 本状态内唯一依据 ID，用于区分事件依据；不是新增的事实来源 ID。 |
| `kind` | 下表中的可见经历类别，不能用“对方其实在撒谎”之类推断作类别。 |
| `evidence` | 至少一项本席可见证据；每个经历必须有出处。收到信息这一事实不等于信息内容必然真实。 |
| `originalAudience` | 原始经历的可见受众；`self` 表示仅本席获知，`private` 表示原私聊参与者，`public` 表示公开。同一依据内全部证据须有一致的原受众；它不是对外披露许可。 |
| `observedAt` | 本席获知经历的游戏时间，不是该秘密在后台发生的时间。 |
| `description` | 非空的经历说明，可含本席秘密；仅属于完整情绪记录，不进入表达者的人设正文。 |

| 枚举值 | 含义 |
|---|---|
| `MoodKind.calm` | 没有显著受压或笃定强调的平稳表达状态，不表示对局安全。 |
| `MoodKind.pressed` | 表达节奏可呈现受压感，不授权攻击、加码承诺或改变策略。 |
| `MoodKind.confident` | 语气可更稳，不允许把“怀疑”改为“确定”，也不代表判断正确。 |
| `self-nominated` | 已获知本席被提名这一公开事件。 |
| `direct-question` | 本席可见且明确对本席提出的问题；不自动解释为怀疑或敌意。 |
| `explicit-endorsement` | 有人明确表达认可；这只是其言论，不是事实真伪证明，未反对不属于此值。 |
| `private-delivery` | 正式向本席投递了私有信息；其实际内容及真假不自动对外公开。 |
| `nomination-ended` | 本席已获知相关提名结束；不自动意味着后续没有风险。 |

情绪状态不保存对第三段竞争解释的偏好。程序对经历的确定性状态描述与玩家对局势的认知不确定性可以同时存在，不能用“自信”消除尚未解决的解释分歧。

### 7.6 允许表现的情绪与私密原因隔离

```ts
interface PermittedEmotion {
  stateId: EntityId;
  kind: MoodKind;
  intensity: UnitInterval;
  audienceVisibleBasis: EvidenceRef[];
  reasonPolicy: 'unspoken' | 'plan-only';
  reasonSemanticItemIds: EntityId[];
}
```

| 字段 | 含义、范围与空值 |
|---|---|
| `stateId` | 关联完整 `EmotionState` 的不透明 ID；该关联不赋予表达者读取完整状态的权限。 |
| `kind` | 本次允许表现的情绪，可比完整状态更中性；三个值与 7.5 相同，不得借用未定义的“敌视”“恐吓”等状态。 |
| `intensity` | 无单位 `[0,1]` 的允许表现上限；0 表示不添加可辨认的情绪强调，1 表示此类别允许的最大强调。它不是必须达到的表演强度。 |
| `audienceVisibleBasis` | 当前受众已可见的情绪背景，0 项表示没有可提供给表达者的受众共同依据；私聊场景中指该私聊受众共同可见。不得塞入本席独有原因。 |
| `reasonPolicy` | `unspoken` 不表达情绪原因；`plan-only` 仅可表达第四段已经批准的原因语义项。两者都不允许从情绪类别反推并编造理由。 |
| `reasonSemanticItemIds` | 已批准原因的语义项 ID，不复制正文；`unspoken` 时必须 `[]`，`plan-only` 时至少一项且全部属于 `planId`。 |

`audienceVisibleBasis` 是背景可见性说明，不是发言许可；即使听众已经知道某事件，是否把它作为当前发言理由仍受计划约束。私有信息可能影响完整情绪，但不能通过“这下我放心了”“你果然有问题”等计划外句子暗示其内容。

### 7.7 本次风格指令与多样性

```ts
interface StyleRealization {
  id: EntityId;
  variantId: EntityId;
  activeHabits: ActiveHabit[];
  directives: StyleDirective[];
  examples: StyleExample[];
  catchphraseAllowances: CatchphraseAllowance[];
  omittedExampleIds: EntityId[];
}
interface ActiveHabit { habit: ExpressionHabit; semanticItemIds: EntityId[]; }
interface StyleDirective {
  id: EntityId;
  dimension: StyleDimension;
  text: string;
  priority: 'default' | 'situational';
}
interface CatchphraseAllowance { phrase: CatchphraseRule; remainingUses: 0 | 1; }
```

| 接口.字段 | 含义、范围与空值 |
|---|---|
| `StyleRealization.id` | 本次表达风格实例 ID；同一机会的候选文本与核对结果可关联它。 |
| `variantId` | 同一稳定人设内的表面表达变体 ID，例如句式组合；不代表另一个人格或策略方案，不编码承诺与立场。 |
| `activeHabits` | 本次选用的 0–3 项习惯，习惯 ID 唯一；`[]` 表示无额外习惯。未选中不等于资产不存在。 |
| `directives` | 本次实际生效的 0–3 条短指令；`[]` 表示仅使用稳定参数。指令不得与语义保持契约冲突。 |
| `examples` | 本次展示的 0–3 条资产例句，ID 不重复且正文与所引用版本一致；`[]` 表示未提供例句。 |
| `catchphraseAllowances` | 针对全部已定义口癖的本次额度，ID 唯一且完整；仅在人设无口癖时为 `[]`。 |
| `omittedExampleIds` | 资产中存在但本次未展示的全部例句 ID；与 `examples` 的 ID 无交集，二者并集等于完整资产例句集。`[]` 表示没有被省略的例句，不能用缺项隐瞒裁剪。 |
| `ActiveHabit.habit` | 所引用完整资产中存在且适用的习惯定义；ID、类别、指令和适用范围均保持资产版本中的含义。 |
| `semanticItemIds` | 习惯允许作用的计划语义项。`[]` 表示只作用于全组的中性形式；`question-wording` 必须引用至少一个已有问题项，不允许空集合。 |
| `StyleDirective.id` | 当前风格实例内唯一指令 ID。 |
| `dimension` | 被调整的形式维度，取值见 7.2。 |
| `text` | 非空短指令，例如“称呼用座位，语气平缓”；不得重复策略简报或嵌入新内容。 |
| `priority` | `default` 为稳定的默认形式指令；`situational` 为当前受众与情绪下的补充。两者都低于语义保持契约，补充项不能覆盖默认项的明确禁止。 |
| `CatchphraseAllowance.phrase` | 所引用完整资产中存在的口癖定义，供表达者看到原文及静态使用限制；不是只含 ID 的未解析引用。 |
| `remainingUses` | 0 表示本次不得使用，1 表示整组最多一次；不能超过该口癖的静态 `maxUsesPerUtterance`。它不是剩余可发气泡数。 |

多样性只指相同语义内容的用词、句式与节奏差异。`variantId` 不要求为了显得不同而重写事实、补充笑话、添加问题或改变情绪。例句与口癖均不构成必须输出的内容。

### 7.8 表达保真契约

```ts
type SurfaceChange = 'lexical-choice' | 'sentence-split' | 'address-form'
  | 'punctuation' | 'neutral-filler' | 'within-item-order';
type SemanticAspect = 'speech-act' | 'speaker' | 'target' | 'predicate'
  | 'polarity' | 'quantity' | 'time' | 'condition' | 'certainty'
  | 'attribution' | 'audience' | 'commitment' | 'retraction'
  | 'mechanics' | 'evidence-status';
interface ExpressionFidelityContract {
  id: EntityId;
  planId: EntityId;
  requiredSemanticItemIds: EntityId[];
  allowedSurfaceChanges: SurfaceChange[];
  locks: ExpressionSemanticLock[];
  forbidUnplannedSemanticItems: true;
  preserveEveryDeliveredPrefix: true;
  deceptionPolicy: 'plan-only';
  commitmentPolicy: 'plan-only';
}
interface ExpressionSemanticLock {
  id: EntityId;
  semanticItemId: EntityId | null;
  aspect: SemanticAspect;
  requirement: 'preserve' | 'forbid-addition';
}
```

| 接口.字段 | 含义、范围与空值 |
|---|---|
| `ExpressionFidelityContract.id` | 本次语义保持契约的唯一 ID。 |
| `planId` | 与 `PersonaSegment.planId` 完全相同的已选定计划 ID。 |
| `requiredSemanticItemIds` | 本次必须实现的计划语义项，ID 唯一；只有计划为沉默或没有外部表达内容时可为空。它们引用第四段内容而不复制正文。 |
| `allowedSurfaceChanges` | 允许的形式修改，0–6 项且不重复；`[]` 表示没有本章额外授予的形式自由，不等于允许任意改写。 |
| `locks` | 本次适用的全部语义限制，ID 唯一；不得裁剪。某方面未列出不表示可以修改，因为计划自身及全局禁止仍有效。 |
| `forbidUnplannedSemanticItems` | 固定 `true`；禁止增加计划以外的断言、问题、指控、承诺、撤回或证据来源。 |
| `preserveEveryDeliveredPrefix` | 固定 `true`；任何已送达的完整气泡前缀不得因缺少后续气泡而反转原意、丢失限制条件或形成额外披露。它不要求首个气泡完成整个计划。 |
| `deceptionPolicy` | 唯一值 `plan-only`：仅允许执行计划已明确批准的伪装与误导内容；不是对任何角色说真话的要求，也不是任意编造许可。 |
| `commitmentPolicy` | 唯一值 `plan-only`：仅可表达计划已批准的承诺及其完整条件；不能把暂缓变成以后必做。 |
| `ExpressionSemanticLock.id` | 本契约内唯一限制 ID，供核对结果定位。 |
| `semanticItemId` | 被限制的计划语义项 ID；`null` 表示针对整组表达的新内容禁止，不表示找不到原项。 |
| `aspect` | 被保护的语义方面，逐值含义见下表。 |
| `requirement` | `preserve` 保持已选语义项的该方面，此时 ID 不得为 `null`；`forbid-addition` 禁止在该方面增加新内容，可作用于单项或全组。 |

| `SurfaceChange` 值 | 允许的形式变化 |
|---|---|
| `lexical-choice` | 更换等义词，不改变量词、确信度与语用动作。 |
| `sentence-split` | 拆分完整语义单元，条件、否定、引用不能与其作用对象分离。 |
| `address-form` | 对同一对象改用允许的称呼，不增减对象。 |
| `punctuation` | 改变不影响语义边界的标点。 |
| `neutral-filler` | 添加不承载断言的少量语气词；“当然”“我保证”“肯定”不属于中性填充。 |
| `within-item-order` | 调整同一语义项内部等义语序，不能重排计划动作或制造先后因果。 |

| `SemanticAspect` 值 | 必须保持或禁止新增的内容 |
|---|---|
| `speech-act` | 陈述、追问、拒答、承诺、撤回等言语行为；反问也是有作用的行为，不能由人设自行添加。 |
| `speaker` | 原始说话人或动作承担者。 |
| `target` | 命题和行动涉及的座位、角色或其他对象。 |
| `predicate` | 对对象究竟声称了什么关系或结果。 |
| `polarity` | 肯定与否定；不得删除“不”“没有”等反转词。 |
| `quantity` | 数量、范围及“至少”“之一”“全部”等量词。 |
| `time` | 信息发生、承诺履行或动作适用的时间范围。 |
| `condition` | “如果”“除非”等条件及其作用域。 |
| `certainty` | 猜测、倾向、确定等认识强度；语气强势不能增加该强度。 |
| `attribution` | 亲历、转述、引语与原始来源的归属。 |
| `audience` | 被允许获知这项内容的受众范围。 |
| `commitment` | 承诺对象、动作、期限、条件和是否已作出承诺。 |
| `retraction` | 撤回指向的具体旧声明及撤回范围，不能顺带撤回其他话。 |
| `mechanics` | 所声称机制的触发、选人者、数量、结果形状与例外。 |
| `evidence-status` | 正式送达、玩家主张、推断、假设或竞争解释的性质；不能把未核实主张说成已证事实。 |

### 7.9 独立保真结果

```ts
type FidelityVerdict = 'pass' | 'fail' | 'inconclusive';
interface ExpressionFidelityResult {
  id: EntityId;
  snapshot: SnapshotRef;
  planId: EntityId;
  contractId: EntityId;
  utteranceId: EntityId;
  coverage: 'complete' | 'partial';
  verdict: FidelityVerdict;
  checks: FidelityCheck[];
}
interface FidelityCheck {
  id: EntityId;
  target: FidelityTarget;
  verdict: FidelityVerdict;
  occurrences: UtteranceOccurrence[];
  explanation: string | null;
}
type FidelityTarget =
  | { kind: 'required-item'; semanticItemId: EntityId }
  | { kind: 'lock'; lockId: EntityId }
  | { kind: 'global'; aspect: 'no-additions' | 'audience' | 'mechanics' | 'prefix-integrity' };
interface UtteranceOccurrence { bubbleIndex: number; span: TextSpan | null; }
```

| 接口.字段 | 含义、范围与空值 |
|---|---|
| `ExpressionFidelityResult.id` | 本次核对结果 ID，不是发言 ID。 |
| `snapshot` | 与被核对表达相同的快照；不能用事后新信息指责当时表达违背未知事实。 |
| `planId` / `contractId` | 精确关联所执行计划及 7.8 契约；两者均非空。 |
| `utteranceId` | 第八章的一份具体表达输出 ID；首答与修改后的文本必须可区分，不能让一个结果模糊指向多个版本。 |
| `coverage` | `complete` 已对全部必需语义项、全部锁和四个全局方面给出结论；`partial` 尚未覆盖完整。 |
| `verdict` | 整份表达的判定，枚举含义如下；存在明确失败项时为 `fail`，无明确失败但有未判定项或覆盖不完整时为 `inconclusive`，完整覆盖且全部通过才为 `pass`。 |
| `checks` | 至少一项核对记录；ID 唯一。缺失项不是通过，不能用 `[]` 表示无需验证。 |
| `FidelityCheck.id` | 本结果内唯一核对项 ID。 |
| `target` | 被核对的语义项、锁或全局性质；分支字段详见下表。 |
| `FidelityTarget.kind` | `required-item` 必须实现的语义项；`lock` 某条语义保持锁；`global` 整份输出的整体性质。不同分支只能使用各自定义的标识字段 |
| `verdict` | 此核对项的结论；不能仅因缺少匹配原话就自动认定语义失败。 |
| `occurrences` | 与结论相关的输出位置，0 项表示未定位到对应文字，不表示已经通过。 |
| `explanation` | 非通过时必须为非空说明；通过时可为 `null`。说明只描述差异，不生成新的策略。 |
| `UtteranceOccurrence.bubbleIndex` | 从 0 开始的气泡下标，必须小于该表达实际气泡数；沉默输出不存在合法下标。 |
| `span` | 气泡内的文本范围，单位与半开区间约定沿用第二章；`null` 表示整条气泡，而非位置未知。 |

| 分支或枚举 | 字段和值的含义 |
|---|---|
| `required-item` | `semanticItemId` 指契约中一个必须实现的语义项；检查它是否按既定含义表达。 |
| `lock` | `lockId` 指契约的一项明确限制；检查保留或禁止新增的要求。 |
| `global` | `aspect` 指整份输出的一个整体要求，不带语义项或锁 ID。 |
| `no-additions` | 是否出现计划外语义内容，包括新增反问、承诺与虚构证据。 |
| `audience` | 内容是否超出当前受众获得授权的披露范围。 |
| `mechanics` | 表达是否符合计划引用的机制事实及例外。 |
| `prefix-integrity` | 每个完整气泡前缀是否仍保持原意与披露边界。 |
| `pass` | 在所述覆盖范围内符合要求，不代表策略优劣或命题真实。 |
| `fail` | 存在明确违背，应有可定位的内容或明确缺项说明。 |
| `inconclusive` | 当前资料或语义判定不足以确认通过或失败；不等价于容许输出。 |

该结果可以作为独立的核对输出，与第八章模型输出按 ID 关联；是否来自模型不改变其字段含义。表达者在自己的回答里宣称“我已保真”不构成此独立结果，结果也不改变已经选定的计划。

### 7.10 同计划的不同表达

设计划 `plan-17` 已批准两个语义项：`item-delay` 为“本次暂缓公开身份”，`item-ask` 为“询问4号昨夜读数”，没有未来公开承诺。第五段只引用这些 ID。

| 形式组合 | 合乎同一计划的文本 |
|---|---|
| 短句、少铺垫 | “身份先不报。4号，昨晚的读数呢？” |
| 口语、平缓 | “我这会儿先不报。4号，你说说昨晚的读数吧。” |
| 正式、明确称呼 | “我暂缓公开身份。请4号说明昨晚的读数。” |

“明天一定报”新增了承诺；“你肯定是假的”新增了判断；“你凭什么逼我”新增了反问和指控。三者都不能由强势人设、受压情绪或熟悉关系授权。若第四段批准了符合机制的假跳，第五段应保持该计划，而不是因温和、坦率或紧张的表现擅自揭露真实身份。


## 8 请求上下文 模型输入视图与输出契约

### 8.1 五段逻辑容器

```ts
interface FiveSegmentPrompt {
  snapshot: SnapshotRef;
  segment1: RulesSegment;
  segment2: KnowledgeSegment;
  segment3: CognitionSegment;
  segment4: StrategySegment | null;
  segment5: PersonaSegment | null;
}
```

| 字段 | 含义与边界 |
|---|---|
| `snapshot` | 五段共用的认知主体、观察版本和规则版本；各段的当前快照必须与此相同。`StrategyPlan.basedOn` 等明确标记为历史依据的引用可以更早，计划当前适用性仍对应本快照 |
| `segment1` | 剧本与规则逻辑内容 |
| `segment2` | 完整的正式认知信息；对两个模型都不通过裁剪事实缩减 |
| `segment3` | 对话与认知状态的完整逻辑内容；其本次可见子集由具体输入视图明确 |
| `segment4` | 当前策略内容；尚无正式身份或阵营、还不能确定目标的非决策快照中可为 `null`，不得虚构阵营来补齐 |
| `segment5` | 当前计划对应的表达内容；尚无选定计划或本次无表达任务时为 `null`，不以假计划ID填充 |

这个容器说明五段的归属，不要求将整份容器作为每一次出站消息。第一段无论位于独立的系统消息还是逻辑对象中，同一次请求只具有一份语义内容。第8.3与8.4节是互相区分的消费者视图，不与本容器重复拼接。

### 8.2 任务机会与合法动作菜单

```ts
type TaskKind = 'public-speech' | 'private-speech' | 'nomination' | 'vote' | 'ability' | 'choice' | 'confirmation';

interface PromptTask {
  id: EntityId;
  kind: TaskKind;
  audience: Audience;
  reason: string;
  at: GameTime;
  remainingTimeMs: number | null;
  triggeringSourceIds: SourceId[];
  allowedCitationSourceIds: SourceId[];
  actionMenu: ActionMenu | null;
}

interface ActionMenu {
  id: EntityId;
  options: ActionMenuOption[];
  minSelections: number;
  maxSelections: number;
  orderMatters: boolean;
  allowPass: boolean;
}

interface ActionMenuOption {
  id: EntityId;
  label: string;
  actionKind: OwnActionRecord['kind'];
  values: NamedValue[];
  ruleIds: EntityId[];
}
```

| 字段或类型 | 含义与边界 |
|---|---|
| `TaskKind` | `public-speech` 公聊机会；`private-speech` 私聊机会；`nomination` 提名选择；`vote` 当前表决；`ability` 技能选择；`choice` 其他规则选项；`confirmation` 确认提示 |
| `PromptTask.id` | 本次机会的唯一标识，不是计划ID；同一计划可以适用于多个机会 |
| `kind` | 本次要完成的任务类别，限制答案类型 |
| `audience` | 任务的实际目标受众；私有动作通常为 `self`，公共发言为 `public`，私聊为明确参与席位 |
| `reason` | 获得本次机会的可读缘由，如某席点名追问；它不是必须接受的事实判断 |
| `at` | 机会在当前快照中的游戏时点 |
| `remainingTimeMs` | 该快照时点剩余的毫秒数，非负整数；`null` 表示本次没有给定限时，0表示已无剩余时间，不表示无限时间 |
| `triggeringSourceIds` | 引起机会的已知来源，零项表示机会由规则时机产生、没有具体话语来源 |
| `allowedCitationSourceIds` | 本次模型可引用的来源白名单，均必须在本次来源内容或其明确引用闭包中出现；白名单不授予公开披露许可 |
| `actionMenu` | 当前规则允许的动作选项；纯发言机会为 `null`。它不等于策略候选集合 |
| `ActionMenu.id` | 此次菜单身份，防止把其他时机的选择交到当前机会 |
| `options` | 当前提供的具体选项。空数组仅在允许放弃或零选择时具有合法答案 |
| `minSelections / maxSelections` | 非负整数选择数量界限，`min <= max <= options.length`；要求单选时两者都是1 |
| `orderMatters` | 多选答案顺序是否有规则意义；为真时不能将答案擅自排序 |
| `allowPass` | 是否允许明确放弃此机会；放弃使用独立的答案分支，不等于漏答或返回零个必选项 |
| `ActionMenuOption.id` | 选项唯一标识；输出选择此ID，不自由生成另一个座位或动作 |
| `label` | 给模型阅读的选项说明 |
| `actionKind` | 与第二段动作种类一致；各枚举值语义见第4.4节 |
| `values` | 该选项绑定的座位、能力、布尔选择或其他规则参数；例如当前投票的赞成与反对是不同菜单选项 |
| `ruleIds` | 该选项相关的规则依据；没有额外角色机制依据时可为空 |

策略中的“改变票向”不创造“在当前表决投给另一个人”的菜单权限。规则资格属于菜单和第一段；候选是否值得执行属于第四段。

### 8.3 选择者输入视图

```ts
interface SelectorPrompt {
  snapshot: SnapshotRef;
  segment1: RulesSegment;
  segment2: KnowledgeSegment;
  segment3: SelectorCognitionView;
  segment4: StrategySegment;
  segment5: null;
  task: PromptTask;
  contract: SelectionOutputContract;
}

interface SelectorCognitionView {
  board: CognitionBoard;
  records: SpeechRecord[];
  propositions: CognitionProposition[];
  assertions: PlayerAssertion[];
  retractions: RetractionLink[];
  commitments: SpeechCommitment[];
  evidenceGraph: CognitionEvidenceGraph;
  hypothesisSets: HypothesisSet[];
  predicates: CognitionPredicateResult[];
  unknowns: CognitionUnknown[];
  sources: PromptSourceExcerpt[];
  coverage: ViewCollectionCoverage[];
}

interface PromptSourceExcerpt {
  sourceId: SourceId;
  speaker: Seat | null;
  audience: Audience;
  stamp: ObservationStamp;
  form: 'verbatim' | 'normalized';
  text: string;
  span: TextSpan | null;
  verbatimReasons: VerbatimReason[];
}

interface ViewCollectionCoverage {
  collection: string;
  scope: string;
  available: number;
  included: number;
  omitted: number;
}

interface SelectionOutputContract {
  allowedCandidateIds: EntityId[];
  allowImprovised: boolean;
  allowRejectAll: boolean;
  tieBreakIntentIds: EntityId[];
  allowedRevisionQueries: PredicateRef[];
}
```

| 字段 | 含义与边界 |
|---|---|
| `SelectorPrompt.snapshot` | 本次选择的依据版本 |
| `segment1 / segment2` | 规则及本席完整正式事实；包括选项涉及角色的结果形状 |
| `segment3` | 本次选择所需的结构化认知信息；不含完整原始聊天流 |
| `segment4` | 当前目标、意图、候选与已有计划等选择上下文；内部策略资产只通过本次引用出现 |
| `segment5` | 固定 `null`，选择者不接收人设与情绪表达指令 |
| `task` | 选择所服务的具体机会与合法菜单，未授权动作不能成为可执行方案 |
| `contract` | 选择者自己的输出边界；不是发言字数、气泡格式等表达契约 |
| `SelectorCognitionView.board` | 当前局面与可能性，不含幕后真相 |
| `records / retractions` | 当前主张、承诺与来源关系所引用的言语记录及撤回关系；保留归属、极性、条件和撤回对象 |
| `propositions / assertions` | 本次相关的命题及各人的主张，仍保留“说过”与“为真”的区别 |
| `commitments` | 对本次选择有约束意义的活跃或相关历史承诺 |
| `evidenceGraph` | 本次相关的来源锚点、同源分组、支持反对与不兼容关系；不能把多个转述压成看似独立的证据 |
| `hypothesisSets` | 本次需要比较的竞争解释组；不能只给最高分解释而暗示其他解释不存在 |
| `predicates` | 本次候选所引用谓词的答案及其确定性属性 |
| `unknowns` | 可影响选择的未知、歧义与解释缺口 |
| `sources` | 理解候选和未解析问题所必需的有限出处片段；不是旁路传入完整聊天流。已在第二段完整出现的正式事实仅引用ID，不重复复制正文 |
| `coverage` | 本视图每个列表的范围与省略计数；数组本身没有列出的对象不能因此被视为不存在 |
| `PromptSourceExcerpt.sourceId` | 原始消息或正式来源ID；片段不成为新的独立来源 |
| `speaker` | 玩家来源的说话人；正式系统来源为 `null` |
| `audience / stamp` | 来源原有的受众与观察时间，不改为当前任务受众或当前生成时间 |
| `form` | `verbatim` 为逐字内容；`normalized` 为保留语义的程序表述。需核对措辞或尚未可靠转写时必须为前者 |
| `text` | 实际展示的片段；不得把第三段的推断冒充原话 |
| `span` | 逐字片段在原文的位置；逐字全文或归一表述时为 `null`。归一表述不伪造原文范围 |
| `verbatimReasons` | 第5章的强制逐字原因；为空时无额外强制原因。非空时必须 `form=verbatim`、`span=null` 并保留整条原文，不能裁掉承诺条件、否定或后续限定。此规则同样约束表达者视图 |
| `ViewCollectionCoverage.collection` | 本输入接口中确切的集合字段路径，例如 `segment3.hypothesisSets` |
| `scope` | 计数针对的范围，如“与本次提名相关的解释组”，不能含糊写成整个世界 |
| `available` | 本快照该范围内已掌握的条目总数，非负整数；不是未知真相数量 |
| `included / omitted` | 本次列出的数量与已掌握但未展开的数量，均非负且相加等于 `available`；省略不能隐藏一个假设组内声明的未覆盖空间 |
| `SelectionOutputContract.allowedCandidateIds` | 可直接选中的候选白名单，对应第四段本次候选 |
| `allowImprovised` | 是否允许提出候选外方案；允许时也不扩大机制、受众与行动权限 |
| `allowRejectAll` | 是否允许明确认为所有候选都不合适；拒绝不会自动变成沉默计划 |
| `tieBreakIntentIds` | 只允许在这些已并列的意图中取舍；无并列时为空 |
| `allowedRevisionQueries` | 允许提出修正意见的信念查询，名称和绑定参数均须对应；不包含已发生事实或机制合法性查询 |

本视图的当前判断引用必须可在本次输入中解析：主张引用的记录、承诺引用的命题、解释引用的来源、图中被展示的节点均有对应对象或第二段已有来源。历史索引ID可以仅用于身份追溯，但不能作为当前选择依据而不附其必要内容。某个被用作论据的强制逐字来源不得只留下ID；其完整原文必须在 `sources` 中出现一次。

### 8.4 表达者输入视图

```ts
interface ExpressionPrompt {
  snapshot: SnapshotRef;
  segment1: RulesSegment;
  segment2: KnowledgeSegment;
  segment3: ExpressionCognitionView;
  segment4: ExecutionPlanView;
  segment5: PersonaSegment | null;
  task: PromptTask;
  contract: ExpressionOutputContract;
}

interface ExpressionCognitionView {
  factConstraints: ExpressionFactConstraint[];
  disclosures: AudienceDisclosure[];
  commitments: SpeechCommitment[];
  dialogue: PromptSourceExcerpt[];
  references: ExpressionSemanticReferences;
  coverage: ViewCollectionCoverage[];
}

interface ExpressionSemanticReferences {
  records: SpeechRecord[];
  propositions: CognitionProposition[];
  assertions: PlayerAssertion[];
  retractions: RetractionLink[];
  sourceAnchors: EvidenceSourceAnchor[];
  originGroups: EvidenceOriginGroup[];
}

interface ExpressionFactConstraint {
  id: EntityId;
  topic: 'prior-speech' | 'prior-action' | 'received-information' | 'audience-knowledge' | 'mechanic';
  statement: string;
  evidence: EvidenceRef[];
  ruleIds: EntityId[];
}

interface ExecutionPlanView {
  planId: EntityId;
  intentId: EntityId;
  audience: Audience;
  answerKind: 'speech' | 'action' | 'pass' | 'silent';
  brief: SemanticExecutionBrief | null;
  gameAction: PlannedGameAction | null;
}

interface ExpressionOutputContract {
  allowedAnswers: ('speech' | 'action' | 'pass' | 'silent')[];
  audience: Audience;
  speechLimits: SpeechLimits | null;
  actionMenuId: EntityId | null;
  canReportConflict: true;
}

interface SpeechLimits {
  minBubbles: number;
  maxBubbles: number;
  maxCharsPerBubble: number;
  maxTotalChars: number;
}
```

| 字段 | 含义与边界 |
|---|---|
| `ExpressionPrompt.snapshot` | 计划和表达约束共同对应的本席快照 |
| `segment1 / segment2` | 规则与完整正式事实；拥有私有事实不等于允许在发言中披露 |
| `segment3` | 对话出处、披露历史和确定事实约束，不含可疑度、威胁评分或完整竞争解释 |
| `segment4` | 选定计划的执行内容，不含待选方案和收益比较 |
| `segment5` | 发言时为与该计划ID相同的人设与允许表现的情绪；纯游戏动作、放弃或沉默时为 `null`，不存在虚构的发言人设任务 |
| `task` | 当前受众、机会与合法动作；本次输出不能擅自更换频道 |
| `contract` | 实际输出类型、气泡长度与冲突报告边界 |
| `ExpressionCognitionView.factConstraints` | 本次必须顾及的已发生事实和机制约束；“4号曾自称X”不表示“4号实际是X” |
| `disclosures` | 本席已向哪些受众实际披露过什么，不把未发送计划算作披露 |
| `commitments` | 本次必须保持或由计划明确处理的承诺，不包含可信度评分 |
| `dialogue` | 本次必须回应或核对的有限对话，原话与归一呈现二选一；同一来源不因多个引用重复呈现 |
| `references` | 本次承诺、披露和事实约束所需的语义引用闭包；只携带已说过什么及其出处，不带当前可信度、竞争解释或价值评估 |
| `coverage` | 列表的任务范围与省略情况，规则同第8.3节 |
| `ExpressionSemanticReferences.records` | 被本次主张、承诺或撤回引用的记录，不能出现无法解释的悬空 `recordIds` |
| `propositions` | 被本次承诺与披露引用的命题，包括条件和复合命题；表示命题内容，不声称它为真 |
| `assertions / retractions` | 本次引用的主张身份与撤回关系，不包含对其可信程度的新推断 |
| `sourceAnchors` | 上述记录对应的可见原始来源身份、受众与时间 |
| `originGroups` | 本次相关的同源或来源未决关系，不提供他人隐藏私聊的来源身份 |
| `ExpressionFactConstraint.id` | 此次表达约束的标识 |
| `topic` | `prior-speech` 曾说过的话；`prior-action` 已做操作；`received-information` 正式收到的信息；`audience-knowledge` 已知受众接触过的内容；`mechanic` 规则机制 |
| `statement` | 约束的可读内容；不包含“某席大概率邪恶”等推断 |
| `evidence` | 局内事实的可见出处；纯机制约束可为空 |
| `ruleIds` | 机制约束的规则出处；纯历史事实可为空。`evidence` 与 `ruleIds` 不得同时为空 |
| `ExecutionPlanView.planId` | 已选计划的标识；不能引用已失去适用性的计划 |
| `intentId` | 本次计划服务的主意图ID，仅用于语义归属，不授权表达者重选意图 |
| `audience` | 当前计划已批准的表达受众，与任务和输出契约相同 |
| `answerKind` | 计划选定的答案类型。表达者不能因人设偏好把发言改成沉默或另选动作；无法完成时使用冲突分支 |
| `brief` | 第6章的具体语义内容及披露、承诺边界；`answerKind=speech` 时必填，其他分支为 `null` |
| `gameAction` | 第6章已选定且绑定当前菜单的规则动作；`action` 或 `pass` 时必填，其他分支为 `null`。它不是让表达者重新选择的菜单 |
| `ExpressionOutputContract.allowedAnswers` | 本次允许的答案分支，至少一项；不包含的分支不能作为自由降级选项 |
| `audience` | 本次输出的唯一获准受众 |
| `speechLimits` | 允许发言时的数量与长度界限；不允许发言时为 `null` |
| `actionMenuId` | 允许动作或放弃时对应的任务菜单ID；纯发言任务为 `null` |
| `canReportConflict` | 固定 `true`，表达者可以明确报告计划不能被忠实表达，但不能自行换计划 |
| `SpeechLimits.minBubbles / maxBubbles` | 非负整数气泡数量界限；使用 `speech` 分支时至少一条，且 `min <= max` |
| `maxCharsPerBubble` | 单条气泡的最大 Unicode 码点数，正整数，标点和空格计入；与证据片段的 UTF-16 偏移单位不同 |
| `maxTotalChars` | 全部气泡码点数之和的上限，正整数；不是模型token额度 |

事实约束只携带事实，不意味着计划只能表达已证事实。计划可以批准怀疑、试探或游戏中的假跳，但必须明确其断言内容与认识强度；这些内容属于 `brief`，不能冒充 `factConstraints`。

`references` 对本次承诺、披露和事实约束形成内容闭包；相关原始来源在第二段或 `dialogue` 中可读，强制逐字来源必须全文出现。它不能借引用闭包带入未选假设、可疑度或当前策略评分。

当前任务至多对应计划中一个 `PlannedGameAction`，其 `menuId` 必须等于 `task.actionMenu.id`；同一当前菜单不能同时绑定多个动作条目。`skip=true` 对应 `answerKind=pass`，`skip=false` 对应 `answerKind=action`。最终动作答案的菜单ID和选项序列必须与这个已选动作相同，顺序无关的菜单仅可作不改变集合的排列。表达者不能从菜单重新挑一个看起来更合适的动作。

### 8.5 选择输出与判断修正意见

```ts
interface SelectorResponse {
  snapshot: SnapshotRef;
  taskId: EntityId;
  planId: EntityId | null;
  selection: StrategySelection;
  execution: ExecutionPlanView | null;
}
```

| 字段 | 含义与边界 |
|---|---|
| `SelectorResponse.snapshot` | 本次选择基于哪个认知快照；不能将旧快照意见称作当前判断 |
| `taskId` | 本次选择服务的具体 `PromptTask.id`，包括拒绝结果也必须填写；相同快照或相同计划不代表相同任务 |
| `planId` | 本次提出或继续的计划标识；拒绝全部候选且无有效计划时为 `null`。一个提案ID不表示计划已经对外执行 |
| `selection` | 第6章选择结果：选择候选、提出候选外方案或明确拒绝；输出中不能把尚未选择的占位状态当成完成结果 |
| `execution` | 与选择一致且仅适用于 `taskId` 的当前执行内容，`planId` 与外层相同；拒绝或尚不能确立可执行内容时为 `null`。发言分支的 `brief` 为结构化简报；纯动作分支绑定本次菜单 |

软判断修正采用 `StrategySelection` 中的 `SoftJudgmentRevision`，不再设置第二套补丁字段。修正的 `query` 必须属于 `allowedRevisionQueries`，同一快照下只能修改信念解释，不能修改原始事实。修正意见不是“公开指控”的授权；对外表达怀疑仍须由简报批准内容、强度与受众。

### 8.6 表达输出与无法表达分支

```ts
type ExpressionResponse =
  | { status: 'ready'; id: EntityId; snapshot: SnapshotRef; taskId: EntityId; planId: EntityId; answer: PlayerAnswer }
  | { status: 'cannot-express'; id: EntityId; snapshot: SnapshotRef; taskId: EntityId; planId: EntityId; conflict: ExpressionConflict };

type PlayerAnswer =
  | { kind: 'speech'; audience: Audience; bubbles: SpeechBubble[] }
  | { kind: 'action'; menuId: EntityId; optionIds: EntityId[] }
  | { kind: 'pass'; menuId: EntityId }
  | { kind: 'silent'; reason: string };

interface SpeechBubble {
  id: EntityId;
  body: string;
  semanticItemIds: EntityId[];
}

interface ExpressionConflict {
  kind: 'mechanics' | 'audience' | 'contradictory-content' | 'missing-information' | 'output-limit' | 'task-mismatch';
  semanticItemIds: EntityId[];
  constraintIds: EntityId[];
  evidence: EvidenceRef[];
  explanation: string;
}
```

| 字段或分支 | 含义与边界 |
|---|---|
| `ExpressionResponse.status` | `ready` 已形成一个符合当前任务类型的候选答案；`cannot-express` 无法忠实表达当前计划。`ready` 不等于已发送或已通过独立核对 |
| `id` | 这份具体输出的唯一ID，与 `ExpressionFidelityResult.utteranceId` 对应；不同版本文本使用不同ID |
| `snapshot / taskId / planId` | 精确关联认知快照、机会与计划；不能用新任务标识包装旧内容 |
| `answer` | 仅 `ready` 分支存在，内容类型必须被输出契约允许 |
| `conflict` | 仅 `cannot-express` 分支存在，说明冲突，不提供未经批准的替代台词 |
| `PlayerAnswer.kind = speech` | 发言答案；`audience` 与任务一致，`bubbles` 为至少一条按实际表达顺序排列的完整气泡 |
| `PlayerAnswer.kind = action` | 规则动作答案；`menuId` 必须为当前菜单，`optionIds` 为已提供选项的ID，无重复并满足数量与顺序约束 |
| `PlayerAnswer.kind = pass` | 明确放弃当前菜单机会；仅 `allowPass = true` 时可用，不冒充一次成功行动 |
| `PlayerAnswer.kind = silent` | 明确选择不发言；`reason` 是仅供内部理解的说明，不向其他玩家发布。仅当前计划和契约都允许沉默时成立 |
| `SpeechBubble.id` | 当前输出中气泡的唯一身份，不是已经存在的聊天来源ID |
| `SpeechBubble.body` | 非空、可独立送达的玩家发言正文；不含内部评分、计划标识或调试字段 |
| `SpeechBubble.semanticItemIds` | 此气泡试图实现的计划语义项ID，仅用于内部对应；模型自报对应不构成保真证明 |
| `ExpressionConflict.kind` | `mechanics` 机制不成立；`audience` 披露越界；`contradictory-content` 内容互相冲突；`missing-information` 缺少必要内容；`output-limit` 无法在限制内完整表达；`task-mismatch` 计划与当前机会不匹配 |
| `semanticItemIds` | 涉及的计划语义项；整份计划冲突时可以为空，但说明必须明确范围 |
| `constraintIds` | 发生冲突的已知约束ID，包括语义保持锁、事实约束等；无法定位现有约束时为空，不编造ID |
| `evidence` | 解释冲突所需的可见出处；纯字数或契约冲突可为空 |
| `explanation` | 冲突的具体含义与缺失内容；不能偷偷替换策略、强化指控或增加承诺 |

### 8.7 合并调用的契约边界

```ts
interface CombinedPrompt {
  snapshot: SnapshotRef;
  segment1: RulesSegment;
  segment2: KnowledgeSegment;
  segment3: SelectorCognitionView;
  segment4: StrategySegment;
  segment5: CombinedExpressionProfile | null;
  task: PromptTask;
  selectionContract: SelectionOutputContract;
  expressionContract: ExpressionOutputContract;
}

interface CombinedExpressionProfile {
  profile: PersonaProfile;
  emotion: PermittedEmotion;
  allowedSurfaceChanges: SurfaceChange[];
  forbidUnplannedSemanticItems: true;
}

interface CombinedResponse {
  selection: SelectorResponse;
  expression: ExpressionResponse | null;
}

interface CombinedExecutionRecord {
  response: CombinedResponse;
  fidelityContract: ExpressionFidelityContract | null;
  fidelityResult: ExpressionFidelityResult | null;
}
```

| 字段 | 含义与边界 |
|---|---|
| `CombinedPrompt.snapshot / segment1 / segment2 / segment3 / segment4 / task` | 与选择者视图同义；这是权威架构省档的单次调用输入，不增加新的认知层 |
| `segment5` | 发言任务中尚未绑定已选计划的人设表达资料；纯动作、选择或确认任务为 `null`。其存在不授权人设参与目标与意图修改 |
| `selectionContract / expressionContract` | 两种输出各自的边界，不以一个笼统输出格式混淆职责 |
| `CombinedExpressionProfile.profile` | 当前席位的稳定表达资产；仅涉及本次可能使用的简短人设内容，不包含策略偏好 |
| `emotion` | 当前允许表现的情绪；尚无已批准原因语义项时，`reasonPolicy` 为 `unspoken`，原因ID为空。合并输入不预填依赖已选计划对象的 `InteractionContext`，搭话对象以最终简报为准 |
| `allowedSurfaceChanges` | 本次允许的形式自由，枚举含义见第7章；未批准的内容变化始终禁止 |
| `forbidUnplannedSemanticItems` | 固定为 `true`；发言必须对应同一结果中明确选定的语义简报 |
| `CombinedResponse.selection` | 本次选择结果，含拟用计划ID及当前执行内容，仍须完整表达选中的内容与边界 |
| `expression` | 与本次选择一致的表达结果；拒绝全部候选而无有效计划时为 `null`，不能用未经选择的默认台词填充 |
| `CombinedExecutionRecord.response` | 合并调用的实际选择与表达结果；两者的 `taskId`、快照及非空计划ID必须一致 |
| `fidelityContract` | 与该次发言计划绑定的完整保真契约，包含具体必需语义项和锁；其内容来自已选语义要求，不能由表达者自行减省。纯动作或没有发言结果时为 `null` |
| `fidelityResult` | 独立保真结果；尚未形成结果或没有发言时为 `null`。非空时其 `contractId`、`planId` 与此处契约一致，`utteranceId` 对应本次表达输出ID |

合并视图会让一次模型调用同时看到认知判断与表达资料；它不具备两个独立模型输入之间的信息隔离性质。五段语义责任与输出保真要求保持不变，不能把“同一次调用”解释为表达可以自行改变选择。


## 9 贯穿示例与跨字段语义

### 9.1 同一个局面中的不同数据性质

设本席为3号，当前为第二天。4号先说“昨晚读数是0”，随后说“刚才口误，昨晚是1”；2号又转述了4号先前的“0”。以下只说明记录性质，不设定4号真实身份或读数真值。

| 对象 | 示例标识与内容 | 含义 |
|---|---|---|
| 早期原话 | `chat-public-41`：4号说读数0 | 一次实际发言来源 |
| 改口原话 | `chat-public-44`：4号将0改成1 | 新来源，包含撤回旧说法和新声明 |
| 转述原话 | `chat-public-45`：2号转述先前的0 | 新的转述行为，原始读数说法仍来源于41 |
| 旧主张 | `assertion-41` | 当前公共受众状态为已撤回，但曾经说过的历史保留 |
| 新主张 | `assertion-44` | 本人当前维持的读数1；不因“当前维持”就成为已证事实 |
| 同源关系 | 45转述41 | 不能将41和45当成两个独立读数证据 |
| 待解释问题 | `hs-reading-change` | 这次改口应如何解释，以及还缺什么材料 |

第二段不记录这三句聊天。若本席还有一条正式送达的信息，它仍在第二段完整保留；第三段通过来源ID引用其与这些主张的关系。

### 9.2 一个完整的竞争解释组对象

以下 JSON 是一个完整 `HypothesisSet` 实例；引用的原文ID对应上表。其字段含义全部由第5章定义。

```json
{
  "id": "hs-reading-change",
  "question": "4号对同一夜读数的改口应如何解释",
  "scope": [{ "kind": "seat", "seat": 4 }],
  "alternatives": [
    {
      "id": "h-slip",
      "label": "这次变化包含对先前口误的纠正",
      "status": "live",
      "assumptions": [
        {
          "id": "a-slip",
          "propositionId": null,
          "statement": "4号所说的口误原因可能成立",
          "status": "assumed",
          "evidence": [
            { "sourceId": "chat-public-44", "span": null, "relation": "context" }
          ]
        }
      ],
      "roleConstraints": [],
      "supportingEvidence": [],
      "opposingEvidence": [],
      "predictions": [],
      "fit": null,
      "limitation": "目前只有本人对改口原因的解释，没有独立核实材料"
    },
    {
      "id": "h-adaptation",
      "label": "这次变化包含有意调整说法",
      "status": "live",
      "assumptions": [
        {
          "id": "a-adaptation",
          "propositionId": null,
          "statement": "4号可能在调整自己希望维持的读数故事",
          "status": "assumed",
          "evidence": [
            { "sourceId": "chat-public-41", "span": null, "relation": "context" },
            { "sourceId": "chat-public-44", "span": null, "relation": "context" }
          ]
        }
      ],
      "roleConstraints": [],
      "supportingEvidence": [],
      "opposingEvidence": [],
      "predictions": [],
      "fit": null,
      "limitation": "说法变化本身不足以证明欺骗，也不直接确定阵营"
    }
  ],
  "relationship": "overlapping",
  "coverage": "open",
  "preferredHypothesisId": null,
  "gaps": [
    {
      "id": "gap-original-reading",
      "question": "4号当时收到的完整读数与对应时间是什么",
      "unexplainedEvidence": [
        { "sourceId": "chat-public-41", "span": null, "relation": "context" },
        { "sourceId": "chat-public-44", "span": null, "relation": "context" }
      ],
      "relatedHypothesisIds": ["h-slip", "h-adaptation"],
      "effect": "premise-unresolved"
    }
  ]
}
```

两个解释都标为存续，不意味着二者已被证明。`overlapping` 保留“纠正一处口误，同时调整其他说法”的可能；`open` 表示还有未列出的解释空间。`fit=null` 表示尚无适配评价，不等于两者各50%。空的角色约束表示这些解释尚未排除任何具体角色。

### 9.3 同一计划在第四与第五段中的对应

本次选择的意图是获取能够区分解释的信息，同时暂不公开本席身份。它可以形成一个包含 `delay` 与 `press-wording` 的候选。

| 结构位置 | 此例中的内容 | 不包含什么 |
|---|---|---|
| `IntentAssessment.kind` | `gather-info` | 不预先判定4号在说谎 |
| `BoundTactic.arguments` | 追问对象4号、相关改口来源、所问读数时间 | 不让表达者自行换成另一对象 |
| `CandidatePrediction.explanationId` | 分别引用 `h-slip` 与 `h-adaptation` | 不把两个解释合并成一个预测真相 |
| `SemanticExecutionBrief.acts` | `act-delay` 暂缓身份披露；`act-ask` 请求4号说明第一夜完整读数 | 不包含“4号就是邪恶”等新判断 |
| `PlannedSemanticAct.content` | 前者使用 `withholds-role(speaker=3)`；后者使用 `requests-reading(from=4)` 并以 `refersToTime` 指定第一夜 | 不把提问写成已收到对方回答 |
| `minimumActIds` | `act-delay`、`act-ask` | 不允许只留下追问而丢失计划要求的暂缓表态 |
| `ExpressionFidelityContract.requiredSemanticItemIds` | 同样的两个语义项ID | 不重新复制或改写它们的内容 |
| `PermittedEmotion.kind` | 可以为 `pressed` | 受压不授权新增反问、指控或未来承诺 |

一个符合这份计划的表达是：“身份先不报。4号，把第一夜收到的完整读数说一下。”另一种形式可以是：“我暂缓公开身份。请4号说明第一夜的完整读数。”两者服务同一内容，句式与语气可以不同。

“我明天肯定报”“4号已经露馅了”分别新增承诺和结论，即使符合某个人设的口吻，也不属于这份计划。

### 9.4 来源 计划与实际发言的不同身份

| 标识 | 所指对象 | 是否代表已经发生 |
|---|---|---|
| `candidateId` | 可比较方案 | 否 |
| `planId` | 当前明确采用或提出的私有计划 | 表示计划决定，不表示外部动作已执行 |
| `PlannedSemanticAct.id` | 计划允许表达的一个语义项；第五段称为 `semanticItemId` | 否 |
| `ExpressionResponse.id` | 一份具体生成结果；保真结果称其为 `utteranceId` | 仅代表生成了这一版文本 |
| `SpeechBubble.id` | 生成结果中的具体气泡 | 不代表已送达 |
| `CognitionMessage.sourceId` | 本席实际收到的聊天来源 | 是，确认该消息被本席观察到 |
| `DisclosureEvent.sourceId` | 已实际送达并构成披露的来源 | 是，但不证明听众相信了内容 |

判断修正可以改变对4号的解释与评价，不能改写41的原文或抹掉44的改口。计划中的撤回也不能在尚未送达时被当成其他受众已经知道的撤回。

### 9.5 整份数据的语义不变量

1. 同一次请求的五段、任务和约束属于同一席位和观察快照；旧计划的历史依据可以更早，但其当前适用性必须属于当前快照。
2. 第二段的正式送达事实与第三段的主张真值分开；事实来源、解释来源与候选预测不能互相替代。
3. 未知、冲突、未覆盖与被省略均有显式含义，不通过空数组、零分或默认 `false` 隐藏。
4. 第三段保留竞争解释，第四段按解释分别记录预期收益和代价；偏好某解释不等于获得删除其他解释的权限。
5. 选择者不通过人设决定事实或目标；表达者不通过语气改变对象、数量、否定、条件、确信程度与承诺。
6. 所有被展示的来源均在本席可见范围内；来源可见、可引用、可向本次受众披露是三种不同的授权含义。
7. 允许有策略目的的假跳与误导，也保留明确的历史与承诺成本；不能通过改写账本来让欺骗“变成真事”。
8. 计划、预测和草稿不计作外部事实；同源转述不增加独立证据数，实际送达也不等于说服成功。
