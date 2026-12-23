# The TickTale · 架构设计草案

> 当前运行边界（2026-11-13）：以 [Runtime.md](../../../../guides/operations/Runtime.md) 与 [通信指南](../../../../reference/platform/CommunicationAndStorytellerDevelopment.md) 为准。只有一个服务端、RoomManager / GameSession 与协议 v8。本文保留规则设计及演进过程；涉及事件持久化、待决策重放和进程重启恢复的段落是目标约束，当前尚未实现。按座位保存插件状态仅指本局内存归属，不表示已写入持久存储。

> 当前插件契约（2026-11-13）：已完成可信插件架构清理，不提供旧查询、旧病层或直接写状态的兼容入口。取舍、具体用例及保留机制见 [TrustedPluginArchitecture.md](../../../../reference/platform/TrustedPluginArchitecture.md)。TaskLog 是历史记录，不能作为当前 API 指南。

> 配套文档：[`CharacterSkills.md`](../../../../reference/rules/CharacterSkills.md)（角色能力清单与行动顺序表）

> 白天能力契约更新（2026-12-06）：白天受理资格、次数、死亡后可用性、阶段与打断权限由 `CharacterPlugin.dayAbilities` 声明。core/room 消费通用策略，可见资源与说书人实际资源分开；当前目录、迁移范围及验收见[白天能力插件声明](../../experimental-roles-jinx-20261204/05-day-ability-decoupling-20261206.md)。本文后续历史流程应按该更新阅读。

> 本批契约更新（2026-12-06）：声明可通过通用当前被提名者窗口约束，死亡事件固定死亡身份；独立 `winClaim` 先聚合、同层善良优先，再执行 `winCondition` 约束／变换。角色与相克仍由插件声明，详见[三角色后端与完整调用链](../../experimental-roles-jinx-20261204/07-goblin-king-choirboy-backend-20261206.md)。

## 目录

1. [为什么不用单一模式](#1-为什么不用单一模式)
2. [分层总览](#2-分层总览)
3. [角色插件层](#3-角色插件层)
4. [夜晚顺序管线](#4-夜晚顺序管线)
5. [白天事件总线](#5-白天事件总线)
6. [死亡结算管道](#6-死亡结算管道)
7. [可信角色与状态效果（醉酒/中毒）](#7-可信角色与状态效果醉酒中毒)
8. [真相、显式登记与玩家输出](#8-真相显式登记与玩家输出)
9. [说书人决策点](#9-说书人决策点)
10. [一次完整回合的走查](#10-一次完整回合的走查)
11. [开放问题](#11-开放问题)

---

## 1. 为什么不用单一模式

《染·钟楼谜团》的规则有三种截然不同的"时间形状"：

| 阶段 | 时间形状 | 自然模型 |
|---|---|---|
| **夜晚** | 严格顺序（行动值 0 → 118），每个角色在自己的槽位醒来一次，做完就睡；夜晚中途角色转变且新槽位更晚时补醒一次 | 线性管线（中间件） |
| **白天** | 任何人可以在任何时候响应公开事件（提名、投票、处决、公开发言） | 事件驱动（pub/sub） |
| **死亡** | 一次死亡可能触发多个能力，也可能被多个能力阻止，需要按优先级仲裁 | 多阶段结算管道 |

如果用单一的中间件模型覆盖三者：

- 白天事件会退化成"每个能力都在每个事件上挂 middleware"，注册表爆炸；
- 死亡结算会退化成"middleware 里嵌套 middleware 表达仲裁"，可读性崩塌；
- 醉酒/中毒做成 middleware 的话，middleware 需要知道每个能力的"真输出"才能替换成假信息，耦合会渗透到拦截层。

所以架构是**分层混合**：底层是角色插件注册表，上层按时间形状分三个执行器，共享真实状态效果运行时与说书人决策。

---

## 2. 分层总览

```
┌───────────────────────────────────────────────────────────┐
│  游戏主循环 (Game Loop)                                    │
│                                                           │
│  ┌──────────┐   ┌──────────┐   ┌──────────────────────┐  │
│  │ 夜晚管线  │ → │ 白天事件  │ → │ 死亡结算管道          │  │
│  │ (Night)  │   │  (Day)   │   │ (Death Resolution)   │  │
│  └────┬─────┘   └────┬─────┘   └──────────┬───────────┘  │
│       │              │                    │              │
│       └──────────────┴────────────────────┘              │
│                      ↓                                   │
│  ┌────────────────────────────────────────────────────┐  │
│  │  角色插件注册表 (Character Plugin Registry)         │  │
│  │  ─ 洗衣妇 / 占卜师 / 小恶魔 / 士兵 / ...           │  │
│  └────────────────────────────────────────────────────┘  │
│                      ↓                                   │
│  ┌────────────────────────────────────────────────────┐  │
│  │  横切能力                                           │  │
│  │  ─ 真实状态效果（醉酒/中毒）                            │  │
│  │  ─ 说书人决策点                                     │  │
│  │  ─ 玩家/阵营/角色状态                               │  │
│  └────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────┘
```

三个执行器共享插件注册表与真实上下文工厂。可信插件直接读取真实身份与状态，显式请求登记语义，并自行决定醉毒后的效果和玩家信息（§7 / §8）。

---

## 3. 角色插件层

每个角色 = 一个插件。插件**声明**自己在什么时机被触发，**实现**触发时做什么。

```ts
interface CharacterPlugin {
  id: string;                 // "washerwoman" | "占卜师"
  team: 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'fabled' | 'traveler';
  order: number;              // 常规夜晚行动值（对应官方行动顺序表）
  firstNightOrder?: number;   // 首夜行动值（可与常规夜晚不同）

  // 声明触发时机（插件订阅哪些钩子）
  hooks: {
    onSetup?: SetupTrigger;            // 发牌时（首夜调度之前）跑一次，返回该座位送达的认知身份
    onFirstNight?: NightAction;        // 首夜
    onNight?: NightAction;             // 除首夜外的每个夜晚
    onNightResolve?: NightResolveTrigger; // 同槽独立结算
    onStatusChanged?: StatusChangedTrigger; // 效果提交后的真实状态通知
    onNightSchedule?: NightSchedulePlanner; // 每夜开跑前询问本夜额外行动
    onWillDeath?: WillDeathTrigger;    // 自己即将死亡（保护/仲裁之后才问；可提交替死，见阶段 2.5）
    onDeath?: DeathTrigger;            // 自己死亡时
    onAbilityLost?: AbilityLostTrigger; // 能力失效（死亡或换角色），收掉自己留下的持续效果
    onOtherDeath?: DeathListener;      // 别人死亡时（祖母、送葬者）
    onNomination?: NominationListener; // 白天提名事件；可返回 immediateExecution 要求宿主立即处决（处决后当天提名关闭）
    onExecution?: DayListener;         // 白天处决事件
    onPublicClaim?: DayListener;       // 白天公开声明（灵言师关键词、猎手等）
    onVoteResult?: DayListener;        // 计票结论（含 ballots / invalidated；卖花女孩在这里记账）
    onDawn?: DayListener;              // 进入白天（只对活人分发）
    onDusk?: DayListener;              // 入夜前（处决结算之后，只对活人分发）
    onStatusRegistration?: StatusRegistrationResponder; // 回答别人对自己的状态登记请求（如 Zombuul）
    onIdentityRegistration?: IdentityRegistrationResponder; // 回答别人对自己的角色/阵营查询（间谍/陌客式登记）
    winClaim?: (ctx: PluginContext, event: WinCheckEvent) => GameVerdict | null | Promise<GameVerdict | null>; // 独立胜利条件
    winCondition?: WinConditionEvaluator; // 对聚合结果约束、变换或延后
    passive?: PassiveModifier;         // 常驻修饰（士兵、茶艺师、军团式计票结算）
  };

  // 元数据：调整设置
  setup?: {
    outsiderDelta?: number | readonly number[] | 'any'; // 固定增减 / 宿主显式选择 / 任意数量
    minionDelta?: number;
    extraRoles?: string[];    // [+落难少女] [+国王]
    rules?: readonly SetupRule[]; // 特殊配比 / 阵营 / 真实座位约束
  };
}
```

### 关键约束

- **规则交互通过 ctx 完成**。执行器不硬编码具体角色规则；酒鬼等转发角色可以显式调用伪装插件，并使用宿主提供的模拟上下文。
- **可信插件直接读真相**。ctx.self / ctx.players 提供真实快照；角色文本需要登记语义时显式调用 ctx.registration。秘密只可通过经过裁剪的 choose、inform、informPlayer 与投影交付玩家。
- **能力分两类**：
  - **询问式**（占卜师得知信息、洗衣妇得知玩家）→ 挂在 `onNight` / `onFirstNight`
  - **修饰式**（士兵使恶魔能力无效、茶艺师保护邻居）→ 挂在 `passive`，由死亡结算管道等执行器询问，插件自行判断醉毒
- **发牌时定身份**（2026-11-01 拍板）：`onSetup` 在状态初始化后、首夜调度前按座位序跑一次，返回值就是该座位送达的**认知身份**（`PlayerKnownIdentity`）；不返回则用真实角色与阵营。角色分发因此不拖到首夜：认知覆盖角色（酒鬼）在这里定下伪装，宿主经 `onDealt` 拿到全部座位的身份后再进首夜。发牌时没有当晚调度表，`ctx.night` 是空操作；要按身份在每夜补插行动（酒鬼的伪装角色）写 `onNightSchedule`，由夜晚管线在动作开跑前统一询问。
- **限次能力**（食人族、哲学家、教授、刺客、灵言师…）由插件自己维护 `usesRemaining`，通过 update 写入按座位保留的局内记账。
- **插件状态按座位归属、换角色沿用**（2026-10-29 拍板）：一局内每个座位保留一份 `PluginState` 记账，换角色不重新初始化；读取走只读快照，写入经 update；旧角色应在 `onAbilityLost` 里清理持续效果及能力记账（要求幂等；已获知身份等知识可以保留）。插件本身是无状态的声明对象，注册表里共享，不存在"每名玩家的插件实例"。
- **行动顺序表是配置，不是代码**。`CharacterSkills.md` 末尾的表格可以直接编译成插件的 `order` 字段，新增角色不需要改执行器。

### 举例

```ts
// 洗衣妇：首夜得知两名玩家和一个镇民角色
export const washerwoman = defineCharacter('washerwoman', '洗衣妇', {
  team: 'townsfolk',
  firstNightOrder: 126,
  hooks: {
    onFirstNight: async (ctx) => {
      await learnTwoPlayersOneRole(ctx, {
        team: 'townsfolk',
        absentType: 'noTownsfolk',
        roleName: '洗衣妇',
      });
    },
  },
});
```

真实实现把这段流程抽成 `learnTwoPlayersOneRole`（`packages/characters/src/ability/first-night-info.ts`），洗衣妇 / 图书管理员 / 调查员共用，差异只在候选队伍与"没有该队伍"时的信息形状。角色助手构造组合表单与 schema，由通用 storyteller.decide 裁定后调用 ctx.inform 送达。`defineCharacter` 在声明处过契约校验，并登记 id ↔ 中文名目录，供 `CharacterSkills.md` 行动顺序表的镜像测试使用。

```ts
// 士兵：恶魔的负面能力对我无效
const soldier: CharacterPlugin = {
  id: 'soldier',
  team: 'townsfolk',
  hooks: {
    passive: {
      // cause 携带来源座位（sourceSeat）与标签，但不带来源的角色/阵营；
      // 角色真相直接从 ctx.self / ctx.players 读取。
      deathImmunity: (ctx, cause) => !ctx.self.status.drunk && !ctx.self.status.poisoned &&
        ctx.ability.mode === 'actual' && cause.target.seat === ctx.self.seat &&
        cause.tags.includes('demon-ability'),
    },
  },
};

// 贞洁者：首次被提名时，如果提名者是镇民，提名者立即被处决
const virgin: CharacterPlugin = {
  id: 'virgin',
  team: 'townsfolk',
  hooks: {
    onNomination: async (ctx, event) => {
      if (event.nominee.seat !== ctx.self.seat) return;
      if ((ctx.state.usesRemaining?.virgin ?? 1) <= 0) return;
      await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, virgin: 0 }; });
      if (ctx.self.status.drunk || ctx.self.status.poisoned || ctx.ability.mode === 'simulated') return;
      // 首次已消耗；清醒时按登记结果判断，间谍可能被当作镇民而触发。
      const nominator = await ctx.registration.identity(event.nominator, 'role');
      if (nominator.team === 'townsfolk') {
        // 交给宿主：走标准处决结算（execution 事件、公开死讯、胜负检查），
        // 并跳过投票。处决后当天提名关闭，白天由说书人手动 endDay 收尾。
        return { immediateExecution: event.nominator };
      }
    },
  },
};
```

### 开局校验（已实现）

开局配置只在说书人点击开始时**一次性提交**：座位表（座位 + 角色指派）与所选剧本（角色 id 列表 + 人数范围）。房间层负责预设与随机分发，core 的 `rules/setup.ts` 只做开局前的一次性校验，不对大厅里的每次配置变更做增量校验。

- **入口**：`validateSetup({ script, seats }, { registry })` 返回 `{ ok, issues, expected, actual }`，每个问题带稳定 `code`（`unknown-role` / `role-not-in-script` / `duplicate-role` / `missing-extra-role` / `player-count-out-of-range` / `team-count-mismatch` …）；`assertValidSetup` 在失败时抛 `SetupError` 并携带全部 issues，供 `start()` 直接使用。
- **目标配比**：基础表（5–15 人，DemandDesign/03 §4.2）与所有入口共享唯一规则内核；`outsiderDelta` / `minionDelta` 从镇民中增减，外来者合计下限为零，`extraRoles` 保证真实角色在场并复用既有类别名额、不足才从镇民补位。`expectedSetupComposition` 保留查询 API，仅在配比能唯一决定时返回对象；未选教父参数、任意外来者或缺乏完整指派的军团等返回 null。`validateSetup.expectedOptions` 给出完整候选，`expected` 保留唯一对象或 null 的形状；存在 issues 时不得开局。
- **角色来源**：每个座位必须指派已注册且契约有效的角色，通常不得重复，暴乱/军团按自身规则例外；角色来自剧本，或从剧本实际在场角色沿 `extraRoles` 引入（必须在场）。场外角色不能循环授权。结构入口允许未被指派的未注册剧本候选，使官方角色未全部落地时仍可先定义剧本。
- **两种边界**：`validateSetup` 保留不读取 alignment、当前拒绝旅行者/传奇开局的结构边界，`StartGameRequest` 可直接使用；可选 `outsiderChoices` 随请求提交。`validateGameSetup` 是明确选择的严格最终指派入口，检查真实初始阵营和完整注册角色表，允许旅行者不计基础人数但参与真实邻接。严格阵营检查含赏金猎人例外，不把所有角色一律按默认阵营强行对齐。
- **边界**：人数没有基础配比行时报 `unsupported-player-count`；设置调整无法产生非负、人数守恒的配比时报 `invalid-composition`，此时不再逐类型比较 `team-count-mismatch`。基础表查询返回独立副本。

---

## 4. 夜晚顺序管线

夜晚由一晚一份的 `NightScheduler` 执行。首夜读 `firstNightOrder`，后续夜读 `order`，按行动值升序、相同时按入表顺序运行。活人及声明 `actsWhileDead` 的死者可以入表；没有当夜时段、没有夜醒也没有结算钩子的角色跳过。

### 夜醒与结算独立

| 钩子 | 时机 | 上下文 |
|---|---|---|
| `onFirstNight` / `onNight` | 本角色时段，完成选择与当夜动作 | 真实 `NightContext` |
| `onNightResolve(ctx, { nightNumber, wake })` | 同一时段，夜醒完成或被跳过之后 | 重新构建的真实上下文 |
| `onNightSchedule` | 动作开跑前，按座位序询问额外行动 | 纯只读 NightScheduleView：self、players、state、ability 与 nightNumber，无写操作 |

`nightNumber = dayNumber + 1`，首夜为 1。只有结算钩子、但声明了当夜行动值的角色仍然入表。结算事件的 `wake` 为 `completed`（夜醒正常完成）、`suppressed`（被压制）或 `none`（本夜没有夜醒钩子）。

夜醒结束后，宿主重读拥有者的生死、真实角色与能力 incarnation；已经死亡且不允许死后行动、角色已换或能力已换代的旧结算作废。A→B→A 也属于新能力。结算重新构建上下文，能看到夜醒造成的最新状态。

### 动态调度

- `night.insert(action, { order })` 增加显式行动。上下文仍归插入者及插入时的角色，保持真实来源与恶魔能力标签；插入行动不会自动追加本角色结算。已过时段拒绝插入，当前时段允许插入。
- `night.suppressWake(target)` 只跳过目标待执行的本角色夜醒，保留同槽结算。显式插入行动不受影响；压制不跨夜，也不带入后来的新角色。
- 兼容接口 `night.suppress(target)` 仍移除整条待执行角色项；新角色规则应明确选用 `suppressWake`。
- `night.awaken(target)` 在真实复活后按当前角色补回尚未到达的时段，不重复排已有角色项。
- 换角色先用旧能力上下文跑 `onAbilityLost`，再改角色、推进能力 incarnation，并让调度器清旧条目、补未来的新角色时段。已经到达的时段当夜不重跑。

所有夜醒、插入行动和结算都拿真实操作。角色自行判断醉毒与 `ability.mode`，宿主不伪造击杀或病效果。夜晚结束或抛错时都会封表。

酒鬼在 `onSetup` 定伪装，通过 `onNightSchedule` 按伪装角色时段补插行动，并显式转为 `mode: 'simulated'`；其真实 `self` 仍是酒鬼。换角色时结束醉酒效果、清模拟记账，但保留已经获知的 disguise；纯只读排期捕获 `view.ability.instanceId`，执行时与当前能力核对以拒绝旧计划。重获酒鬼后在下一次计划行动恢复永久醉酒效果，伪装无夜醒钩子时也排一个 0 槽行动用于恢复。死亡不摘永久醉酒。普卡的跨夜结算见 §7。

---

## 5. 白天事件总线

白天没有严格的顺序，任何人都可能响应任何事件。用 pub/sub：

```ts
type DayEvent =
  | { type: 'nomination'; nominator: PlayerRef; nominee: PlayerRef }
  | { type: 'vote'; voter: PlayerRef; nominee: PlayerRef; inFavor: boolean }
  | { type: 'execution'; player: PlayerRef }
  | { type: 'publicClaim'; player: PlayerRef; claim: PublicClaim }
  | { type: 'dayEnd' };

interface DayBus {
  emit(event: DayEvent): Promise<void>;
  on<T extends DayEvent['type']>(
    type: T,
    handler: (event: Extract<DayEvent, { type: T }>) => Promise<void>
  ): void;
}
```

插件在 `hooks.onNomination` 等地方声明的处理器，在注册时会被自动挂到总线上。

白天到夜晚的切换顺序已拍板：**处决结算 → `onDusk`（只对还活着的角色分发）→ 进入夜晚**；`onDawn` 在夜晚结算完、进入白天时分发，同样只对活着的角色 —— 死人身上自己下的层已在 `onAbilityLost` 里清理过（见第 7 节），没有必要再被唤醒。这两个钩子和白天事件一样由宿主分发，core 不内置分发器。

这条顺序在命令面上拆成两步（2026-10-30 拍板）：`endDay` 负责处决结算、`onDusk` 与 `dusk` 检查点，完成后把 `dayState.dayEnded` 置位并停在白天；`enterNight` 才迁移阶段、公开 `dusk` 条目并跑夜。两者之间是说书人准备入夜的窗口，期间白天命令全部关闭。

联机适配器还可先发独立 `execute` 命令公布处决与胜负；该命令不结束白天、不执行黄昏钩子。随后 `endDay` 跳过已结算的处决并完成其余收尾，最后才允许 `enterNight`。白天已结束后拒绝重复 `execute`。

### 举例

```ts
// 灵言师：说出关键词的善良玩家当晚转变为邪恶
const fearmonger: CharacterPlugin = {
  id: 'fearmonger',
  team: 'minion',
  hooks: {
    onPublicClaim: async (ctx, event) => {
      // 阵营按登记结果判断：间谍可能被当作善良，陌客可能被当作邪恶
      const speaker = await ctx.registration.identity(event.player, 'alignment');
      if (event.claim.type !== 'statement') return;
      if (speaker.alignment === 'good' && event.claim.text.includes(ctx.state.keyword)) {
        await ctx.update(draft => { draft.state.markedForConversion.push(event.player); });
      }
    },
  },
};

// 猎手：每局游戏限一次，白天公开选择一名玩家，如果他是恶魔，他死亡
const slayer: CharacterPlugin = {
  id: 'slayer',
  team: 'townsfolk',
  hooks: {
    onPublicClaim: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat) return;
      if (event.claim.type !== 'roleGuess') return;
      const [guess] = event.claim.guesses;
      if (!guess) return;
      if (ctx.state.usedSlayerShot) return;
      await ctx.update(draft => { draft.state.usedSlayerShot = true; });
      if (ctx.self.status.drunk || ctx.self.status.poisoned || ctx.ability.mode === 'simulated') return;
      // 陌客可能被登记为恶魔，从而被猎手射杀
      const target = await ctx.registration.identity(guess.target, 'role');
      if (target.team === 'demon') {
        // 来源由宿主标成 ctx.self.seat；猎手不额外加标签
        await ctx.kill(guess.target);
      }
    },
  },
};
```

### 运行时语义（已实现）

2026-12-06 补充：`PublicClaim.teamGuess` 表达对座位角色类型的公开猜测，通用宿主只处理结构、审核、公开事实和插件声明配额；身份登记、成功条件与 `winClaim` 留在角色插件。`passive.suppressDeath` 约束致死效果本身，在免死与穿透仲裁之前执行；预览与实际死亡共用该收集器，插件自行声明来源标签、阶段、有效期与资格。第三方 `informAbilityPlayer` 默认不公开能力来源，只有插件显式 `{revealSource:true}` 才在私密回执填入能力角色；不改变收件人的自身唤醒统计。完整角色与相克接线见 [Alsaahir、公主与鹰身女妖实施报告](../../experimental-roles-jinx-20261204/09-alsaahir-princess-harpy-backend-20261206.md)。

白天运行时落在 `core/day/day-bus.ts`：`createDayBus(state, { registry, buildContext })` 返回一局一个的 `DayBus`，`emit(event)` 是唯一动词，另有一个结算入口 `settleVotes(draft)`。事件载荷沿用 `hooks.ts` 里插件钩子的事件形状（`NominationEvent` / `ExecutionEvent` / `PublicClaimEvent` / `VoteResultEvent`），加 `type` 判别符组成 `DayEvent` 联合；`dawn` / `dusk` 两种昼夜切换也放进同一张联合 —— 宿主在夜晚结算完、进入白天时 emit `dawn`，在处决结算完、入夜前 emit `dusk`，分发机制完全一致。

- **受众与顺序**：分发开始那一刻还活着的玩家快照，按座位序逐个询问；记录活读，被前面钩子带走的成员照常收到事件（上下文照实读出 `alive: false`）—— 与死亡管道阶段 4 同一条受众规则（他响应的事发生时他还在场，就该听到）。"只对活着的角色分发"（含 `onDawn` / `onDusk`）一律按分发开始那一刻计。角色未注册或未声明匹配钩子的成员直接跳过，不为它建上下文。
- **订阅表就是注册表**：没有独立的订阅 API —— 分发时按成员当前角色现场查表，插件在 `hooks.onNomination` 等处声明即视为订阅；草图中 `on()` 的"注册时自动挂接"由此落地为查表。总线内部不存一晚独有的状态，一局一个实例复用到终局。
- **上下文接缝**：白天、夜晚与死亡执行器共享真实上下文工厂，总线只管分发，角色自己处理醉毒。
- **公开事实随实际发生记录**（[Logging.md](../../../../reference/platform/Logging.md)）：白天总线记录 public.claim、nomination.made、execution.resolved、vote.settled；投票模块在结算时记录一条汇总 vote.cast（按指针顺序记录各座的赞成/未赞成及幽灵票消耗，界面按立场分组展示）。公开声明的猜测目标只含座位引用，不携带当前身份或状态。昼夜切换由 game-loop 记录 phase.changed；机制改票与规则来源另记 truth 裁定，公开状态仍在会话提交边界发布。
- **计票结算是静默判词**：`settleVotes(draft)` 按座位序**串行**询问声明了 `passive.voteSettlement` 的存活角色；拥有者醉毒时仍被询问，由插件决定是否产生判词。`draft.ballots` 是逐票可变的在账名单，`votes` 默认 1；插件直接改写自己关心的票数（管家把主人的缺席折算成自己的 0，负数票能力把目标改成 -1），返回 true 则整项提名作废。询问有先后：先被问的插件改过的票数，后被问的读到的是改后的值。所有人问完才由投票模块统一重算总票数 —— 总票数因此可为负、也可能突破座位数，协议记录只要求安全整数。
- **逐票权重直接改写**：结算钩子不返回权重增量，而是拿到可变 `VoteBallot[]` 就地修改 `votes`。这样"这票算 0"与"这票算 -1"是同一个动作，不需要在默认 +1 上做减法，避免"负数票"被误算成"默认票减一"（实际是从 +1 改成 -1，净变化 -2）。引擎在结算后校验每张票与总票数都是安全整数，否则抛 `VotingError`。
- **错误上抛**：钩子按座位序串行 `await`，抛错原样上抛、后面的成员不再被询问 —— 与夜晚管线同一约定，房间层当命令错误报出去。
- **公开声明入口**：`day/public-claim.ts` 的 `submitPublicClaim(state, { player, claim }, { bus })` 只做宿主侧结构校验（座位存在、声明者存活、`roleGuess` 的目标座位存在），然后 emit。core **不核对**声明角色与玩家真实角色 —— 真假声明在公开条目与事件上完全一致，只有说书人能从真实角色看出声明无效（DemandDesign/05 §3.3.2）。
- **总线只分发、不裁断**：提名是否合法、处决要不要走死亡结算、投票流程都归宿主命令层。这块已落在 `day/` 树的四个模块里：`nomination.ts`（校验 → emit 提名 → 跑投票 → 落记录）、`voting.ts`（指针计票）、`execution.ts`（处决结算）、`public-claim.ts`（公开声明入口）；它们把事实落定、emit 事件，总线忠实转发。白天控制器（`day-controller.ts`）仍归 game-loop，core 不做。

刻意未包含：`dayEnd` 事件类型（白天收尾由 game-loop 的阶段迁移承担，没有钩子消费；举手明细与计票结论已由内部 voteResult 事件及 journal 的 vote.cast/vote.settled 承载）；白天控制器（`day-controller.ts`，昼夜切换时机归 game-loop）。

### 投票流程（已实现，`voting.ts` / `execution.ts`）

线上投票采用**指针计票**，规则拍板如下，也是 `day/voting.ts` 的验收标准（与官方规则的差异均已注明）：

- **提名**：`day/nomination.ts` 的 `nominate(state, { nominator, nominee }, { bus, gateway })` 是一个命令：先校验（发起者存活；每人每天只能**发起**一次 / 只能**被提名**一次；被提名者可以是任何人——包括发起者自己与死者），再 emit `nomination`，然后当场开票，最后才把记录写进 `dayState.nominations`。投票挂起期间房间队列拒绝其他写命令，"同一时间只有一项提名" 由此结构性成立。提名的总次数上限不在这里卡 —— 何时结束提名阶段归宿主命令 / UI。`endNominations` 也不在 core 留"提名已结束"状态：上限未到之前 `nominate` 一直合法，`endNominations` 只是说书人推进白天流程的信号（2026-10-30 拍板）。**处决一旦发生，今天的提名即全部关闭**（`dayState.executedToday`，见下条），但白天不收尾：白天真正收尾仍是说书人的 `endDay` —— 结算处决、分发 `onDusk`、跑 `dusk` 检查点后置 `dayEnded`，此后白天命令关闭，等说书人用 `enterNight` 开夜。
- **指针计票**：指针从**被提名者的下一位**座位起（被提名者最后投票），按座位序顺时针扫**完整一圈**、不早停——即使赞成票已过门槛也走完全场，再统一判定。实现为**投票开始时一次性为全部有资格座位开立玩家决策点**（`kind: 'vote'`、`ownerSeat`、稳定 id `${gameId}:day${n}:n${seq}:vote:${seat}`），`DecisionGateway` 挂起、答案按 `decisionId` 旁路注入，与夜晚 `ctx.choose` 同一条等待管道。**没有弃票这个动作，也没有弃票这个状态**——座位只有"投了"与"没投"两态：正面答案只接受 `'inFavor'`，"没投"由房间层在指针到达时 `abandon` 决策点表达、core 逐座捕获为没投；超时无需任何注入。投了之后、指针转到该座位之前可**撤销**，撤销后仍可再投，指针到达前两态自由翻转、到达时定格当下状态。core 只见指针经过时定格的投票状态，不见时钟。
- **可见性：投了即时可见，指针经过定格**：指针经过前可举手、撤销和重投，实时手势属于会话状态；指针经过后不可改。结算时记录一条汇总公开 vote.cast，按指针顺序记录各座赞成、未赞成及幽灵票消耗；随后追加 vote.settled，含实际总票、门槛、平票、作废和结论。机制改票来源仅写 truth rule.applied。公开送达仍服从提交边界，完整契约见 Logging.md。
- **死人票**：死者保留投票权。每个座位**一次死亡获得一张一次性死人票**：**票被计数时消耗**——指针经过定格、票在账上才算计数，撤销发生在定格之前、未被计数不消耗（若定为"投出即消耗"，投了再撤会把死人票白烧掉，撤销对死者就没有意义）。票数落权威 `Player.votes` 记录：开局 `UNLIMITED_VOTES`（99999，活人想投就投），死亡管道落实死亡时置 1，`voting.ts` 在票被计数时扣减（哨兵不参与扣减，活人投票天然不消耗）。复活把 `votes` 翻回 `UNLIMITED_VOTES`，与 `alive` 对称翻转（§6"复活只改生死"指角色、阵营与醉毒效果），死人票的授予只发生在死亡管道一处——复活后再死重新置 1，"复活可重置"由此自动成立。指针扫过每个座位，但只为有资格者建决策点：存活玩家一律询问；死者仅当死人票未消耗（`votes > 0`）时询问，已消耗者没有投票入口，定格即"没投"。官方"终局三人群死人可投票"的特例由一次性死人票规则取代。
- **计票与门槛**：转完整一圈后统一判定——赞成票**大于或等于存活玩家数的一半（向上取整）**，且**严格多于今日此前的最高票**即通过；分母只数投票开始时还活着的玩家，死人票不改变门槛。此前最高票从 `DayState.nominations` 的 `votes` 字段取（`NominationRecord` 因此保留票数，而不只是结论）。**平票**（达到门槛但等于此前最高票）时本次记 `rejected`、并清空 `pendingExecution`——双方都不处决，后面的提名要**超过**这个平票数才能重新挂上待处决项。平票作废此前通过项时只清待处决项，不回写历史记录里的结论。
- **逐票与结论交给插件**：一圈走完后先把可变 `ballots` 交给 `passive.voteSettlement` 结算，再重算总票数、门槛与平票，落一条汇总公开 `vote.cast` 条目（没有逐票插件钩子），最后 emit `voteResult`（`onVoteResult`，携带按指针顺序的只读 `ballots` 与 `invalidated`）。结算钩子可把某张票改成 0（管家：主人没投）或 -1（负数票能力）；任一人返回 true 则整项作废，票数归零、结论记 `rejected`、`tied` 为 false。公开 journal 的 vote.settled 保存最终结论，具体改票来源及前后票数记 truth rule.applied；归零的票数进 `dayState.nominations` 后不会挡住后续提名。死人票在定格时已消耗，即使被结算改成 0 / -1 也不退还。需要"谁投过票"的角色在 `onVoteResult` 里读 `ballots` 记账；钩子抛错按总线约定上抛。
- **处决**：`day/execution.ts` 的 `settleExecution(state, { bus, deathResolver })` 读 `dayState.pendingExecution`，向死亡结算管道提交 `kill(target, { tags: ['execution'], sourceSeat: null })`，阻止与仲裁（和平主义者、魔鬼代言人）照走五阶段，所以**处决 ≠ 必然死亡**。死亡管道跑完、待处决项清空后 emit `execution`（圣徒等已在 `onDeath` / `onExecution` 记账），再为每一个真正死掉的人（含连锁）补一条公开 `life.announced { seat, alive: false }`。没有待处决项时返回 null、不 emit；"今日无人被处决"的公告归宿主命令层，`endDay` 是这条公告对应的命令时机（core 不代写公告）。**处决一旦结算就置 `dayState.executedToday`**：无论被处决者最终是否死亡，今天的提名都到此为止（包括贞洁者这类提名现场的立即处决）；白天本身不随着处决自动结束，`onDusk` / `dusk` 检查点 / `dayEnded` 仍由说书人的 `endDay` 手动推进（2026-11-12 拍板）。每天最多处决一人（官方默认）。

### 为什么不用中间件

考虑"提名"这个事件：贞洁者、恐惧之灵、维齐尔、哥布林、魔像、街头风琴手…都可能响应。如果用中间件，每个插件都要包一层 `next()`，但插件之间没有顺序依赖（贞洁者的处理和恐惧之灵的处理互不影响），强行排序只会引入人为耦合。事件总线让"谁关心谁订阅"，更自然。

---

## 6. 死亡结算管道

这是最需要小心的一层。一次"死亡意图"要经过多个阶段才能变成"实际死亡"。

```
┌──────────────────────────────────────────────────────────┐
│  死亡意图 (DeathIntent)                                   │
│  { target: PlayerRef, source: AbilityRef,                │
│    sourceSeat: number | null, tags: [...] }              │
└────────────────────────┬─────────────────────────────────┘
                         ↓
       ┌─────────────────────────────────────┐
       │ 阶段 1: 收集阻止修饰                  │
       │ ─ 士兵 (恶魔能力无效)                 │
       │ ─ 茶艺师 (邻近善良玩家)               │
       │ ─ 僧侣 (今晚选中的玩家)               │
       │ ─ 旅店老板 (今晚选中的玩家)           │
       │ ─ 弄臣 (首次死亡)                     │
       │ ─ 和平主义者 (处决的善良玩家)         │
       │ ─ 魔鬼代言人 (处决的目标)             │
       └─────────────────┬───────────────────┘
                         ↓
       ┌─────────────────────────────────────┐
       │ 阶段 2: 仲裁                          │
       │ ─ 刺客的"穿透"优先于所有阻止          │
       │ ─ 如果所有修饰都阻止 → 不死           │
       └─────────────────┬───────────────────┘
                         ↓
       ┌─────────────────────────────────────┐
       │ 阶段 2.5: 代死询问                    │
       │ ─ 只问死者自己的 onWillDeath          │
       │ ─ 已被保护时不询问（保护优先）        │
       │ ─ 镇长：选择另一个玩家死亡            │
       └─────────────────┬───────────────────┘
                         ↓
       ┌─────────────────────────────────────┐
       │ 阶段 3: 执行死亡                      │
       │ ─ 标记玩家为死亡                      │
       │ ─ 记录死亡时间（夜晚/白天/处决）      │
       └─────────────────┬───────────────────┘
                         ↓
       ┌─────────────────────────────────────┐
       │ 阶段 4: 触发"死亡时"能力              │
       │ ─ 守鸦人 (夜晚死亡时唤醒)             │
       │ ─ 贤者 (被恶魔杀死时唤醒)             │
       │ ─ 农夫 (夜晚死亡时另一个善良变农夫)   │
       │ ─ 罂粟种植者 (爪牙恶魔互相认识)       │
       │ ─ 心上人 (一名玩家开始醉酒)           │
       │ ─ 理发师 (恶魔交换角色)               │
       │ ─ 瘟疫医生 (说书人获得爪牙能力)       │
       │ ─ 祖母 (如果目标是孙子，祖母也死)     │
       │ ─ 月之子 (公开选择一名玩家)           │
       │ ─ 呆瓜 (公开选择一名玩家)             │
       │ ─ 死者的 onAbilityLost (收尾)          │
       └─────────────────┬───────────────────┘
                         ↓
       ┌─────────────────────────────────────┐
       │ 阶段 5: 连锁死亡                      │
       │ ─ 祖母跟随孙子                        │
       │ ─ 狗狂共生                            │
       │ ─ 炸弹人 (处决时大规模死亡)           │
       │ 递归回到阶段 1                        │
       └─────────────────────────────────────┘
```

`DeathIntent` 由宿主构造，携带能力引用、来源座位（`sourceSeat`，引擎/说书人直接下刀时为 `null`）与标签（如 `demon-ability`、`pierce`）。来源只给座位号，不带来源的角色/阵营——角色真相直接从 `ctx.self` / `ctx.players` 读取（§8）。士兵、茶艺师等被动免疫的规则判定仍只依据目标与标签，`sourceSeat` 只是可见的附加信息。

```ts
interface DeathResolver {
  submit(intent: DeathIntent): Promise<DeathOutcome>;
}

interface DeathOutcome {
  actuallyDied: PlayerRef[];
  preventedBy: Array<{ player: PlayerRef; plugin: string }>;
  chainTriggered: DeathIntent[];
}
```

### 运行时语义（已实现）

管道按目录规划落在 `core/death`（`death-resolver.ts` + `stages/`），五阶段（另加致死限制预检查和阶段 2.5 的代死询问）的实现语义如下：

- **致死限制预检查**：先按 `abilityPresent` 收集 `passive.suppressDeath` 的纯判词，预览与实际结算共用 `stages/collect-restriction.ts`。任一限制生效则本次致死效果不能发生，跳过普通免死、代死与落死阶段；`pierce` 不能恢复已受限制的能力致死效果。限制的阶段、来源标签、醉毒和有效期由插件声明，宿主不识别角色或读取角色私有状态。
- **阶段 1（收集阻止）**：向每一名**存活**玩家的 `passive.deathImmunity` 逐个询问，ctx 为该玩家自己的上下文，钩子从 `ctx.self` / `intent.target` / `intent.tags` / `intent.sourceSeat` / `phase` 里取判断依据——士兵判目标是自己加标签含 `demon-ability`（已落地：`packages/characters/src/townsfolk/soldier.ts`，处决与说书人下刀不挡），茶艺师判目标是受保护的邻居，僧侣（已落地：`packages/characters/src/townsfolk/monk.ts`）/旅店老板判目标是否在自己今晚经 `ctx.update` 写入私有记账 的名单里。**这是纯判词，不得有副作用**：阶段 1 询问所有存活玩家，带副作用的代死/转嫁走阶段 2.5。**保护没有中央登记表**：谁护了谁、什么时候撤销都由角色插件通过 `ctx.update` 记录，插件在 `onDawn` / `onDusk` / `onAbilityLost` 里清自己的名单；核心不存 `until`，也不在阶段切换时扫场。说书人通过插件写入的行动日志了解谁受保护。**醉毒拥有者同样被询问**：角色根据真实状态决定保护是否生效，宿主不作统一门控。询问集合在收集开始时快照：连锁死亡中途带走的玩家仍会被问到（记录是活对象，上下文照实读出 `alive: false`）。穿透意图也照常询问（见阶段 2）。
- **阶段 2（仲裁）**：`pierce` 标签（刺客式"即使因为任何原因让他不会死亡"）**使阻止无效但不跳过询问**——免疫照常被逐个询问，宿主保留统一的保护收集阶段；仲裁无视阻止结果，目标死亡，`preventedBy` 为空。穿透意图也不进阶段 2.5：代死不能取代原目标死亡，替死只会多死一人。
- **阶段 2.5（代死询问）**：阶段 2 判定死亡要落实、且意图不带 `pierce` 时，宿主只向**死者自己的**角色插件询问 `hooks.onWillDeath(ctx, intent, phase)`——"即将死亡"是死者自己的事，不广播给全场。返回 true 表示这次死亡被替代/处理掉（镇长经说书人挑替死者，再用 `ctx.kill` 提交替死意图；替死作为连锁递归走完整管道），宿主把它记进 `preventedBy`，本次原目标不死亡；返回 false 则照常落实。**保护天然优先**：阶段 2 已判 prevented 时根本不会问到这里，所以僧侣护住镇长时不会再触发代死。钩子从原 intent 读到 `sourceSeat` 与 tags；要按规则把死亡仍归因于原来源（贤者/唱诗男孩看的是"杀死你的那个恶魔"），提交替死时显式带上 `sourceSeat: intent.sourceSeat` 与 `tags: intent.tags`——来源不做隐式继承，月之子式的新起因才不会被算到当初杀他的恶魔头上。**穿透不询问**：`pierce` 是"即使因为任何原因让他不会死亡"，代死在本阶段之前就被跳过；该钩子只有说书人可见，跳过不构成玩家可观察的泄漏。**醉毒死者同样收到钩子**；镇长等角色在插件内判断是否允许代死。
- **阶段 3（执行死亡）**：死亡真值就是 `Player.alive = false`；死亡时点与原因不落状态（意图 tags 与引擎事件日志承载）。对已死玩家提交 kill 是彻底的空操作——不询问、不触发、不构建上下文，返回空 outcome；意图按座位号解析权威记录，`PlayerRef` 快照的 `alive` 字段不参与判断。
- **阶段 4（死亡触发）**：先死者的 `onDeath`，随后死者的 `onAbilityLost`（`reason: 'death'`，收掉能力留下的持续效果；永久性醉毒效果是例外——酒鬼的醉属于身份，只在换角色时解除，见 §10），再其余玩家的 `onOtherDeath`（座位序）。受众为"死亡发生时存活"的玩家快照：连锁死亡在轮到之前带走某玩家，他仍会收到通知（他响应的死亡发生时他还活着）。`DeathEvent` 携带死亡后快照 `{ seat, alive: false }`、意图 tags、`sourceSeat`（引擎/说书人直接下刀为 `null`）与死亡发生时所在的 `phase`（`'night' | 'day'`；处决与说书人白天直接下刀都是 `day`）。认知覆盖角色（酒鬼）在这一阶段把 `onDeath` / `onOtherDeath` 转给伪装插件；转发发生在 `onAbilityLost` 之前，而死亡这一路不摘酒鬼的醉酒效果（只在换角色时解除，见 §10），所以唤醒照常发生，伪装角色在显式 simulated 模式下决定信息（§7）。
- **阶段 5（连锁死亡）**：没有独立的连锁 pass。阶段 1/4 期间经 `ctx.kill` 提交的意图**当场递归**走完整管道（`kill` 返回该意图的 `DeathOutcome`，插件可读），父结算用 frame 记录直接子意图，并把子 outcome 的全部死亡拼进自己的时间线。聚合规则：`actuallyDied` 是按时间序的全量死亡（含传递连锁）；`preventedBy` 只描述本次意图自身的阻止（连锁的阻止在其各自 outcome 里）；`chainTriggered` 只列直接子意图，更深的链沿子 outcome 逐层可见。对已死玩家的连锁提交仍计入 `chainTriggered`，只是不产生死亡。

**引擎接缝**：`DeathContextBuilder`（与夜晚的 `NightContextBuilder` 同型）由引擎组装完整 `PluginContext`；其中 `ctx.kill(target, opts)` 映射为 `submit({ target, source, sourceSeat: opts.sourceSeat ?? ctx.self.seat, tags: [...宿主能力标签, ...opts.tags] })`——宿主把发起能力自身的标签（如恶魔的 `demon-ability`）和提交者座位加在意图上，插件只补额外标签；代死类能力用 `opts.sourceSeat` 显式覆盖来源。`source`（`AbilityRef`）对管道不透明，管道不读它。

### 复活（已实现）

复活**不走五阶段管道**：没有可阻止、可仲裁的阶段，也没有连锁，所以 core 只提供一次权威翻面（`core/revival/`）。`ctx.revive(target)` 按座位号现读权威记录——目标已死就把 `Player.alive` 翻回 `true`，并追加一条 truth 的 `life.changed { seat, alive: true }`；目标本来就活着则是彻底空操作（不记日志、不回调），；kill 对已死者仍记录 noChange 的死亡结算事实。`PlayerRef` 的 `alive` 快照不参与判断。

复活只改生死：角色、阵营与醉毒效果原样保留（死亡时该清的层已由施加方在 `onAbilityLost` 里清过），复活者之后可以再次死亡。唯一跟着 `alive` 一起翻转的是可用票数（§5"死人票"）：复活把 `Player.votes` 翻回 `UNLIMITED_VOTES` —— 活人票数无限，再死时由死亡管道重新置 1。谁有资格复活、目标是不是镇民这类条件由调用方插件自己判断（信任模型与 `kill` 一致）。

夜晚里宿主经 `createRevivalActions` 的 `onRevived` 回调把复活接到 `NightControl.awaken`：按复活者当前角色，把今晚尚未到达的角色动作补回行动表；时段已经过去就当晚不补，从下一晚起正常行动（第 4 节）。`onDawn` / `onDusk` 与白天事件由宿主按"分发时存活"过滤，复活者自动重新进入这些通道，core 不需要额外分发器。不新增"复活时"钩子：当前官方角色里没有依赖该触发的能力，日志与宿主宣告足以承载复活事实。

### 为什么不能是简单的 middleware

考虑这个场景：小恶魔杀了 A，A 是士兵（免疫恶魔），但 B 是刺客（今晚选了 A，"即使因为任何原因让他不会死亡"）。这时候：

- 士兵的免疫要**失效**（刺客穿透）
- 但茶艺师的邻近保护**仍然生效**？还是也失效？

规则书的答案是：刺客的能力**穿透所有阻止**，但只在刺客自己的那次死亡意图上生效。所以管道需要**按死亡意图分别结算**，而不是全局合并。

Middleware 链难以表达"每条意图独立走完全程"，管道 + 每阶段可插入策略更清晰。

### 阶段 4 的顺序

"死亡时"能力的触发顺序也需要定义。建议：

1. 先触发**死者自己的**能力（守鸦人、贤者、月之子、呆瓜）
2. 再调用死者的 `onAbilityLost`，收掉能力留下的持续效果（醉毒效果、保护、登记……）
3. 再触发**其他人的**响应能力（祖母、农夫、罂粟种植者、心上人、理发师、瘟疫医生）
4. 最后处理**连锁死亡**（递归回到阶段 1）

这个顺序保证了"死者先知道自己死了、做完死亡时能力，再结束能力、触发别人的响应"，符合规则书的叙述顺序。

---

## 7. 可信角色与状态效果（醉酒/中毒）

第一方角色插件可信持有真相。core 提供真实身份、状态、操作结果和效果事务；角色负责醉毒后的选择、信息、效果、记账与清理。宿主不包裹上下文，不伪造 `DeathOutcome`、效果 ID 或内部查询，也不因拥有者醉毒而统一跳过被动、登记或胜负钩子。

### 真实上下文与显式模拟

`ctx.self` 与 `ctx.players` 每次读取都给出最新的不可变真实快照：座位、生死、角色、队伍、阵营及 `status: { alive, drunk, poisoned }`。`ctx.ability` 含稳定 `instanceId`、本次执行的 `role` 与 `mode: 'actual' | 'simulated'`。模拟能力保持真实 self，使用显式模拟身份和独立私有记账，不靠伪装真实身份或宿主假成功。通过 `ctx.simulate(role, statePath)` 创建模拟上下文：路径相对于当前私有记账，嵌套 state/update 绑定到同一根事务；instanceId 由父能力 incarnation、角色与完整路径派生，choose、storyteller 与效果来源元数据随模拟能力重新绑定。core 不因 simulated 模式自动吞掉操作。

普通主动能力仍先完成角色要求的选择，再自行判断是否施加效果；信息角色通过 characters 内的信息助手显式生成适当信息。被动、登记、胜负钩子同样自行判断，并可保留规则要求的记账或清理。清理不是一次新的有效能力，不应因为醉毒就遗失旧效果。

### 效果身份与生命周期

`status/status-effects.ts` 定义 `EffectId`、`AbilityInstanceId` 与 `StatusEffect`。每个效果有显式 `kind: 'drunk' | 'poisoned'`、目标座位、来源 `{ instanceId, seat, role, key? }`、状态及独立暂停原因。类型不再由施加者阵营推断。

| 操作 | 语义 |
|---|---|
| `create` | 创建真实 active 效果，返回稳定 ID |
| `suspend(id, { by?, reason })` | 添加暂停原因；默认 by 为当前能力实例 |
| `resume(id, { by?, reason })` | 只移除匹配的原因；仍有其他原因就保持暂停 |
| `end(id)` | 终态 ended，之后不能恢复 |
| `purify(target, kind?)` | 在同一事务中结束目标匹配类型的 active/suspended 效果 |

暂停保留 ID、来源与记录；只有 active 效果贡献 `statusOf` 的醉毒。重叠来源互不覆盖；移除一个来源或暂停原因不能清除其他来源。换角色推进 incarnation，即使之后换回同一角色，旧效果仍指向旧能力实例，旧能力清理仍可使用原 ID。`StatusState.effects` 是必需的效果记录集合；不存在另一份基于层的状态表示。净化只能在 `ctx.update` 中调用 `draft.effects.purify`，结束暂停效果后也不会让它日后重新冒出。

### 原子更新与状态通知

`ctx.effects.get(id)` 只读真实记录。私有记账与效果更新通过同一事务提交：

```ts
await ctx.update(draft => {
  const id = draft.effects.create({ target: 3, kind: 'poisoned', key: 'example' });
  draft.state.poison = { effectId: id, target: 3 };
});
```

`ctx.state` 是递归只读的分离快照，不能通过赋值、delete 或数组 push 修改权威记账。update 的 edit 回调必须同步，不能 await，也不能嵌套 edit。回调抛错、返回 Promise 或产生非法记账时，状态与效果都不提交；提交后的对象与草稿分离，保留草稿不能继续篡改权威数据。

效果事务提交完成后才发布 `onStatusChanged(ctx, { player, before, after, changedEffects })`。它不是所有 Player 字段变更的通用事件：直接生死变化不自动触发这条通知，死亡和能力失效仍由 onDeath / onAbilityLost 等生命周期钩子处理。通知按受影响座位序、观察者座位序串行分发，使用此刻真实角色与状态；效果记录改变即使没有改变最终醉毒布尔值，也能通知。反应链有有界循环保护，循环会显式报错。

最外层 `await ctx.update(...)` 等到派生通知全部排空。在 `onStatusChanged` 内再次 `await ctx.update(...)` 时，新事务立即提交，但它的通知排队到当前观察钩子返回后分发，避免反应等待自身导致死锁。通知失败发生在提交之后，不表示已提交事务被回滚。

### 普卡：跨夜毒与延迟结算

普卡首夜先由 onNightSchedule 在 14 插入共用 learnDemonSetup，发送互认与伪装知识；该知识流程不因醉毒而消失。随后 112 执行首次施毒，后续夜在 158 行动。每次清醒选择都创建新的真实毒效果并记录 `{ effectId, target, dueNight: nightNumber + 1, settling }`；选择结束后，在同一槽的 `onNightResolve` 结算到期旧毒。

1. 首夜选择 A：A 中毒，记录保留到后续结算。
2. 外部醉毒施加给普卡：其已建立的其他目标毒以 `source-impaired` 原因暂停，记录与 ID 保留。
3. 第二夜醉着选 B：选择照常发生，B 不得到新毒，A 不死亡，旧记录不推进或删除。
4. 外部醉毒结束：恢复同一个 A 效果，A 再次中毒，但不会在恢复通知里立刻死亡。
5. 第三夜清醒选 C：先创建 C 的毒；再结算到期 A，真实死亡管道和死亡触发完成后结束 A 的旧毒。C 的新 ID 保留到下一夜，即使再次选择同一目标也不会被旧记录清理误删。

夜醒被驱魔压制时只跳过选择，旧毒仍在同槽结算。被保护而未死的旧目标也结束旧毒；已死目标安全走真实空操作；死亡触发运行时旧毒尚在。普卡死亡或换角色时由 `onAbilityLost` 结束其拥有的效果。

**自毒策略**：普卡施加给自己的毒不因自身中毒而自动暂停，避免“暂停自毒→恢复清醒→恢复自毒”的振荡。自毒仍使普卡失效，暂停其他目标的毒与后续夜间结算；恢复必须来自独立规则操作。

---

## 8. 真相、显式登记与玩家输出

可信插件看到真相，与玩家能收到什么是两条边界。内部读到真实角色不代表可以直接把内部快照发给玩家。

| 通道 | 语义 |
|---|---|
| `ctx.self` / `ctx.players` | 新鲜真实角色、阵营、生死和状态快照 |
| `ctx.registration.identity/status/candidates` | 显式请求登记语义，由被查者插件应答 |
| `choose` / `inform` / `informPlayer` / view 投影 | 玩家输出，必须显式裁剪 |

身份登记由被查者自己的 `onIdentityRegistration` 决定（如陌客、间谍），状态登记由 `onStatusRegistration` 决定（如 Zombuul）。`IdentityRegistrationEvent` / `IdentityRegistrationResponder` 和 `StatusRegistrationEvent` / `StatusRegistrationResponder` 分别表达两种应答。身份应答者拿到真实上下文与 `{ askerSeat, reading, truth }`，状态应答者使用 `{ askerSeat, truth }`；身份返回 `RegisteredIdentity { seat, role, team, alignment }`，状态返回 `PlayerStatus`。醉毒时是否登记由角色代码判断。未写应答者则透传真相。死亡不自动禁止登记。查询者醉毒也不让宿主篡改内部答案，角色在最终信息生成处处理失效。

`registration.identity(player, reading)` 必须显式指定 `reading: 'role' | 'alignment'`：role 裁定角色与队伍，alignment 裁定阵营，未读取的维度保持真相。候选筛选按所需维度分别裁定，两种裁定各自缓存。角色文本要求登记结果时，应显式调用 registration；要求真实条件时直接读真实快照。占卜师干扰项只影响其自己的判定，不变成全局登记。identity 的登记裁定按 reading 在同一上下文、同一权威版本内分别复用；私有记账事务或相关身份、状态变化后重新裁定。真实快照保持现场读取；宿主校验座位、已注册角色及说书人答案的 allowed 约束。

`registerPlayer` 裁定中，答案必须是某条 allowed 的逐维子集。role、team、alignment 独立，消费方应读取所需维度，不从登记角色重新推断队伍。

### 对外数据边界

内部 PluginPlayer 含秘密字段；玩家候选、送达的信息和投影视图不能因接口扩展而意外携带这些字段。choose 候选以 `{ seat, alive }` 等公开引用重建，信息助手显式构造 GameInformation；禁止直接展开真实快照作为信息载荷。玩家自己的已获知身份来自 onSetup/onDealt 的知识快照，不从真实 self 自动补全。

假信息由可信角色或 characters 信息助手主动请求说书人生成并校验形状，再经真实 `ctx.inform` 送达。core 记录实际送达内容；内部登记查询、真实击杀结果、效果 ID 都不作为假信息生成的替代品。

---

## 9. 说书人决策点

很多规则明确写着"由说书人决定"：

| 角色 | 说书人决策 |
|---|---|
| 将军 | 说书人认为哪个阵营更有优势 |
| 女祭司 | 说书人认为你最应该与其交流的玩家 |
| 修行者 | 两侧邪恶玩家距离相等时 |
| 涡流 | 镇民能力产生错误信息（说书人决定错误信息的内容） |
| 无神论者 | 说书人可以打破游戏规则 |
| 炸弹人 | 一分钟之后被最多玩家指着的玩家死亡 |
| 主谋 | 额外一天一夜的结算 |
| 醉毒或模拟能力的信息输出 | 角色显式请求并校验假信息；内部查询与操作保持真实，角色自行避免无效效果 |
| 间谍 / 陌客 | 每次被能力查询时，按 role/alignment 分别决定角色与队伍或阵营（被查者 `onIdentityRegistration` 决定；需要裁定就问说书人） |
| 占卜师干扰项 | 只影响占卜师插件自己的恶魔判定，不修改其他能力的登记结果 |

这些不能硬编码在插件里。插件通过 `ctx.storyteller.decide(question)` 显式让出控制权：

```ts
// 接口由 core/ports/storyteller.ts 定义，LLM 实现在 packages/llm/src/storyteller。
interface Storyteller extends StorytellerDecider {}
// 只提供通用 decide(question)；角色信息策略构造问题、表单与答案 schema。

type StorytellerQuestion<T> =
  | { type: 'choosePlayer'; prompt: string; candidates: PlayerRef[] }
  | { type: 'chooseAlignment'; prompt: string }
  | { type: 'chooseRole'; prompt: string; candidates: Role[] }
  | { type: 'registerPlayer'; prompt: string; player: PlayerRef; allowed: RegistrationOption[] }
  | { type: 'freeform'; prompt: string; schema: Schema<T> };
```

### 说书人的三种实现

- **人类**（在线模式）：说书人客户端弹出决策界面，等待人类输入
- **AI**（单机模式）：调用 LLM 生成合理决策
- **规则脚本**（教程模式）：预设答案，用于新手引导

插件不关心是哪种，只调用 `ctx.storyteller.decide(...)`。这个抽象让同一套插件代码可以在不同模式下运行。

### 决策等待与恢复

`decide()` 可能等待人类说书人数分钟，因此 `GameEngine.dispatch()` 返回 Promise：它在决策点挂起，房间的串行命令队列等待它完成。答案由 `DecisionGateway` 按 `decisionId` 旁路注入并 resolve 对应的决策，不能重新进入同一条命令队列，否则队列与决策会互相等待。旁路只负责唤醒挂起的 `dispatch()`，不直接修改游戏状态；等待期间该房间拒绝其他写命令（已拍板 2026-11-01）：房间层在命令入队前读取待决策，非空即以 `decision-pending` 拒绝，避免写命令排队到决策结束后悄悄执行。

当前待决策与对局事件都保存在内存，答案按实际采纳结果写入统一 journal。命令提交边界控制公开状态；已接受选择和实际收件允许临时送达。服务进程重启会丢失这些状态，尚无持久化待决策或确定性重放。

### 运行时语义（已实现）

等待管道落在 `core/ports/decision-gateway.ts`：`createDecisionGateway({ onOpened, onSettled })` 返回一局一个的 `DecisionGateway`，内存态登记表，没有 I/O、没有时钟、不碰 `GameState`。说书人决策（`ctx.storyteller.decide`）、玩家选择（`ctx.choose`）、投票决策点全走同一个开立形状 —— 与"投票与 `ctx.choose` 同一条等待管道"的拍板一致：

- **挂起（引擎侧）**：`open({ kind, question, ownerSeat?, id?, parse })` 登记一条决策并返回 Promise。`kind` 是决策族标签（通信层照它路由决策界面，首个取值 `'storyteller'`，投票决策点随后落地）；`ownerSeat` 标注玩家决策点归属的座位（§15 约束 9 决策以座位号为键），缺省即说书人决策；`question` 原样透传，网关不解释。挂起时刻同步触发 `onOpened` —— 房间层在这里发布内存待决策快照；回调抛错则决策点不挂起、原样上抛。
- **答案门槛**：`parse` 是注入答案的唯一关口 —— 抛错即打回（决策点保持挂起，可重新注入），返回值才 resolve 给挂起方，引擎拿到的是收窄/规范化后的答案而非原始载荷。自由格式问题直接挂 `question.schema.parse`。
- **注入（通信层）**：`answer(decisionId, answer)` 是旁路唯一入口：查无此决策（含已了结的二次注入）抛错让它刷新，合格答案 resolve 挂起的 Promise、唤醒 `dispatch()`。注入不经命令队列、不写任何状态 —— 状态由被唤醒的命令继续跑完后自己提交。
- **放弃与收场**：`abandon(id)` 让挂起方以"已放弃"拒绝——说书人路径任其上抛（命令失败、不提交事件），投票路径只捕获明确放弃并定格"没投"，网关关闭/其他错误继续上抛；超时无需注入（§5 投票拍板）；对不存在的决策幂等。`close()` 以网关关闭错误拒绝全部未决并封网关（此后 `open()` 一律抛错），对局中止时收场。
- **决策 id**：缺省由网关按开立顺序发 `dec<n>`（一局内确定）；调用方可自带稳定 id；当前登记与答案只在本进程存活，不提供重启后对账。
- **待决策清单**：`pending()` 返回开立顺序的快照；通信层照它路由、重绘决策界面与断线重连恢复，并按 `ownerSeat` 与决策族做查看者鉴权裁剪 —— `question` 可能携带只有说书人该看的内容（登记裁定暴露真角色一类），core 不做投影过滤，与"只有投影可以离开服务端"同一纪律。协议信封据此联动校验 `kind` 与 `ownerSeat`：`storyteller` 不带座位，`choose` / `vote` 必须带归属座位。
- **应答归属（已拍板 2026-11-01）**：玩家只能回答或放弃属于自己的决策；说书人是例外 —— 玩家掉线且暂时无法重连时，说书人可代为回答或放弃，事后告知本人。房间层没有在线状态，何时把代操作入口交给说书人、如何事后告知，都是通信层的职责；房间层只按 `storyteller.kind === 'human'` 时的 `accountId` 与 `ownerSeat` 鉴权；AI 房间不开放说书人代答（`decision-not-owner`）。

刻意未包含：`ctx.storyteller.decide` / `ctx.choose` 到 `DecisionRequest` 的翻译（引擎拼 `PluginContext` 时接线，形状见下「引擎接线」）；投票决策点的批量开立（随 `voting.ts`）；待决策的持久化与重启对账（房间层职责，随 room 包落地）。

**说书人端口**：`Storyteller` 的唯一定义处在 `core/ports/storyteller.ts`，只提供通用 `decide(question)`；core 不含人类 / AI / 脚本适配器，也不定义信息真假策略。characters 的 `ability/ability.ts` 负责清醒时的显式信息裁定及醉毒/模拟时的假信息问题，`validation/fake-info.ts` 与 `validation/pair-information.ts` 提供相应校验。问题经同一等待管道返回后，角色调用 `ctx.inform(info)` 送达。

### 引擎接线：唯一的上下文工厂（已落地）

一局一份的 `core/engine/context.ts` 是 `PluginContext` 的唯一生产实现。夜晚（`NightContextBuilder`）、白天（`DayBusDeps.buildContext`）、死亡（`DeathResolverDeps.buildContext`）、换角（`RoleChangeDeps.buildContext`）以及状态 / 登记 resolver 全部共用同一个 `buildContext(player)`；夜晚额外补 `nightNumber` 与当晚的 `NightControl`。工厂提供真实上下文与状态效果运行时，各执行器直接交付上下文，角色自行实现醉毒和模拟语义。

- **self / players**：每次读取按当前 GameState 与注册表生成不可变真实快照，包含实际角色、队伍、阵营、生死与状态；即使执行旧能力清理或模拟能力，self 仍是真实玩家。执行能力的角色与来源归 ability 管理，不能把两者混为同一个身份。
- **`registration`**：`identity` / `status` 分别接 `createIdentityRegistrationResolver` / `createStatusRegistrationResolver`，以 `self.seat` 作为 `askerSeat`（宿主自查为 `null`）。身份应答按上下文与权威版本缓存，`candidates` 后再查同一身份不重复开裁定；事务或相关权威变化使旧缓存失效。候选按**登记后**的 role / team / alignment 过滤，`exclude` 按座位、`includeDead` 缺省为 false，输出保持座位序。真实条件直接读取 self / players。
- **`choose`**：`gateway.open({ kind: 'choose', ownerSeat: self.seat, question, parse })`；问题形状复用 `storyteller/decision-point.ts` 的 `ChoosePlayerQuestion` / `ChooseRoleQuestion`，`parse` 校验座位在候选内、数量在范围内；候选重新裁剪为公开引用，问题元数据绑定 ability.role。
- **`storyteller`**：通用 `decide` 开 `kind: 'storyteller'`（不带 `ownerSeat`），自由格式答案由问题自带 schema 校验，与 `choose` 共用等待管道。
- **信息送达与行动**：ctx.inform / ctx.informPlayer 只记录实际送达的严格 GameInformation；收件事实绑定实际 recipientSeat 与当时 displayRole。ctx.action.run 建立当前行动，resolve/rule/state 记录机制结果、裁定或私有状态（后两者为 truth），不是任意载荷写入口。选择由宿主记录；详见 [Logging.md](../../../../reference/platform/Logging.md)。
- **`kill`**：`deathResolver.submit`，默认 `sourceSeat = self.seat`，标签为宿主注入的行动者标签与插件 `KillOptions.tags` 的并集；插件显式给 `sourceSeat` 时覆盖（代死）。`revive` 接 `createRevivalActions`，夜晚把 `onRevived` 接到 `NightControl.awaken`。
- **状态效果**：`effects.get` 只读；创建、暂停、恢复、结束与净化统一在 `update` 的 `draft.effects` 上提交。
- **`changeRole`**：先按注册表校验新角色（未注册抛 `RoleChangeError`，不改任何状态），再走 `changePlayerRole`——旧角色 `onAbilityLost({ reason: 'roleChange' })` → 改写 `Player.role` 并推进能力 incarnation → 回调 `onRoleChanged`。引擎把回调接到**当前夜**的 `NightScheduler.rescheduleAfterRoleChange`（主循环跑夜时登记，夜外为空操作）。
- **`state`**：按座位保留私有记账，换角色沿用其数据（§11-2）。每次读取返回递归只读、脱离权威数据的 `DeepReadonly` 快照；包括嵌套数组在内的所有写入必须通过 `ctx.update`。
- **`scriptRoles`**：宿主从已注入的注册表提取剧本角色的只读 `{ id, team }[]`。characters 据此限制假信息候选；core 不内置角色信息策略，也不把候选扩到剧本外。
- **决策 id**：工厂为每条决策生成局内稳定 id（不以网关自增计数为准）；当前没有待决策持久化或重启重放。
- **`night`**：只有夜晚由调度器注入真正的 `NightControl`；白天 / 死亡 / 换角入口不持有当晚的表，工厂给空操作实现，插件在那些钩子里调它是无事发生。

### 举例

```ts
// 已注册厨师的信息行动：实际 0 也必须送达，真相计算参照只进 truth。
await ctx.action.run('information', async () => {
  const actualMessage = { type: 'evilNeighborPairs', count: 0 } as const;
  await ctx.inform(actualMessage);
  ctx.action.resolve({ outcome: 'effective', referenceMessage: actualMessage });
});
```

### 开局配置校验（已实现）

`rules/setup.ts` 汇聚公开入口，保留上文结构 API，并公开 `validateGameSetup({ players, scriptRoles, outsiderChoices? }, registry)` 与抛错包装 `assertGameSetup`。两种校验复用 `game-setup.ts` 的结构/依赖内核和 `setup-character-rules.ts` 的配比计算，基础表只存在于 `setup-composition.ts`。严格入口接收房间层已选定的真实座位/角色/阵营，输出 `{ ok, issues, actual, expected }`（expected 为候选列表）；不负责随机抽取、分发、说书人选择或首夜效果。core 不读取官方角色 ID。

只有在场角色激活插件 `setup` 声明，教父等候选调整必须提供显式选择；缺少选择时可展示合法配比预览但禁止开局。增减合并后再处理外来者下限，镇民补足总人数；必带角色必须真实在场，不增加座位；旅行者不计基础配比但保留真实邻接。`one-evil-townsfolk`、`demon-neighbor`、`no-evil-characters`、`replace-minions-with-self`、`majority-self` 支持已写明的阵营、邻座与整体配比例外。相互冲突或缺乏叠加基数的整体配比明确拒绝，不静默忽略规则。

`characters/setup-modifiers.ts` 提供技能正文全部 14 条方括号配置声明，供未来完整角色插件导入；不因此把角色当作已实现并注册。认知覆盖、初始目标/醉毒和首夜通报仍归插件/身份送达方。完整的角色逐项审计、口径与 52 个无技能正文的缺项见 [SetupRules.md](../../reference/rules/SetupRules.md)。酒鬼按真实外来者计数、唱诗男孩按镇民计数；军团与小怪宝仅采用现有正文明确写出的设置，不猜测缺失的非座位或外部规则。

### 准备期值选择（已拍板 2026-11-01，已落地）

准备期选择分成两条契约：setup.rules 只描述完整座位表上的结构约束（配比、邻座）；setup.requirements 描述说书人提供的值（例如酒鬼的 disguise），候选由插件同步纯函数声明，不读 PluginContext、不产生决策。真人选择保存在前端 preparation 草稿，换角色、候选或座位变化时在本地重算；正式开局把完整 rolePresets[].choices 一次交给房间层校验并派生 setupChoices。服务端分步编辑与裁剪接口已删除。AI 房随机生成完整角色和 choices，再通过同一开局校验；玩家公开投影不包含这些选择。随机生成对完整座位表做有上限重试，邻座约束失败不会生成一份可提交的无效配置。

开局时房间把 `setupChoices` 一并提交；引擎在 `createInitialState` 前把缺值、越界值、未声明键与空候选当作启动错误拒绝，`GameSetup.setupChoices` 保存快照，`PluginContext.setup.choices` 只注入本座选择，投影不携带 choices。`setupChoices` 缺省时内核跳过这段校验，酒鬼 `onSetup` 回退到发牌阶段向说书人 `chooseRole` —— CLI 手玩因此保持原行为。结构规则在完整座位表上判断，真人本地草稿和 AI 服务器随机配置均在最终开局时校验；`GameView` 不泄露准备期选择。

### 引擎命令面与阶段推进（已拍板 2026-10-29，已落地）

`packages/core/engine/` 的上下文工厂、开局设置（`game-options.ts`）、阶段机（`phase-machine.ts`）、命令面（`command.ts`）、主循环（`game-loop.ts`）与门面（`game-engine.ts`）均已落地；下面六条是门面的验收前提。

1. **首批命令面**：`enterDay`、`endDay`、`enterNight`、`nominate`、`endNominations`、`publicClaim`、`storytellerKill`、`forceEnd`，加门面入口 `start()`。命令在 `command.ts` 收窄成 `Command` 联合（操作者 + 载荷），`dispatch()` 返回 `Promise<CommandResult>`；纯查询与聊天不进命令面。投票不单设命令：指针计票由 `voting.ts` 在提名后为整圈座位一次性开立决策点完成（§5）。
2. **阶段只由说书人命令推进**：`start()` 初始化 → 发牌 → 跑完首夜；发牌环节按座位序跑各角色的 `onSetup`，收集认知身份后经 `onDealt` 回调交给宿主，再进入首夜行动 —— 角色分发与伪装裁定都不拖到夜晚。之后 `enterDay`（夜晚结算 → `dawn` 检查点 → `onDawn` 分发 → 白天）、`endDay`（处决结算 → `execution` 检查点 → `onDusk` → `dusk` 检查点 → 置 `dayEnded`）与 `enterNight`（迁移 → 公开 `dusk` 条目 → 跑夜）是唯一的昼夜切换入口。`endDay` 与 `enterNight` 之间的窗口留给说书人准备入夜，期间白天命令关闭、阶段仍是白天。阶段机只校验迁移合法与不变量（`nightNumber = dayNumber + 1`、首夜 = `phase === 'night'` 且 `dayNumber === 0`），不替说书人决定时机。
3. **白天运行状态进 `GameState.dayState`**：当天已发起 / 已被提名的座位、提名记录与计票、待处决项都是同一份 GameState 中的权威状态，跨命令在当前服务进程内保留，不另放在执行器私有字段中。当前未持久化对局，重启会丢失白天进度；持久化和重放属于未来工作。`GameState` 同时补齐 `status` / `verdict`（第 4 条）与开局设置快照（`game-options.ts`）。
4. **终局行为**：`GameState.status: 'running' | 'ended'` 与 `verdict`；任一检查点拿到结论即写入、`revealJournal`、`gateway.close()`，此后 `dispatch()` 拒绝一切后续写命令（宿主仍可读状态快照）。`forceEnd` 不是判定检查点：说书人是最终裁定者，载荷必填 `{ winner, reason }`，引擎不跑插件链，直接写入结论后走同一条终局流程。
5. **本阶段不做领域事件流与引擎 `view()` 门面**：`dispatch()` 只返回 `CommandResult`（本次写入的日志 `seq`、检查点结论等），`events/` 仍留到下一阶段。独立的 `core/view/projector.ts` 已提前落地，宿主可对已提交的 `GameState` 调用 `projectGameView`，不用等引擎门面；原始真相快照仍不得直接发给客户端。日志与决策 id 已按稳定戳记，事件流落地后从同一批写点派生，重放路径不变。
6. **首夜爪牙 / 恶魔互认由恶魔的首夜行动实现**：引擎不内置"首夜通报爪牙名单"的调度步骤；恶魔插件在 `hooks.onFirstNight` 里自行询问说书人并用 `ctx.inform` 送达，引擎只负责把首夜与其他夜晚一样跑起来。原提案的引擎内置调度在拍板时被这一条取代。

### 阶段机（已落地）

`engine/phase-machine.ts` 只负责"位置"这一件事，不替说书人决定时机，也不跑任何结算：

- `assertPhaseInvariants(state)`：夜晚下限为 0，白天下限为 1（第 0 天没有白天）。
- `assertCanEnterDay`：`status === 'running'` 且当前是夜晚；同向重复迁移拒绝。
- `assertCanEnterNight`：`status === 'running'`、当前是白天、`dayState.pendingExecution === null`，且 `dayState.dayEnded === true` —— 前者非空说明处决结算被跳过，后者为假说明白天还没收尾（`endDay` 未跑）。（Architecture.md §5 / §9-2）
- `enterDayPhase`：夜晚 → 白天，`dayNumber += 1`，`dayState` 重置为空；`enterNightPhase`：白天 → 夜晚，`dayNumber` 不变，同样清空 `dayState`。两者返回迁移后的 `{ phase, dayNumber }`，`transitionPhase` 按名字分派；不合法时抛 `PhaseTransitionError`。
- `nightNumber = dayNumber + 1` 不落字段，也不设 helper，仍由夜晚管线开跑时现算。
- 迁移只改写 `phase` / `dayNumber` / `dayState`；夜晚结算、`dawn` / `dusk` 检查点、`onDawn` / `onDusk` 分发与"入夜 / 天亮"公开条目仍归 game-loop。

### 命令面（已落地）

`engine/command.ts` 收窄首批八条写命令，`dispatch()` 与 `CommandResult` 由 `game-engine.ts` 落地：

- **联合形状**：`Command` 是 `enterDay` / `endDay` / `enterNight` / `nominate` / `endNominations` / `publicClaim` / `storytellerKill` / `forceEnd` 的判别联合，每条都带操作者 `actor`。操作者只有 `storyteller` 与 `player(seat)` 两种 —— 房间层先完成认证与账号→座位映射再构造命令，core 不信任客户端自报身份。开局入口 `start()` 是门面方法，不属于命令面；首批没有系统写命令。
- **玩家命令的操作者即当事人**：`nominate` 的 `actor.seat` 就是提名者，载荷只有 `nominee`；`publicClaim` 的 `actor.seat` 就是声明者，载荷是 `PublicClaim`。不使用独立的 `nominator` / `player` 字段，避免操作者与载荷不一致。
- **统一校验**：`assertCommand(state, command)` 是 `dispatch()` 的第一道门，只查命令层自己知道的事 —— `type` 在联合内（反序列化来的未知命令直接拒绝）、对局仍在 `running`（终局后拒绝一切写命令）、操作者有权发这条命令、`endDay` / `nominate` / `endNominations` / `publicClaim` 只在白天且白天尚未收尾（`dayState.dayEnded` 为假）、`nominate` 的被提名座位与 `storytellerKill` 的目标座位存在。操作者与白天约束由一张按 `CommandType` 穷举的表驱动，新增命令时编译期必须补齐。`storytellerKill` 允许目标是死者（重复下刀走管道空操作）；`forceEnd` 要求 `winner` 为 good / evil 且 `reason` 非空。
- **刻意不查**：`enterDay` / `enterNight` 的方向与不变量归 `phase-machine.ts`；提名额度、存活条件、投票门槛、处决是否致死归 `day/nomination.ts` / `voting.ts` / `execution.ts`；声明者存活与 `roleGuess` 目标座位归 `day/public-claim.ts`。命令层不替这些模块裁断，避免两套规则漂移。`endNominations` 不产生"提名已结束"状态：上限未到前 `nominate` 仍合法（§5）。
- **`CommandResult` 与 `dispatch()`**：已由 `game-engine.ts` 落地，见下「引擎门面（已落地）」；各命令的实际写入、检查点与终局收场在 `game-loop.ts`。

### 主循环（已落地）

`engine/game-loop.ts` 的 `createGameLoop({ state, registry, gateway, deathResolver, contexts })` 把命令要跑的结算按检查点顺序串起来。阶段机只管迁移，循环负责迁移前后的事；`GameState` 始终是唯一写入对象，循环不存跨命令状态。

- **入口**：`start()` 只在第 0 天夜晚跑首夜；`enterDay()` / `endDay()` / `enterNight()` 是昼夜切换入口；`nominate()` / `endNominations()` / `publicClaim()` / `storytellerKill()` / `forceEnd()` 与命令一一对应。夜晚构建器在角色属于 `demon` 团队时自动给上下文补 `tags: ['demon-ability']`，插件不必重复声明。
- **进白天**：`dawn` 检查点 → 迁移（`dayNumber + 1`）→ 公开 `phase.changed` 条目（stage 为 dawn） → 把公开生死对齐到真相（夜里未公告的生死变化补 `life.announced`）→ 分发 `onDawn`。黎明检查点直接终局时不迁移、不分发，但收场仍会补齐公开生死。
- **结束白天**：有待处决项时先 `settleExecution`（死亡管道 → `execution` 事件 → 处决与连锁的公开死亡公告），再跑 `execution` 检查点；然后分发 `onDusk`、跑 `dusk` 检查点；通过后置 `dayState.dayEnded` 并停在白天，等说书人准备入夜。任一检查点终局，后面的阶段、事件与夜晚全部不再执行。
- **开夜**：`dayEnded` 必须为真（`assertCanEnterNight` 兜底），然后迁移、公开 `dusk` 条目并跑夜。同一天重复 `endDay` 被循环拒绝；未收尾就 `enterNight` 被阶段机拒绝。
- **`endNominations` 只是信号**：不落状态、不结算待处决项；处决统一在 `endDay` 结算，晚点提名仍然合法（§5）。
- **检查点**：`baseWinVerdict` 起头、`evaluateWinCondition` 先聚合独立 `winClaim`，再执行 `winCondition` 约束链；结论写入 `status` / `verdict`、补齐公开生死、`revealJournal`、`gateway.close()`。`forceEnd` 不跑插件链，载荷即结论。
- **公开生死对齐**：从完整日志重放 公开 `life.announced` 的 alive 值（开局全活），只补真相与桌面标记的差；幂等，重复调用安全。终局收场必须在对齐之后再封卷 —— 封卷只放宽日志可见性，不会替未公告的死亡补座位标记。
- **错误契约**：循环自身的守卫（终局、玩家命令不在白天、座位不存在）抛 `GameLoopError`；昼夜迁移的方向与不变量仍由 `phase-machine.ts` 抛 `PhaseTransitionError`；`day/`、`death/` 模块与插件的错误原样上抛，由房间层统一按命令错误处理。循环不为了"统一类型"包下游错误，以免丢掉错误身份。
- **返回**：`GameLoopResult { ended, verdict, checkpoints }` 镜像终局状态并按顺序记下本次检查点；`nominate` 直接返回 `NominationOutcome`（提名没有胜负检查点）。
- **`CommandResult` 与 `dispatch()`**：命令校验与调用顺序由 `game-engine.ts` 落地，见下「引擎门面（已落地）」。

### 引擎门面（已落地）

`engine/game-engine.ts` 的 `createGameEngine({ registry, gateway, random })` 返回一局一份的 `GameEngine`：`state` / `start(request)` / `dispatch(command)`。`gateway` 与 `random` 由房间层注入；`packages/room` 的 `GameSession` 已同时持有引擎、等待管道与玩家已知身份快照（2026-11-01 落地），core 不自己造随机源，也不接管待决策的持久化。

- **初始化**：`start(request)` 把 `StartGameRequest` 交给 `assertValidSetup`。请求结构上就是 `SetupRequest`，开局校验沿用既定边界——不读取 `alignment`；座位按座位号排序后落进 `GameState.players`，阵营走 `initialAlignment`（显式值原样采用、不校验与团队一致）；`setup` 冻结旁观者可见性与房间提供的 `setupChoices` 快照，位置固定为 `phase = 'night'` / `dayNumber = 0`，`status = 'running'` / `verdict = null` / `dayState` 清空 / 日志为空白卷，按座位建一份空的 `PluginState`。随后用同一份状态接出死亡管道、上下文工厂与主循环，再跑完首夜。校验失败时状态尚未落地，引擎仍可修正请求后重试；重复 `start()` 抛 `GameEngineError`。
- **开局生命周期**：门面持有 `idle → starting → running`，首夜失败落到 `failed`；`state` 是否存在不等于对局已可用。首夜可能在决策点挂起，期间 `state` 可读（宿主照常投影），但 `dispatch()` 一律拒绝 —— 半截首夜不能被当成跑完。首夜抛错时引擎标记 `failed`、补一次 `gateway.close()`（释放挂起的决策等待）并原样上抛；`GameState` 不伪造终局，保留下来只作诊断，该引擎不再接受命令或重开。重开须由房间层新建引擎与网关：网关一局一个，首夜已发出的决策点无法回滚。
- **死亡管道与上下文的互引**：死亡管道需要 `buildContext`，上下文的 `ctx.kill` 又要回到 `submit`。初始化时先给管道一个指向后建工厂的闭包，再建工厂与主循环；构建期不触发任何钩子，因此没有循环依赖。
- **`dispatch()`**：先 `assertCommand`（终局、操作者权限、白天专属、座位引用），再按 `type` 调主循环的对应方法；`nominate` 的操作者座位就是提名者，`publicClaim` 的操作者座位就是声明者。门面不排队、不重试，串行性与单写者由房间命令队列保证（ProjectStructure.md §15-3），`start()` 也应作为队列的首个操作。`start()` 之前、首夜未跑完（`starting`）与开局失败（`failed`）时调用都抛 `GameEngineError`；命令层、阶段机、主循环、`day/` / `death/` 模块与插件的错误原样上抛，不在这里包装。
- **`CommandResult`**：`{ type, ended, verdict, checkpoints, logSeq, nomination? }`。`logSeq` 是本次命令写入日志的闭区间 `{ from, to }`（没有写日志时是 null），宿主可据此取增量日志；`checkpoints` 是本次跑过的胜负检查点；`nomination` 只在 `nominate` 上出现，携带完整的 `NominationOutcome`。本阶段没有 `view()`：宿主拿 `engine.state` 快照调用 `projectGameView` 投影，真相快照仍不得直接发给客户端。
- **未包含**：领域事件流（`events/`）、`view()` 门面、待决策的持久化与重启对账（房间层职责）。

### 开局设置（已落地）

`engine/game-options.ts` 定义开局请求的形状，由门面 `start()` 消费：

- **`GameOptions`**：目前只有旁观者可见性 `spectatorVisibility: 'public' | 'storyteller'`，`start()` 把它冻结成 `GameState.setup`。
- **`StartGameSeat`**：`SetupSeat`（座位 + 角色）加一个可选的 `alignment`。省略时按角色所属团队填默认值；显式值时原样采用，**不校验**它与角色团队是否一致（见 §3「开局校验」的既定边界）。
- **`StartGameRequest { gameId, script, seats, options }`**：`script` / `seats` 结构上满足 `SetupRequest`，房间层送来的请求可直接交给 `validateSetup`；角色预设与随机分发仍归房间层。
- **`initialAlignment(team, explicit?)`**：镇民 / 外来者 / 旅行者 / 传奇 → 善良，爪牙 / 恶魔 → 邪恶；显式值优先。这里只填默认值，不新增 `GameState` 字段。

### 独立视图投影（首轮已实现）

`projectGameView(state, viewer, options?)` 是同步纯函数，不执行登记钩子、不创建决策，也不改真相。查看者由已认证宿主构造：`{ kind: 'storyteller' }`、`{ kind: 'player', seat }`、`{ kind: 'spectator' }`；不存在的玩家座位或无效查看者抛 `GameProjectionError`。旁观者只按开局 `setup.spectatorVisibility` 选择公开或说书人数据，不能自报 `fullTruth`。全真相旁观者拿到 `kind: 'storyteller'` 的数据形状，该字段不授予房间操作权限。

- **公共部分**：core 的 projectGameView 输出局号、昼夜/天数、终局状态/结论、座位、已完成 dayState，以及按查看者授权的 journal 数组；withJournal:false 时该数组为空。journalHead/journalEpoch 由 room 的网络快照提供，不是 core 投影字段，网络快照不带日志内容。公开座位不带真实身份、病状态或真实剩余票数。公开生死由 life.announced 重放，或在提交边界维护 publicAlive；未公告的实际死亡/复活不会提前改桌面标记。
- **玩家部分**：公共部分加 `self`。身份取 `options.playerKnowledge: ReadonlyMap<number, PlayerKnownIdentity>` 中本人座位，未提供为 `null`；既不回退到真实角色/阵营，也不用登记层的答案冒充认知身份。宿主在发牌、告知换角等实际送达点维护本进程内的知识快照，当前不持久化，重启恢复属于未来工作；酒鬼/疯子等的认知规则由送达方决定。引擎在发牌结束、首夜开始前经 `GameEngineDeps.onDealt` 交付全部座位的身份（普通角色 = 真实角色与阵营，认知覆盖角色 = `onSetup` 的返回值），宿主据此初始化认知；此后房间与前端只按实际交付的 information.received 中 channel 为 setup 且 actualMessage.type 为 identity 的消息更新，不从真相 identity.changed 或历史 displayRole 推断。ability 通道的 identity 假信息照常保存并展示，不用于更新认知身份。发牌尚未完成时快照为空，投影为 `null`，同样不回退真相。普通醉毒不改变已送达身份。
- **说书人部分**：每座的真实生死、角色、阵营、剩余票与 `statusOf` 推导的醉毒标记；无限票在视图中编码为 `'unlimited'`（权威状态用 99999 哨兵代替 `Infinity`，整份 `GameState` 因此可原样 JSON 序列化）。不套登记规则。

所有固定字段按白名单构造，投影与权威数据分离；日志复用 core/journal 的严格事件 schema 与不可变历史。projectGameView 支持 withJournal:false，并接受已提交 publicAlive 表。core afterSeq 针对授权序号过滤；网络使用送达 afterOffset。终局揭示切换 epoch，客户端清空旧流从零重拉，不跨 epoch 合并 ID。权限、元数据重编号与提交白名单详见 [Logging.md](../../../../reference/platform/Logging.md)。

当前 protocol 使用统一 v16 游戏、房间与准备契约。唯一 RoomManager 管理 GameSession、配置和生命周期，server 统一 HTTP/Cookie/WS。快照只有 journalHead/journalEpoch；内容经 session.journal 分页读取，最多 500 条及 262144 字节页面 JSON，直接复用 JournalEntry。授权选择与实际信息允许临时送达，工作中的公开事实与机制真相等待提交。对局和待决策持久化及重启恢复仍未实现。

---

## 10. 一次完整回合的走查

以普卡为例：首夜选择创建真实毒，后续同槽先选择、再结算旧毒；外部醉毒暂停旧毒而不删除待结算记录，恢复时重新启用同一效果，等到后续夜间结算（完整走查见 §7）。

以酒鬼的信息行动为例：onSetup 只返回伪装身份；首夜建立真实醉酒效果，onNightSchedule 每夜按伪装行动值补插。换角色结束效果与模拟记账但保留 disguise，重获角色后在下一计划行动恢复；无伪装夜醒的角色也有 0 槽恢复计划，排期捕获的 ability.instanceId 防止旧计划沿用，不在排期阶段写入记账。转发上下文保持真实 self，显式设置 ability.mode 为 simulated，伪装角色的信息助手据此生成玩家应收到的信息。真实效果不靠宿主吞操作实现。

白天提名、投票、处决仍由各自机制驱动；死亡管道当场完成真实死亡与连锁，随后在命令边界检查胜负。

### 胜负判定的询问时机

钩子只在**命令完成、状态已提交**的检查点询问，不在钩子内部、也不在夜晚中途询问 —— 命令跑到一半就终局会留下半成品状态，违反 ProjectStructure.md §15-8。

| 检查点 | `trigger` | 具体时机 |
|---|---|---|
| 夜晚结算完成 | `dawn` | `runNight` 返回、夜晚死亡全部落实后；**在**分发 `onDawn` / 进入白天之前 |
| `endDay` 的处决结算完成 | `execution` | 死亡管道跑完 **且** `execution` 事件分发完（圣徒等已在 `onDeath` / `onExecution` 记账） |
| 公开声明命令完成 | `publicClaim` | 声明分发完、猎手开枪一类死亡落实之后 |
| `endDay` 的黄昏阶段 | `dusk` | 分发 `onDusk` 之后、置 `dayEnded` / 进入夜晚之前（利维坦“第五天结束”这类条件） |
| 其他改写真值的命令 | `ability` / `death` | 换角、复活、说书人直接下刀等命令的末尾；直接下刀和疯狂能力死亡批次完成后用 `death` |
| 说书人强制结束 | —（不判定） | `forceEnd` 命令本身：直接采用说书人载荷的结论，不询问插件 |

疯狂裁决统一经 `judgeMadness → hooks.onMadness` 分发。`executionAllowed:false` 表示当天已处决或已结束白天，插件仍可处理直接能力后果，宿主同时拒绝其额外处决响应。直接能力死亡整批完成后运行 `death` 检查点，白天公开生死、夜间留到黎明；处决响应沿用 `execution` 检查点。辩论期允许说书人裁决；投票期经 `interruptMadness` 进入已有投票写入通道，与公开能力共用单个中断写入者。普通死亡后恢复原投票，处决、结束白天或终局则取消旧计票，不追加旧提名结论或新待处决项，保留已经消费的死人票。授权、去重和意图冲突仍走通用命令校验。

圣徒（`packages/characters/src/outsiders/saint.ts`）是这条时机的落地样板：`onDeath` 只在 `DeathEvent.tags` 含 `execution` 时落旗（夜杀、说书人下刀都不算），`winClaim` 只在 `execution` 检查点读旗并声明为"本方落败"；死亡本身保留旗子（判定要读），换角色才在 `onAbilityLost` 里清掉。

判定顺序与边界：

1. `baseWinVerdict` 先给出基础结果；`evaluateWinCondition` 收集全部独立 `winClaim`，能力声明优先基础结果、同层同时胜利善良优先，再把聚合结果与 `abilityClaim` 标记交给 `winCondition` 约束／变换／延后链。
2. 拿到结论 → 终局：`revealJournal`、封 `DecisionGateway`、发结束事件；后续阶段与事件不再执行。
3. 返回 `'defer'` → 本次不结束，命令剩余流程照走，到下一个检查点再问一次。
4. 纯查询、聊天、只写日志的命令不询问；新开局也不询问（人数下限归开局校验）。
5. **夜晚中途不询问**：整夜动作跑完后在 `dawn` 判一次，与官方“黎明结算”节奏一致，也避免恶魔中途死亡让剩余夜间行动被掐断。
6. **`forceEnd` 不在链上**：说书人手动结束不调用 `evaluateWinCondition`，载荷里的 `{ winner, reason }` 即终局结论 —— 插件的改写（异端对调）与推迟（主谋）都不参与。这是“说书人宣布结束”，不是局面判定，不能有被插件改写或推迟的空间；`WinCheckTrigger` 因此不含 `'manual'`。

两个走查：

- 猎手白天开枪打死恶魔 → `publicClaim` 命令结束 → 判 `publicClaim` → 善良获胜。
- 主谋在场、恶魔被处决 → `execution` 检查返回 `'defer'` → 白天继续 → `endDay` 的 `dusk` 检查点再判一次，由主谋插件按自己的 `ctx.state` 给出延迟结算后的结论。

---

## 11. 开放问题

1. **说书人 AI 的实现（2026-11-16）**：账号配置、共用 LLM 客户端、裁决桥、待选建房、AI 玩家房主、随机开局和自动阶段推进已接通。身份统一使用 storyteller；失败保留原问题，由当前 AI 房主通过独立 storyteller.retry 重试。玩家行动和聊天仍由本人完成。当前公聊使用倒计时，多数同意进入提名、风格化叙事与 AI 玩家为后续范围；见 [AIStorytellerPlan.md](../../../plans/AIStorytellerPlan.md) 与 [Runtime.md](../../../../guides/operations/Runtime.md)。

2. **状态持久化（已拍板 2026-10-29）**：限次能力与角色私有状态由宿主按座位持有一份 `PluginState`（一局一份），换角色后沿用同一份，不随角色替换重开；旧角色应在 `onAbilityLost` 里清掉自己的键（清理要求幂等）。插件本身是无状态的声明对象，注册表里共享，"插件实例"不按玩家复制。

3. **角色转换（已拍板 2026-10-29）**：与上一条同一决定 —— 不存在"插件实例替换/叠加"的问题，换角只是改写 `Player.role` 后查表结果改变；行动值按第 4 节补排（新槽位今晚未到则补，已过则当晚不再行动），插件状态沿用。

4. **旅行者**：旅行者不在行动顺序表里，但有自己的能力（乞丐、枪手、盗贼等）。如何融入夜晚管线？建议：旅行者有独立的行动值区间，或者在管线末尾统一处理。

5. **自定义角色**：行动顺序表里注明"奇数行动值是自定义角色"。插件注册表是否支持热加载？自定义角色的 `order` 如何与官方角色协调？

6. **网络同步（已拍板 2026-10-31，当前实现更新 2026-11-08）**：服务器权威，客户端不做预测；只有按查看者裁剪的投影离开服务端。人类决策经 `DecisionGateway` 挂起并按 decisionId 旁路作答，房间、投票与待决策共用唯一会话。REST 大厅与 WS 对局使用同一 Cookie 身份。房间采用六位房号与密钥、摘要校验及冷却，已有成员凭有效会话恢复同一存活房间时免密钥。每个账号同时只能属于一个未结束（`lobby` / `playing`）房间；创建或加入第二间返回 `active-room`，已结束（`finished`）的房间不占名额；解散后的房间不再有记录。`GET /api/rooms/mine`（协议 `room.mine`）返回账号当前未结束房间，供跨设备大厅恢复入口；多间并存的历史数据取最近加入的一间。浏览器重连经 `session.get` 取状态快照（日志只报 `journalHead/journalEpoch`），再按 `session.journal` 的 `afterOffset` 和 `epoch` 分页补齐日志；待决策持久化、事件重放和服务进程重启恢复仍是后续目标（ProjectStructure §15-8），不能由当前内存 Promise 恢复。

7. **复盘与日志**：游戏结束后是否需要展示"真相时间线"？如果需要，角色生成的假信息与其真实参照都要被记录。

8. **测试策略**：
   - 单元测试：每个插件独立测试（mock `ctx`）
   - 集成测试：夜晚管线 + 死亡结算管道的组合场景
   - 回归测试：官方规则书里的经典判例（刺客 vs 士兵、镇长代死、祖母跟随…）

9. **登记的一致性**：一次能力结算内缓存、跨能力独立裁定是否足够？是否需要支持"当晚始终登记为 X"或"本局始终登记为 X"这类持续性约束？说书人 AI 做登记裁定时，如何在"对玩家有利"和"保持可复盘"之间取平衡？

10. **胜负判定的插件钩子（2026-12-06 更新）**：`hooks.winClaim` 表达独立能力胜利，不承担延后；能力声明先聚合，同层善良优先并优先于基础条件。`hooks.winCondition(ctx, { trigger, current, abilityClaim })` 在聚合后保留、约束、变换或延后当前结论。主谋不会把其他能力胜利误当普通恶魔死亡延期；镜像双子的存活限制仍由自身插件判断。死者和醉毒拥有者照常被询问，角色自行处理资格和已锁定的历史结果；变换阶段结束后不再次强行改为善良胜。

11. **洗衣妇本人的信息（已拍板 2026-11-02）**：按官方口径，洗衣妇本人也是合法候选——她可以与任意一名玩家一起被展示，信息为"这两名玩家之一是洗衣妇"；即使场上还有其他镇民也同样允许，只是通常没有信息量、不推荐这么做，说书人自行取舍。极端情况（如 5 人局且男爵在场，镇民只剩洗衣妇）自然落入同一规则，此时不再返回 `noTownsfolk`，且等同于半公开地明示男爵在场，说书人应在发牌前调整角色配置、尽量避免。判定按登记阵营：本人属于候选阵营就成为角色持有者，洗衣妇因此可以展示自己；图书管理员 / 调查员本人是镇民，不会成为外来者 / 爪牙的角色持有者，但可以作为两名玩家之一出现，此时角色由另一名玩家持有。没有对应阵营时仍返回缺席载荷。引擎不强制拦截，只按官方形状交付信息。

12. **小恶魔自杀接任（已拍板 / 已接线 2026-10-30）**：采用**插件面 `ctx.changeRole(target, role)`** 方案——规则语义留在小恶魔插件里，引擎不为"某类恶魔"内置接任逻辑。角色文本是"如果你以这种方式自杀，一名爪牙会变成小恶魔"：小恶魔 `onDeath` 在事件来源为自己、且带 `demon-ability` 标签时接管（处决 / 说书人下刀不触发）；候选从 `ctx.players` 筛出**存活且真身为爪牙**的玩家（登记结果不参与：登记成爪牙的陌客不算，登记成镇民的间谍仍算），由说书人在该插件开出的 `choosePlayer` 决策点里挑一名；`ctx.changeRole` 完成旧角色收尾与改写后，`NightScheduler` 按新角色重排——接任发生在同一夜的死亡结算里，154 槽已过，新小恶魔当晚不再行动。本局没有存活爪牙时不开决策点、无人接任，该局按恶魔全灭正常结算（善良获胜），不为接任留例外。醉毒或模拟模式下是否调用 changeRole，由小恶魔等角色自己决定；宿主始终执行真实操作并返回真实结果。

13. **进行中解散与胜负记录（解散待拍板 2026-11-05；战绩已实现 2026-11-08；引用式保留 2026-11-09；三档可见性 2026-11-09；终局房间按时间回收 2026-11-10）**：进行中的对局禁止直接 `room.close`（`room-started`），唯一例外是对局已无法继续时的 `reclaim`；胜负来自引擎结算或显式提供胜方与原因的说书人 `forceEnd`。解散（房主关闭、最后一人离开、后台强制关闭）直接删除房间记录，不保留 `closed` 快照，也不判定、不记录胜负；异常失败局同样没有胜负结论。终局房间不依赖成员显式离开：`finished` 房间从终局起保留默认 30 分钟，到期由宿主按低于对局 tick 的频率调用 `reclaimFinishedRooms` 回收（当前 15 分钟一次；房间层可配 `finishedRoomTtlMs`），与 250ms 的对局 `tick` 解耦，删除记录时同样丢弃进程内会话；首次调用先与仓库对齐到期时刻，因此持久化仓储在进程重启前终局的房间也会被回收；战绩已独立落库，回收不影响对局记录。已开局的正式房间和单人模拟独立存档。服务重启时将遗留运行局标记为中断，只保留可读取的档案。正式事件按参与者实际投递归档，另存开局后的公开聊天。全真人玩家正式局仍累计胜率，含 AI 玩家的局和单人模拟仅保存档案。查看与导出权限、事件游标及保留期见[对局档案接口](../../../../reference/platform/CommunicationAndStorytellerDevelopment.md#对局档案与收藏)。

---

## 附录：与 `CharacterSkills.md` 的映射

| `CharacterSkills.md` 章节 | 对应架构层 |
|---|---|
| 首个夜晚·你会得知 | 插件 `hooks.onFirstNight` |
| 每个夜晚·你会得知 | 插件 `hooks.onNight` + `ctx.inform` |
| 每个夜晚·你要选择 | 插件 `hooks.onNight` + `ctx.choose` |
| 限次能力 | 插件状态 `usesRemaining` |
| 被动触发 | 插件 `hooks.passive` |
| 被动免疫（士兵 / 僧侣） | 插件 `hooks.passive.deathImmunity` + 死亡管道阶段 1 / 2 |
| 夜间代死（镇长） | 插件 `hooks.onWillDeath` + 死亡管道阶段 2.5（保护优先、pierce 不询问） |
| 处决落败（圣徒） | 插件 `hooks.onDeath`（只认 `execution` 标签）+ `hooks.winClaim` + `execution` 检查点 |
| 公开触发能力 | 插件 `hooks.onPublicClaim` + 白天事件总线 |
| 逐票与计票事件（卖花女孩等） | 插件 `hooks.onVoteResult` + 白天事件总线；举手汇总由投票模块在结算时落公开日志 |
| 计票作废（军团） | 插件 `hooks.passive.voteSettlement` + `DayBus.settleVotes` |
| 死亡触发能力 | 插件 `hooks.onDeath` + 死亡结算管道阶段 4 |
| 能力失效收尾（死亡 / 换角色） | 插件 `hooks.onAbilityLost` + 死亡管道阶段 4 / `rules/role-change.ts` |
| 登记/被当作（间谍、陌客） | `ctx.registration` 登记层 + `hooks.onIdentityRegistration` + 说书人决策 |
| 认知覆盖（酒鬼/疯子/提线木偶） | `hooks.onSetup` 定伪装 + `hooks.onNightSchedule` 每夜补插伪装行动 + `onDeath` / `onOtherDeath` 转发死亡唤醒 + 显式 simulated 模式 + 说书人决策 |
| 设置调整（[+1外来者] 等） | 插件 `setup` 元数据 |
| 行动顺序表 | 插件 `order` / `firstNightOrder` 字段 |


魔典授权通过 `DecisionRequest.grimoireCapability` 传递进程内能力凭证，由角色 `grimoire.access` 声明和引擎的真实能力实例共同授权。房间不按角色 ID 放行；每次访问复查生命周期与投影策略。认知角色候选由 `grimoire.perception` 声明，`grimoire.project` 可裁剪或拒绝玩家展示；说书人真相独立保留。`concealedInformationSource` 声明控制私密信息来源的认知显示。细节见[魔典解耦报告](../../experimental-roles-jinx-20261204/10-grimoire-decoupling-20261207.md)。


邪恶互认与恶魔伪装由注册表的 `systemAbilities` 安排独立系统步骤。通用执行器位于 `core/system`，官方规则位于 `characters/system`。系统步骤不使用角色死亡、换角与夜醒压制门控，不计入能力唤醒。私密批次通过显式接收座位投递，展示名单不参与授权。详见[邪恶互认系统能力](../../experimental-roles-jinx-20261204/11-system-recognition-20261207.md)。
