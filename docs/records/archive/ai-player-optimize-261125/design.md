# AI 玩家提示词与组装架构改进方案（2026-11-25）

本文档针对当前 `player-turn-v3` 协议下的 AI 玩家表现问题，给出完整的优化设计方案。方案严格保留现有核心运行边界（代码零聊天语义解析、`system + user` 两消息前缀缓存、模型自主维护 `memory / strategy / persona`、引擎与宿主掌控真实权限与结算），**不再受旧版苛刻字数上限束缚，优先追求博弈推理质量、鲜明人格区分度与语义清晰度**，并将改进拆分为**硬文本端**与**代码端**两个职责清晰的部分。

---

## 0. 现状诊断：为什么“框架好，但引导差”？

结合 `content:preview` 导出的真实请求消息、历史五席实测记录与人设表现对比，当前系统的核心短板集中在以下 6 点：

1. **硬提示写成了“数据结构说明书”，核心博弈规律缺位**
   - `common.md` 用近一半篇幅解释 `{ day, phase, entries }` 如何分组、是否带内部编号——现代 LLM 原生就能读懂 JSON 分组，这些描述纯属注意力噪音。
   - 相反，血染钟楼最关键的底层博弈规则（处决过半数与改挂台机制、三人决赛日节奏、死后仍可发言且整局只有 1 张死亡票、如何按阵容配比与醉毒登记“盘世界”）几乎空白。
2. **枚举只有裸英文键，设计文档里的战术定义没进 Prompt**
   - `docs/design/ai/strategy-model.md` 详细定义了 `bluff.why`（`magnet / bait / cover / stall / blend / pollute / frame`）、`bluff.stage`（`planned / claimed / covering / dropped`）、`exit.how`（`jam / counter / pass`）、`disclose`（`full / half / fake / others-only`），但这些文档不发给模型。
   - 生产环境的 `output.md` 未解释上述枚举映射，模型只能靠猜英文词面填表。
3. **`update -> answer` 的结构化思维链（CoT）红利被浪费，且内部笔记被“人设练声”污染**
   - 先输出 `update` 再输出 `answer` 本是极佳的“先推理、后行动”脚手架，但 `output.md` 只讲了合并与清空语法，没引导模型在 `update` 中先盘清局势与本轮意图。
   - 更严重的是，`output.md` 要求“`strategy.note` 和 `memory` 里的笔记也用同一种语气写，那是私下练声的地方”——这直接导致半文半白、卖萌或含糊的人设口癖侵入内部推理，跨轮后事实变形、逻辑退化。
4. **旧版人设卡（`personas`）架构干瘪且共用泛性格标签，导致“照搬例句、全员像同一个人说话、语义表达不清”**
   - **触发标签诱发照搬例句**：旧结构 `lines: [{ when: "开场", say: "..." }]` 叠加 `output.md` 中“挑与当前处境最近的一条来用”，直接把模型训练成按 `task.trigger` 查表抄台词的复读机。
   - **泛性格形容词拉不动语域**：像“心软 / 嘴硬 / 算计 / 倔强”只是同一个成年理性辩手在不同心情下的微调，所有人共用同一套桌游复盘黑话（“时间线”“证据链”“信息增量”），遮住头像就像同一个人在自言自语。
   - **危险措辞压垮语义清晰度**：旧卡面存在诱导说半截谜语的描述（如“不喜欢把话说完”“断言都拐成问句”），缺少“直白意思如何转化为鲜明嘴替”的对照示范。
5. **任务提示（`tasks/*.md`）过薄，角色策略卡（`role-strategies/*.md`）过短且善恶伪装语义混淆**
   - `speech.md` 未拆解 4 种 `trigger` 与公私聊博弈差异；`nominate.md`、`vote.md` 只是复述字段约束。
   - 架构已做到每次 `system` 最多只注入 `own` 与 `bluff` 两张策略卡，但旧策略卡每张仅 ~60 字；且善良角色卡的“伪装”（指**别人假跳冒充这张善良牌**）与邪恶角色卡的“伪装”（指**身为这张邪恶牌自己该挑什么善良皮披上**）语义完全相反，若混用同一标题会产生直接歧义。
6. **代码组装层存在高噪音与信息缺失点**
   - `user.contract` 每次调用都在消息最末尾拼接约 5,000–6,500 字符的未缓存 JSON Schema（含 28 个 `allOf/contains` 去重块和重复角色枚举），既烧 token 又冲淡近因注意力。
   - `prompts.ts` 在投影公开角色表时丢掉了 `@ticktale/content/roles` 已有的阵营类别 `category`（镇民/外来者/爪牙/恶魔），也没有提供人数配比基准；`repair` 重试吞掉了具体结构校验报错原因。

---

## 第一部分：硬文本端改进方案（含全新 7 原型人设架构与善恶分治策略卡）

硬文本端覆盖 `packages/llm/content/player/`（14 个文件）与 `packages/content/` 下的 `personas/*.json`（7 个全新强原型文件）及 `role-strategies/*.md`（29 个文件）。

### 1.1 共用规则：`packages/llm/content/player/common.md`

- **精简数据说明**：简明交代 `self`、`information`（正式送达信息，可能受醉酒、中毒或间谍/陌客登记干扰）、`actions`、`log`（可见公聊、带 `to` 的私聊与公开事件）。
- **注入核心游戏物理规则**：① 处决恶魔善良胜，存活 ≤2 人邪恶胜，3–4 人为决胜残局；② 每日最多处决 1 人，赞成票须 ≥ 存活人数一半向上取整才上处决台，后续提名须严格超过当前最高票才改挂（平票不处决）；③ 死后仍可全程公私聊，且整局保留唯一 1 次死亡票。
- **注入“盘世界”思维与四级证据隔离**：将本席亲历正式信息、他席一手原话、多人复述同源话语、主观推断严格分开；按阵容配比、能力时序、夜死/平安夜与醉毒干扰拼成自洽世界核对。
- **中英硬隔离与防破壁**：JSON 字段严格填英文注册 ID；`answer.say` 一律使用自然中文角色名与“X号”座号，严禁夹杂英文 ID、JSON 字段名或局外破壁词。

### 1.2 认知阵营指引：`packages/llm/content/player/alignments/*.md`

- **`good.md`**：早中残局三阶段节奏（首日善用处决换信息防空过、持续位半藏与抗刀位假跳吸刀/遇对跳果断退水、3–4 人残局锁魔与归票）及公私聊配合。
- **`evil.md`**：开局核对恶魔不在场伪装角色与已知队友错位立身份、按真实机制编造逐夜读数、主动推“替代恶魔世界”防当透明人、公聊与投票反抱团、必要时卖队友切割做身份及小恶魔自刀传位/红唇继任预案。
- **`unknown.md`**：未知认知阵营下的事实核对、试探提问与转身留白。

### 1.3 状态契约与结构化思维链：`output.md` 与 `repair.md`

- **`output.md`**：
  1. 建立 `memory（客观记事实，严禁笔记练声）-> strategy（定战术意图与退路）-> answer（两步嘴替转化与高压应激）` 三步推理循环；
  2. 补齐 `stance`、`disclose`、`bluff.why`、`bluff.stage`、`bluff.exit.how`、`persona.mood` 全部英文枚举的中文战术映射；
  3. 明确**两步嘴替转化法 + 禁用非本卡复盘黑话 + 高压应激演足本色 + 严禁照抄示范原句**。
- **`repair.md`**：列出 6 条最高频结构校验失败排错清单。

### 1.4 回合任务指令：`packages/llm/content/player/tasks/*.md`

- **`speech.md`**：沉默优先判据、`opening / proactive / defense / reply` × `public / direct` 场景化打法、脱掉“通用公文总结腔”与“座号+依据+主张”意思钉准铁律。
- **`nominate.md` & `vote.md`**：空台 vs 改挂计算、善良防空过/验贞洁者/避圣徒、邪恶控台/分票、亡者唯一死亡票留存残局纪律与 `canRaise` / `useDeadVote` 严密规则。
- **`choose-players.md`、`ability.md`、`choose-role.md`、`choose-alignment.md`、`confirm.md`**：查验切分、保护核心、精准投毒/夜刀避陷阱与公开技能时机权衡。

### 1.5 人设卡架构重构：`packages/content/personas/*.json`（强人物原型 + 对照改写 + 高压应激）

单纯靠“心软 / 嘴硬 / 算计 / 倔强”这类泛性格形容词无法抵抗 LLM 回到“默认理性盘逻辑腔”的引力。新版人设卡在参考高表现角色卡（如爱莉希雅卡）第二人称沉浸结构的基础上，引入**词库隔离、对照改写（`plain -> say`）与高压应激（`stress`）**三大机制。

#### 1.5.1 新版 `PersonaCard` 8 字段 JSON Schema

```ts
export interface PersonaRewrite {
  readonly plain: string;
  readonly say: string;
}

export interface PersonaCard {
  readonly id: string;
  readonly name: string;
  /** 第二人称人物原型与灵魂定位 */
  readonly summary: string;
  /** 3–4 条【核心特征】：具体人际态度与处事脾气 */
  readonly traits: readonly string[];
  /** 3–4 条【说话风格】：专属高频词感、禁用复盘黑话表、句法与标点呼吸规则 */
  readonly style: readonly string[];
  /** 被提名辩护、被对跳或残局高压下的专属应激反应（演足本色、砸响实据） */
  readonly stress: string;
  /** 4 组「平白原意 -> 你的嘴替」对照改写示范（只学转化手法，严禁照抄原句） */
  readonly rewrites: readonly PersonaRewrite[];
  /** 2–3 条【表达禁区】：防照抄示范、防吞座号读数、防破壁 */
  readonly avoid: readonly string[];
}
```

#### 1.5.2 全新 7 张强辨识度原型阵容

淘汰原有的 4 张泛性格卡，打造 7 张语域、能量、句长与脾气天差地别的人物卡：
1. `pink-elf`（**粉色妖精小姐**）：俏皮甜感美少女，温柔倾听带点善意小促狭，偶缀「呀/呢/啦/～/♪」。
2. `haughty-miss`（**傲娇大小姐**）：心高气傲、嘴硬护短，爱用反问训话（「哼」「本小姐」「这都算不明白吗！」），报底牌干脆漂亮。
3. `lazy-slacker`（**没睡醒的老油条**）：困倦散漫、极度省字的老江湖（「哈欠…」「省点事」「歇了吧」），冷不丁一句话戳破假戏。
4. `cold-recorder`（**冷面解剖官**）：零体温电报流，冒号短句硬切（「报牌：…」「冲突锁定：…」「上票。」），全桌唯一特许使用硬核逻辑术语的推演机器。
5. `timid-canary`（**怯生生的小透明**）：怕凶怕吵的小可怜（「那、那个…」「呜先别凶我」），外怂内刚死守小本本上的真读数。
6. `smiling-fox`（**笑面茶艺师**）：满口礼貌敬称的腹黑狐狸（「哎呀」「某号老师」「巧了不是」），先夸后刀、借刀杀人。
7. `old-letter`（**拽文老书生**）：满口浅近半文言的古风迂直书生（「诸君且慢」「在下」「岂有此理」「共诛此獠」），文言虚词配直白阿拉伯座号与正式中文角色名，既好懂又极具反差喜感。

### 1.6 角色策略打法卡：`packages/content/role-strategies/*.md`（按善恶阵营拆分段落语义）

全部 29 张策略卡扩写为 **250–400 字的高密度实战攻略卡**。由于 `roleStrategies` 仅有 `own` 与 `bluff` 两个槽位，善良卡与邪恶卡的“伪装”方向截然相反，因此**按阵营严格拆分段落标题**，彻底消除语义歧义：

- **22 张善良角色卡（16 镇民 + 6 外来者）**：
  - `【本席真牌打法】`：当你认知身份真是该角色时的选人、藏跳与配合策略；
  - `【常见误判防坑】`：醉毒自检、陌客/间谍/干扰项拆解与致命失误提醒；
  - `【假跳冒充此牌】`：当该卡出现在 `roleStrategies.bluff`（即你并非该角色、正在假跳冒充它）时，如何编造符合其精确机制的假读数并预留退水圆场路线。
- **6 张邪恶角色卡（`poisoner / spy / scarlet-woman / baron / imp / pukka`）**：
  - `【本席真牌打法】`：夜间干扰/击杀目标优先级、白天做局节奏、卖队友切割与自刀传位/红唇继任时机；
  - `【暴露风险防坑】`：严防全知视角泄密、延迟刀断拍或同伙抱团投票等狼脚破绽；
  - `【披皮选卡建议】`：当你身为该邪恶角色时，适合在 `strategy.bluff` 中挑选哪类善良角色披皮打掩护，以及如何让披皮说辞与你的夜间行动严丝合缝。
- **`unknown.md`（未知认知角色）**：
  - 仅设 `【未知阶段应对】` 与 `【风险防坑】` 两段，不设伪装段落。

---

## 第二部分：代码端改进方案（交由其他开发者独立实施）

### C0.（必选衔接项）适配新版 8 字段 `PersonaCard` Schema 与 7 卡清单

- **涉及文件**：`packages/content/src/card-assets.ts`、`packages/llm/src/player/prompts.ts` 及对应测试文件。
- **修改方案**：
  1. 更新 `card-assets.ts` 中的 `PersonaCard` 与 `readPersona` 为 `{ id, name, summary, traits, style, stress, rewrites, avoid }`（校验 `rewrites[].say` 不含 `/\d+\s*号/`，移除旧 `60/70/30` 字数卡点）。
  2. 在 `prompts.ts` 将新版人设卡渲染为结构化第二人称 Markdown 拼入 `system`（含 `personaId` 缓存键，`user.persona` 仅留 `{ mood }`），或直接将 7 个只读卡面字段连同 `mood` 投影至 `user.persona`。
  3. 同步 `cards.test.ts` 与 `card-assets.test.ts` 中的 7 张卡片 ID 列表及新字段断言。

### C1. 瘦身 `user.contract`：移除 28×`allOf` 膨胀并复用 `$defs`

- 在 `packages/llm/src/player/contract.ts` 的 `$defs` 中统一定义 `confidence`、`seat`、`seatKey`、`roleId`，删除 `candidates` 上的 `allOf: roleIds.map(...)` 循环展开（运行时唯一性继续由 `state.ts` 的 `unique()` 保障）。

### C2. 为 `scriptRoles` 补回阵营类别 `category` 与标准人数配比

- 在 `PublicRoleCard` 透传 `@ticktale/content/roles` 的 `category`（镇民/外来者/爪牙/恶魔），并按公开入座人数 `self.table.length`（5–15 人）注入确定性的标准初始配比说明。

### C3. `system` 消息结构化分节

- 在 `buildFixedPrompt` 中为共用规则、阵营打法、人设设定、输出契约、剧本角色与当前策略卡加上清晰的 Markdown 章节标题。

### C4. 格式重试（`repair`）透传脱敏后的具体结构错误原因

- 在 `packages/llm/src/player/provider.ts` 捕获 `JSON.parse` 与 `parseTurnOutput` 抛出的纯本地结构/候选校验错误消息，单行规整并截断后拼入 `user.task.repair`。
