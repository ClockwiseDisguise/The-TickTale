# AI 行动卡与说书人裁决体系架构设计（design）

## 1. 背景与现状根因

目前项目的 AI 提示词体系是围绕**白天圆桌发言**建立的，而**玩家角色行动**（夜间选人、白天主动技能、选角色/选阵营）与**说书人裁决**尚未形成独立的推理引导架构，导致对局中频繁出现不合理操作（如恶魔刀爪牙、投毒者毒队友、占卜师查自己、说书人假信息一眼穿帮或偏爱第一个候选等）。

核心根因集中在四个层面：

1. **发言与行动强耦合、指令密度极度失衡**：
   - 玩家 `speech` 拥有 ~1400 字的场景化指引（`speech.md`）与大量话术规范（`common.md` / `output.md`）；
   - 角色行动只有 1–4 行泛化描述（`choose-players.md` / `ability.md`），把击杀、投毒、查验、保护、白天限次技能混为一谈，甚至没有显式写入“邪恶方不得无故杀毒已知队友”等硬红线。
2. **行动上下文噪音多、关键决策信号缺失**：
   - `buildPlayerMessages` 对发言与行动发送完全相同的 `user` 结构：行动带着无用的 `persona.style` / `rewrites` / `avoid` / `maxBubbles`，而 `candidates` 只是裸数字数组 `[1, 2, 3, ...]`，未直接标注谁是自己、谁已死亡、谁是已知队友、谁此前已选过。
3. **写长笔记崩 JSON + 灾难性兜底**：
   - 行动任务沿用完整 `update.memory.notebook` schema，实测约 40% 行动请求因重写长笔记触发 JSON 语法错误；一旦 `repair` 也失败，`room-ai-actions.ts` 的 `defaultAnswer` 直接返回 `candidates.slice(0, min)`（盲选 1 号位），直接酿成“恶魔刀 1 号爪牙 / 占卜师查自己”的事故。
4. **说书人提示词硬编码且缺少场景与局势引导**：
   - 说书人全套原则硬编码在 `packages/llm/src/storyteller/prompts/system.ts` 一段抽象文本中，未按裁决题型（三伪装、醉毒假信息、登记、红鲱鱼、替死传位、疯狂）拆分导演准则，上下文也缺少直观的“局势天平摘要”。

---

## 2. 顶层架构：三轨并列 + 共享缓存底座

本架构确立三条平级并列的决策轨道：**玩家发言轨（`player/speech`）**、**玩家行动轨（`player/action`）**与**说书人裁决轨（`storyteller`）**。

```mermaid
flowchart TD
  subgraph Player["玩家提示词体系（有限视角 · 严格认知隔离）"]
    PS["System 共享底座 (保 ~75% Prompt Cache)\nshared/common.md + alignments/*.md + scriptRoles"]
    PS --> SP["发言轨 user (player/speech)\nspeech/output.md + speech/guide.md\n+ persona完整风格 + role-strategies/<role>.md"]
    PS --> AC["行动轨 user (player/action)\naction/output.md + action/common-rules.md + action/<task>.md\n+ candidateHints + role-actions/<role>.md"]
  end

  subgraph ST["说书人提示词体系（独立上帝视角）"]
    SS["System 静态底座 (保 Prompt Cache)\nstoryteller/system.md"]
    SS --> SC["裁决轨 user\nbalanceSummary + scenarios/<type>.md\n+ storyteller-roles/<role>.md + 题面与契约"]
  end
```

### 关键架构设计原则
1. **保护 Prompt Cache 前缀稳定**：
   - 玩家侧 `system` 仅保留**真正跨任务共享**的静态规则、阵营目标与 `scriptRoles`；把 `speech` 与 `action` 的差异全部收敛到 `user` 层的轨道指引中。同一席位在“白天发言 ↔ 提名投票 ↔ 夜间行动”间切换时，系统前缀字节级一致，继续吃满前缀缓存折扣。
   - 说书人侧 `system.md` 保持静态不变，场景卡与角色导演卡动态拼装在 `user` 层的 `【裁决指引】` 块中。
2. **严格遵守认知隔离**：
   - 玩家行动轨的 `candidateHints` **100% 从本席已授权的 `self`、`information`、`actions` 派生**，绝不读取魔典真相。
3. **推理算力分层投放**：
   - 高频轻量决策（`vote` / `nominate`）：关 `thinking`、禁写 `notebook`、极简 JSON；
   - 低频关键决策（**玩家角色行动** + **说书人自由裁决**）：**保留适度推理**（保留 thinking 或短理由字段），同时同样**解除强制重写整段 `memory.notebook`**，兼顾智商与解析稳定性。

---

## 3. 目录结构设计

沿用仓库既有职责分工：
- `packages/llm/content/`：存放协议框架、通用轨道指引、按题型拆分的场景模板（与引擎/协议紧耦合）；
- `packages/content/`：存放与剧本角色强绑定的卡片资产（共享 `manifest.json` 角色注册校验与 `digest` 追踪）。

### 3.1 `packages/llm/content/`（通用框架：玩家双轨并列 + 说书人独立）

```text
packages/llm/content/
├── player/
│   ├── manifest.json                 # 校验 shared / speech / action 全部路径与 digest
│   ├── README.md
│   ├── shared/                       # 【共享底座】构成稳定 system 前缀
│   │   ├── common.md                 # 桌面基础规则、scriptRoles 标尺、三本硬账、中英分离底线
│   │   ├── repair.md                 # 通用格式修复指令
│   │   └── alignments/
│   │       ├── good.md               # 善良阵营获胜目标与协作总纲
│   │       ├── evil.md               # 邪恶阵营获胜目标与团队配合总纲
│   │       └── unknown.md            # 身份未明/特殊态总纲
│   ├── speech/                       # 【玩家·发言轨】
│   │   ├── output.md                 # 发言态 update(memory/strategy/mood) + say/mentions 规范
│   │   └── guide.md                  # 发言推进框架、5种时机(opening/proactive/prosecute/defense/direct)、分泡
│   └── action/                       # 【玩家·行动轨】（与 speech/ 并列）
│       ├── output.md                 # 行动态输出规范（不重写整段 notebook；简短更新 strategy.note）
│       ├── common-rules.md           # 全角色行动通用红线（队友禁误伤、生死核对、历史去重）
│       ├── nominate.md               # 提名决策指引
│       ├── vote.md                   # 投票决策指引
│       ├── choose-players.md         # 选人能力通用框架（搭配 role-actions/<role>.md）
│       ├── choose-role.md            # 选角色能力通用框架（搭配 role-actions/<role>.md）
│       ├── choose-alignment.md       # 选阵营能力通用框架
│       ├── ability.md                # 白天主动技能通用框架（搭配 role-actions/<role>.md）
│       └── confirm.md                # 确认类任务指引
│
└── storyteller/                      # 【说书人独立体系】（从 system.ts 迁出）
    ├── manifest.json                 # 独立协议版本与 digest
    ├── README.md
    ├── system.md                     # 静态系统提示（职责边界、字段语义、输出信封、总原则）
    ├── repair.md                     # 纠错提示模板
    └── scenarios/                    # 按裁决题型并列拆分（动态挂入 user）
        ├── bluffs.md                 # 恶魔三伪装组合准则
        ├── fake-info.md              # 醉/毒假信息（information / pairInformation / dreamerInformation）
        ├── registration.md           # 间谍/陌客登记裁决准则
        ├── choose-player.md          # 干扰项/红鲱鱼、替死、传位、开局指定选人准则
        ├── madness.md                # 疯狂状态处决判定准则
        └── special-info.md           # 博学者/艺术家等高自由度信息构造准则
```

### 3.2 `packages/content/`（角色级资产：发言策略、行动卡、说书人导演卡三者并列）

```text
packages/content/
├── manifest.json                     # 新增 roleActions 与 storytellerRoles 索引清单
├── personas/                         # 发言轨人设卡（保持不变）
├── knowledge/                        # 规则百科原文（保持不变）
├── role-strategies/                  # 【玩家·发言与全局打法卡】（现有 73 张：真牌发声、藏牌、披皮伪装）
│   ├── imp.md
│   ├── poisoner.md
│   └── ...
├── role-actions/                     # 【玩家·角色专属行动卡】（新增：仅覆盖有主动/选择能力的角色）
│   ├── imp.md
│   ├── poisoner.md
│   ├── fortuneteller.md
│   ├── monk.md
│   ├── slayer.md
│   └── ...
└── storyteller-roles/                # 【说书人·高自由度角色导演卡】（新增：覆盖裁决自由度高的核心角色）
    ├── imp.md
    ├── fortuneteller.md
    ├── drunk.md
    ├── recluse.md
    ├── spy.md
    ├── mayor.md
    ├── savant.md
    └── ...
```

---

## 4. 玩家行动卡（`role-actions/`）详细设计

### 4.1 卡片内容规范（四段式，高密度）

每张 `role-actions/<roleId>.md` 严格控制在 **150–250 字**，避免信息冗余拖慢推理，统一采用 4 段结构：

1. **【硬红线】**：绝对不可违反的底线禁令（直接消灭低级失误）；
2. **【目标优先级】**：按局势价值排序的首选、次选与避坑目标；
3. **【时机与特例】**：何时留手、何时破例（如自杀传位、限次技能窗口、特殊联动）；
4. **【昼夜联动】**：本次行动如何服务次日白天的逻辑推进或团队叙事。

#### 标准样例：`packages/content/role-actions/imp.md`
```markdown
【硬红线】
- 除明确执行“自杀传位”外，严禁选择 `knownTeammate`（已知爪牙队友）、已死亡座位或本席作为夜刀目标。
- 场上已无存活爪牙时，严禁选择本席自杀（否则立即判负）。

【目标优先级】
1. 已公开且威胁最高的持续信息位（占卜师、共情者、送葬者、神谕者等）或已互证铁好人；
2. 发言逻辑清晰、主导白天归票节奏的核心好人；
3. 避开公聊高调求刀的疑似士兵、守鸦人，以及当晚极可能被僧侣保护的焦点明神。

【时机与特例】
- 仅当你已被多条硬线索锁死、明日大概率被处决，且场上存在身份较干净的存活爪牙时，才考虑选择本席自杀传位。

【昼夜联动】
- 刻意保留发言混乱、正遭好人怀疑的目标活进决赛日替你背锅；夜刀落点应与白天嫁祸路线或伪装口径互相呼应。
```

#### 标准样例：`packages/content/role-actions/fortuneteller.md`
```markdown
【硬红线】
- 严禁将本席作为查验目标之一（你已知自己不是恶魔，查自己纯属浪费名额）。
- 避免重复查验已被排除或已死亡的无价值座位，除非专门用于交叉剥离宿敌干扰项。

【目标优先级】
1. 优先组合“1 名高度可疑/对跳焦点 + 1 名相对干净或未验证的活跃座位”，便于出现“有恶魔”时快速二选一拆分；
2. 出现“有恶魔”读数后，次夜拆开该对座位分别搭配已排清好人复查，以锁定真魔或识别宿敌干扰项。

【时机与特例】
- 首夜无公聊线索时，从除本席外的其他存活座位中任选两人建立初始排雷面即可。

【昼夜联动】
- 优先覆盖白天公聊最胶着的逻辑分歧点，让次日抛出的读数能直接推动归票或坐实伪装破绽。
```

### 4.2 与 `role-strategies/` 的职责边界

| 卡片资产 | 挂载轨道 | 核心职责 |
|---|---|---|
| `role-strategies/<id>.md` | `player/speech` | 真牌白天怎么聊、何时藏牌/露牌、怎么打配合、作为伪装底本时怎么披皮 |
| `role-actions/<id>.md` | `player/action` | 触发 `choosePlayers` / `chooseRole` / `chooseAlignment` / `ability` 时怎么选目标、守红线、抓时机 |

*演进原则*：一期保持 `role-strategies/` 现有内容兼容，新增 `role-actions/` 专注行动推演；待行动卡稳定后，再逐步精简 `role-strategies/` 中重复的夜间选人细则，避免两处口径冲突。

### 4.3 三剧本 `role-actions/` 精确覆盖清单

仅需为**拥有玩家主动选择/决策节点**的角色建卡（共 **40 张**），纯被动信息/被动触发角色（如洗衣妇、图书管理员、调查员、厨师、共情者、送葬者、贞洁者、士兵、镇长、圣徒、酒鬼、陌客、猩红女郎、男爵、间谍等）不建独立行动卡，万一触发特殊全局选择时自动回退 `action/choose-*.md`。

- **暗流涌动（TB · 7 张，一期优先）**：
  `imp`, `poisoner`, `fortuneteller`, `monk`, `ravenkeeper`, `slayer`, `butler`
- **黯月初升（BMR · 16 张，二期）**：
  `zombuul`, `pukka`, `shabaloth`, `po`, `godfather`, `devilsadvocate`, `assassin`, `sailor`, `chambermaid`, `exorcist`, `innkeeper`, `gambler`, `gossip`, `courtier`, `professor`, `moonchild`（另含 `lunatic` 假恶魔视角复用通用击杀引导）
- **梦殒春宵（SnV · 17 张，二期）**：
  `fanggu`, `vigormortis`, `no-dashii`, `vortox`, `witch`, `cerenovus`, `pithag`, `dreamer`, `snakecharmer`, `philosopher`, `savant`, `artist`, `juggler`, `sage`, `seamstress`, `barber`, `klutz`

### 4.4 行动轨代码级配套设计

#### A. 结构化候选标注 `candidateHints`（纯本席授权视图）
在 `packages/llm/src/player/prompts.ts`（或上游 `room-ai-context.ts`）中，针对 `choosePlayers` 与带座位选项的 `ability`，仅从本席 `self`、`information`、`actions` 派生轻量 `candidateHints` 附加到 `task` 中：

```ts
export interface ActionCandidateHint {
  readonly seat: number;
  readonly alive: boolean;
  readonly isSelf?: true;
  /** 仅当本席 information 中明确告知过同阵营队友时标记，绝不越权读取魔典 */
  readonly knownTeammate?: 'demon' | 'minion';
  /** 本席 actions 历史中曾对该座位发动能力的夜次/次数 */
  readonly priorTargetDays?: readonly number[];
}
```

#### B. 输入载荷分流与契约收敛
1. **输入分流**（`prompts.ts`）：
   - `task.kind === 'speech'`：传完整 `persona`（含 `maxBubbles`/`style`/`rewrites`/`avoid`）、`myPastStatements`、`roleStrategies`；
   - 行动任务（`nominate` / `vote` / `choosePlayers` / `chooseRole` / `chooseAlignment` / `ability`）：裁剪纯话术字段，仅保留精简 `persona`（`summary`/`traits`），挂入 `actionGuide`（通用规则 + 对应 `role-actions/<role>.md`）与 `candidateHints`。
2. **契约收敛**（`contract.ts`）：
   - 行动任务默认禁止覆写 `memory.notebook`（移除 `update.memory`），保留 `update.strategy.note`（允许简短写明 1 句行动理由或留空 `update: {}`），彻底消除写长笔记导致的 JSON 语法错误。
3. **思考模式分级**（`provider.ts`）：
   - `vote` / `nominate`：强制关闭 `thinking`、`maxTokens = 512`；
   - `choosePlayers` / `chooseRole` / `chooseAlignment` / `ability`：保留凭据配置的适度推理能力（不强制关 thinking），确保夜间关键决策质量。

#### C. 安全启发式兜底 `safeDefaultAnswer`（消灭 `candidates.slice(0, min)`）
替换 `apps/server/src/application/ai-player/runtime/room-ai-actions.ts` 中无脑选前 `min` 个候选的 `defaultAnswer`：

| 行动语义类别 | 识别依据（角色/任务） | 兜底过滤优先级 |
|---|---|---|
| **邪恶击杀/投毒** (`evil-hostile`) | `imp`/`poisoner`/`pukka`/`fanggu`/`no-dashii`/`vortox`/`vigormortis`/`zombuul`/`shabaloth`/`po`/`assassin`/`godfather`/`witch`/`cerenovus` 等 | 1. 排除 `isSelf` 与 `knownTeammate`；2. 排除已死座位；3. 从剩余候选中随机选（避免位置偏置） |
| **好人查验** (`good-investigate`) | `fortuneteller`/`dreamer`/`chambermaid`/`seamstress`/`ravenkeeper`/`sage` 等 | 1. 排除 `isSelf`；2. 优先排除已死座位与 `priorTargetDays` 含上一夜的座位；3. 随机选 |
| **保护/辅助** (`protect-assist`) | `monk`/`innkeeper`/`exorcist`/`butler`/`sailor` 等 | 1. 排除 `isSelf`（如规则允许）与已死座位；2. 优先避开上夜重复目标；3. 随机选 |
| **可选主动技能** (`optional-ability`) | `allowSkip === true` 的白天技能（猎手/造谣/艺术家等） | 兜底返回 `undefined`（放弃本次出手，绝不瞎开枪） |

---

## 5. 说书人独立体系详细设计

### 5.1 场景卡路由表（`packages/llm/content/storyteller/scenarios/`）

在 `packages/llm/src/storyteller/prompts/prompt.ts` 中，根据 `StorytellerQuestion` 自动匹配 1 张场景卡，注入 `user` 消息的 `【裁决指引】` 块（不改 `system.md`，保住缓存）：

| 场景卡文件 | 匹配条件 | 核心导演指引 |
|---|---|---|
| `bluffs.md` | `form.type === 'bluffs'` | 3 张伪装兼顾“首夜信息 + 持续/功能 + 易圆场”，避免 3 张全高难或全无存在感；结合在场角色避免瞬间撞死 |
| `fake-info.md` | `form.type` 为可编辑 `information` / `pairInformation` / `dreamerInformation` | 坚持“像真的 + 有迹可循 + 服务悬念”；优先顺着邪恶已公开口径圆场或制造合理二选一，严禁违背基础配比一眼露馅 |
| `registration.md` | `question.type === 'registerPlayer'` | 对照 `balanceSummary` 动态调节：好人推进过快时偏向制造迷雾（如陌客登邪恶），邪恶大优时偏向沿用真相给好人留突破口 |
| `choose-player.md` | `question.type === 'choosePlayer'` | 结合 `roleId` 权衡悬念与公平（红鲱鱼、镇长替死、小恶魔传位、开局指定等），不无故制造单边碾压或直接锁死恶魔 |
| `madness.md` | `form.type === 'madness'` | 严格对照 `evidence` 核查玩家公开/私聊陈述是否实质打破疯狂承诺，避免过度敏感乱杀或形同虚设 |
| `special-info.md` | `form.type === 'savantInformation'` / `'artistInformation'` | 博学者保证“一真一假”且两条均具可验证价值、不直接点破隐藏真相；艺术家准确对应事实或醉毒策略 |

### 5.2 高自由度角色导演卡（`packages/content/storyteller-roles/`）

采用简洁三段式（120–200 字）：`【裁决目标】`、`【局势天平策略】`、`【典型反例禁忌】`。

覆盖高自由度核心角色（共 **18 张**）：
- **TB（6 张，一期优先）**：`drunk`, `fortuneteller`, `recluse`, `spy`, `mayor`, `imp`
- **BMR（6 张，二期）**：`lunatic`, `pacifist`, `tinker`, `sailor`, `innkeeper`, `goon`
- **SnV（6 张，二期）**：`savant`, `artist`, `cerenovus`, `mutant`, `pithag`, `barber`

### 5.3 局势天平摘要 `balanceSummary`（代码层派生）

在 `packages/llm/src/storyteller/prompts/context.ts` 的 `buildStorytellerContext` 中自动派生，随 `context` 注入（仅 ~60 字节）：

```ts
export interface StorytellerBalanceSummary {
  readonly aliveTotal: number;
  readonly aliveGood: number;
  readonly aliveEvil: number;
  readonly demonAlive: boolean;
  readonly deadVotesRemaining: number;
  readonly day: number;
  readonly executedCount: number;
  readonly finalThreeApproaching: boolean; // aliveTotal <= 4
}
```

### 5.4 消除位置偏置与推理保障
1. **无序候选打散**：在 `projection.ts` 投影 `choosePlayer` / `chooseRole` / `bluffs` 等无序候选集时，基于 `gameId + day + roleId + seq` 做确定性伪随机打散（保证测试可复现、同时消除模型“习惯性选第 1 个”的偏置）。
2. **保留推理空间**：说书人自由裁量题频次低（固定答案题已由 `fixed-answer.ts` 零请求拦截），默认保留适度 `thinking`；对于不支持 `thinking` 的轻量模型，后续可评估在回答信封中允许可选内部 `_reason` 字段（解析校验后立即丢弃，绝不外泄）。

---

## 6. 资产加载与版本管理集成

复用 `packages/content/src/card-assets.ts` 与 `packages/llm/src/player/content.ts` 现有严格校验模式：

1. **`packages/content/manifest.json` 扩展**：
   - 新增 `roleActions: string[]`（声明已配置的玩家行动卡，启动时校验每个 ID 均属于合法注册角色且对应 `role-actions/<id>.md` 非空）；
   - 新增 `storytellerRoles: string[]`（声明已配置的说书人导演卡，校验同上）；
   - 三类卡片的哈希统一并入 `content` 的 `digest`，确保任何卡片改动都会反映在 `llm_request_records.content_digest` 中，便于 A/B 对比。
2. **`packages/llm/src/storyteller/content.ts` 新增**：
   - 仿照 `packages/llm/src/player/content.ts` 实现 `loadStorytellerPromptText()`，读取 `packages/llm/content/storyteller/manifest.json`、`system.md`、`repair.md` 与 `scenarios/*.md`，产出带 `digest` 的只读快照；
   - `STORYTELLER_SYSTEM_PROMPT` 改为从加载结果读取（保留导出兼容测试）。

---

## 7. 分期落地路线与验收标准

### 一期（框架搭通 + TB 全套 + 防呆护栏）
1. 落地 `packages/llm/content/player/` 双轨目录（`shared/`、`speech/`、`action/`）与 `packages/llm/content/storyteller/` 独立目录及加载器；
2. 落地 `packages/content/role-actions/`（TB 7 张）与 `storyteller-roles/`（TB 6 张）及 `manifest.json` 扩展；
3. 落地玩家行动轨 `candidateHints`、载荷裁剪、行动禁写 `notebook`、`safeDefaultAnswer`；
4. 落地说书人 `balanceSummary`、场景卡/角色导演卡动态挂载与无序候选打散。

### 二期（BMR + SnV 全量补齐与质量调优）
1. 补齐 BMR（16 张）与 SnV（17 张）玩家行动卡；
2. 补齐 BMR（6 张）与 SnV（6 张）说书人导演卡；
3. 结合实测日志，逐步剥离 `role-strategies/` 中与 `role-actions/` 重叠的夜间选人细则。

### 验收指标
1. **零低级误伤**：全 AI 回归对局中，恶魔无故刀爪牙、投毒者毒恶魔/队友、占卜师查自己发生率降为 **0%**；
2. **解析稳定性**：玩家 `ability` / `choosePlayers` 的 JSON 解析失败与 `repair` 率从 ~40% 降至 **< 5%**；
3. **缓存无回退**：玩家同席位跨发言/行动的 `cachedInputTokens / inputTokens` 保持 **≥ 65%**；
4. **说书人裁决质量**：在离线评估用例中，三伪装搭配合理性、醉毒假信息自洽度、陌客/间谍随局势天平调节表现显著提升，无明显首位偏置。
