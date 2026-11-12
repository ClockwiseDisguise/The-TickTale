# The TickTale · 架构设计草案

> 当前运行边界（2026-11-06）：以 [Runtime.md](Runtime.md) 与 [通信指南](CommunicationAndStorytellerDevelopment.md) 为准。只有一个服务端、RoomManager / GameSession 与协议 v4。本文保留规则设计及演进过程；涉及事件持久化、待决策重放和进程重启恢复的段落是目标约束，当前尚未实现。按座位保存插件状态仅指本局内存归属，不表示已写入持久存储。

> 配套文档：[`CharacterSkills.md`](./CharacterSkills.md)（角色能力清单与行动顺序表）

## 目录

1. [为什么不用单一模式](#1-为什么不用单一模式)
2. [分层总览](#2-分层总览)
3. [角色插件层](#3-角色插件层)
4. [夜晚中间件管线](#4-夜晚中间件管线)
5. [白天事件总线](#5-白天事件总线)
6. [死亡结算管道](#6-死亡结算管道)
7. [状态修饰层（醉酒/中毒）](#7-状态修饰层醉酒中毒)
8. [感知与登记层（真相/登记/假信息）](#8-感知与登记层真相登记假信息)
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

所以架构是**分层混合**：底层是角色插件注册表，上层按时间形状分三个执行器，横切两层（状态修饰、说书人决策）。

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
│  │  ─ 状态修饰（醉酒/中毒）                            │  │
│  │  ─ 说书人决策点                                     │  │
│  │  ─ 玩家/阵营/角色状态                               │  │
│  └────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────┘
```

三个执行器共享同一个插件注册表，但各自只调用插件声明的相关钩子。横切层对所有执行器透明。其中感知与登记层负责把真相转换成能力可见的信息（见第 8 节），真相本身留在宿主内部，第一方插件可经 `ctx.query.truePerceive` 只读访问。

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
    onNightSchedule?: NightSchedulePlanner; // 每夜开跑前询问：本夜要额外补插哪些行动（不套状态修饰层）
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
    onStatusQuery?: StatusQueryResponder; // 回答别人对自己的状态查询（僵王式登记）
    onPerceiveQuery?: PerceiveQueryResponder; // 回答别人对自己的角色/阵营查询（间谍/陌客式登记）
    winCondition?: WinConditionEvaluator; // 胜负判定（基础规则先出结论，插件可改写或推迟）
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

- **插件不知道其他插件的存在**。所有交互通过宿主提供的 `ctx` 完成。这保证插件可以独立测试、独立加载。
- **插件默认只看登记结果，真相走显式通道**。`ctx.players` 暴露的是 `PlayerRef`（座位号、生死），不含 `role` / `alignment`；关于其他玩家的角色与阵营，默认通过 `ctx.query.perceive` 获取登记后的结果（见第 8 节），需要真相时显式调用 `ctx.query.truePerceive`（第一方插件可信，见第 8 节）。这样陌客、间谍、占卜师干扰项这些"可能被当作"的规则默认生效，不会因为插件顺手读了真相而失灵。
- **能力分两类**：
  - **询问式**（占卜师得知信息、洗衣妇得知玩家）→ 挂在 `onNight` / `onFirstNight`
  - **修饰式**（士兵使恶魔能力无效、茶艺师保护邻居）→ 挂在 `passive`，由死亡结算管道或状态修饰层读取
- **发牌时定身份**（2026-11-01 拍板）：`onSetup` 在状态初始化后、首夜调度前按座位序跑一次，返回值就是该座位送达的**认知身份**（`PlayerKnownIdentity`）；不返回则用真实角色与阵营。角色分发因此不拖到首夜：认知覆盖角色（酒鬼）在这里定下伪装，宿主经 `onDealt` 拿到全部座位的身份后再进首夜。发牌时没有当晚调度表，`ctx.night` 是空操作；要按身份在每夜补插行动（酒鬼的伪装角色）写 `onNightSchedule`，由夜晚管线在动作开跑前统一询问。
- **限次能力**（食人族、哲学家、教授、刺客、灵言师…）由插件自己维护 `usesRemaining`，宿主按座位持久化。
- **插件状态按座位归属、换角色沿用**（2026-10-29 拍板）：一局内每个座位持有一份 `PluginState`，换角色不重开、不换容器；旧角色应在 `onAbilityLost` 里清掉自己的键（清理要求幂等）。插件本身是无状态的声明对象，注册表里共享，不存在"每名玩家的插件实例"。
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

真实实现把这段流程抽成 `learnTwoPlayersOneRole`（`packages/characters/src/first-night-info.ts`），洗衣妇 / 图书管理员 / 调查员共用，差异只在候选阵营与"没有该阵营"时的信息形状（§8「首批信息角色」）。`defineCharacter` 在声明处过契约校验，并登记 id ↔ 中文名目录，供 `CharacterSkills.md` 行动顺序表的镜像测试使用。

```ts
// 士兵：恶魔的负面能力对我无效
const soldier: CharacterPlugin = {
  id: 'soldier',
  team: 'townsfolk',
  hooks: {
    passive: {
      // cause 携带来源座位（sourceSeat）与标签，但不带来源的角色/阵营；
      // 角色真相照旧走 query.truePerceive。
      deathImmunity: (_ctx, cause) => cause.tags.includes('demon-ability'),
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
      ctx.state.usesRemaining = { ...ctx.state.usesRemaining, virgin: 0 };
      // 按登记结果判断：间谍可能被当作镇民而触发
      const nominator = await ctx.query.perceive(event.nominator, 'role');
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

## 4. 夜晚中间件管线

夜晚执行 = 一条按行动值升序的中间件链。

```ts
type NightMiddleware = (
  ctx: NightContext,
  next: () => Promise<void>
) => Promise<void>;

async function runNight(state: GameState) {
  const chain: NightMiddleware[] = [];

  // 从注册表中挑出今晚要行动的角色，按行动值排序；随后合并 ctx.night.insert 的插入项、剔除被 ctx.night.suppress 移除的条目
  const actors = state.alivePlayers
    .map(p => ({
      player: p,
      // 宿主内部按真实角色调度；插件可经 ctx.query.truePerceive 读权威真值，判断在插件内完成
      plugin: p.role.plugin,
      order: state.isFirstNight ? p.role.plugin.firstNightOrder : p.role.plugin.order,
    }))
    .filter(x => x.order != null && shouldActTonight(x, state))
    .sort((a, b) => a.order! - b.order!);

  for (const { player, plugin } of actors) {
    chain.push(async (ctx, next) => {
      // 关键：状态修饰层在这里包裹能力
      const wrappedCtx = applyStatusModifiers(ctx, player);
      const action = state.isFirstNight ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
      await action?.(wrappedCtx);
      await next();
    });
  }

  await runChain(chain);
}
```

草图里的 `NightContext`（core `night/night-context.ts`）是夜晚行动的上下文类型：`PluginContext` 加上一项今晚环境 `nightNumber`——当前夜序，1 起计数，首夜记 1，首夜判断即 `nightNumber === 1`（宿主分派 `onFirstNight` / `onNight`、选择 `firstNightOrder` / `order` 列依据同一位；`insert` 插入项没有这种分派，从这里读；"每第三个夜晚"一类按夜序结算的角色文本也直接读它）。宿主按行动表条目为 owner 构建——插件状态按座位一份、换角沿用（§11-2），角色转变补行动时按新角色重编上下文——并在能力看到它之前交给状态修饰层（第 7 节）包裹；插入项必须以发起插件自己的 `NightContext` 运行（`ctx.self` 防泄漏）。

**排期钩子**（`hooks.onNightSchedule`）：管线铺好当晚调度表后、动作开跑前，按座位序询问存活角色（声明 `actsWhileDead` 的角色即使已死也照常询问）本夜要额外补插什么，返回的 `{ action, order }` 经 `night.insert` 进表并照常排序。视图只给 `self`、玩家表、插件状态与 `nightNumber`，不提供能力动词。**询问本身不套状态修饰层**——它回答"谁本夜该被唤醒"而不是能力效果，酒鬼即使永久醉酒也要每夜按伪装角色排进表；补插出来的行动仍以排期者身份、照常套层运行（信息出口照旧被换成假话）。这是"由宿主补插伪装行动"的落地位置。

### 谁"应该行动"

- **首夜**：查 `firstNightOrder`，没有就跳过。
- **其他夜晚**：查 `order`，且跳过某些角色（驱魔人、僧侣、半兽人等在首夜不行动）。
- **死亡玩家是否行动**？默认不行动 —— 入夜时已经死的人不进表；入夜后才死、还没轮到自己的人，条目由调度器在 `takeNext` 时按权威生死跳过（显式 `night.insert` 的条目同样受这条门控），被跳过的时段照样推进指针。
  - 守鸦人、贤者、月之子这类"死亡时行动" → 挂在 `onDeath`，不走夜晚管线
  - 罂粟种植者死亡触发其他事件 → 挂在 `onDeath`
  - 利维坦、异端分子等"即使你已死亡"的能力 → 角色声明 `actsWhileDead: true`，入夜前已死也照常进表，入夜后被杀也照常执行
- **醉酒/中毒玩家**：**仍然被"唤醒"**（走完中间件），照常做能力选择，但能力不生效——信息被换成说书人的假话，改状态的效果与夜间遥控静默失效（见第 7 节）。这是关键：不能跳过他们，否则会泄露"你没被唤醒 = 你中毒了"的信息。

### 行动顺序表就是配置

`CharacterSkills.md` 末尾的行动顺序表可以**直接编译成插件的 `order` 字段**。表格里的"奇数行动值是自定义角色"注释也提示了：自定义角色可以插入到任意偶数行动值之间，不需要重排官方角色。

### 夜晚中途的角色转变与动态调度

夜序不是固定脚本，而是**每晚重算的行动表**（`ScheduledAction`：`order` / `owner` / `role` / `run`）。宿主先按所有玩家当前的真实角色生成基础表，再叠加两类修正：角色转变触发的自动补行动，以及插件经 `ctx.night` 发起的插入与禁止。

**角色转变补行动（自动规则）**——夜晚中途某玩家的角色发生转变（舞蛇人换角、巡山人变身等）时：

- 新角色的行动槽位今晚**尚未到达**（首夜查 `firstNightOrder`，其余夜查 `order`）：宿主自动插入新角色的行动，该玩家当晚**再次行动**，行动上下文按新角色构建（含新角色的插件状态）。玩家已经死亡时，只有新角色声明了 `actsWhileDead` 才补。
- 新槽位**已经过去**：当晚不补，从下个夜晚起按新角色行动。

**换角色的宿主入口与旧角色收尾**——所有按当前角色查表的分发（夜晚调度、白天总线、死亡触发、`onStatusQuery`、`passive`）在 `Player.role` 改写后立刻落到新角色；旧角色的钩子不再被调用。因此宿主必须经 `changePlayerRole`（`rules/role-change.ts`）换角，不能直接给 `Player.role` 赋值：

1. 先用**旧角色**的上下文调用旧插件的 `onAbilityLost`（`reason: 'roleChange'`）—— 病层、保护、登记这些持续效果由能力自己在这里收掉；换角不跑 `onDeath`（人没死），清理不能只写在死亡钩子里。
2. 再写 `Player.role`，新角色从下一次分发起接管。
3. 最后回调宿主；夜晚里接到 `NightScheduler.rescheduleAfterRoleChange`——先摘掉该座位今晚所有待跑条目（旧角色的角色动作，以及旧角色经 `ctx.night.insert` 加进来的动作），再按新角色补行动（规则见上）。

能力失效钩子照常套状态修饰层：旧角色醉/毒时钩子仍会跑，`releaseMalady` / `log` 这类记账动词照常生效。

插件面的换角动词是 `ctx.changeRole(target, role)`（§9）：先校验角色已注册，再走上面三步。换角补行动需要**当晚**的调度器，而死亡触发等钩子里没有夜晚表——引擎在主循环跑夜时把当前 `NightScheduler` 交给上下文工厂，由工厂回调 `rescheduleAfterRoleChange`；夜晚之外换角，回调空转（新角色从下一夜起正常排）。小恶魔自杀接任即走这条路（§11-12）。

**`ctx.night`（`NightControl`）**——只作用于当前夜晚，不跨夜：

```ts
// 驱魔人：选中一名玩家后读取其权威身份，自行判断"如果目标是恶魔"，成立则请求移除其今晚的行动
onNight: async (ctx) => {
  const target = await ctx.choose.player({
    prompt: '选择一名玩家',
    candidates: ctx.players.filter((p) => p.alive),
  });
  const truth = await ctx.query.truePerceive(target);
  if (truth.team === 'demon') ctx.night.suppress(target);
},

// 触发/借用型能力：今晚在指定槽位追加一段行动
ctx.night.insert(async (nightCtx) => {
  await nightCtx.learn({ type: 'borrowedAbilityPing' });
}, { order: 57 });
```

- **`suppress(target)`**：从今晚剩余行动表中一次性移除目标待执行的**自身角色**行动，之后不再绑定玩家——夜晚中途换角照常按新槽位补行动（被选中者可因其他角色的能力被再次唤醒）。显式 `insert` 的行动不受影响。校验在调用时进行：目标已无待执行的角色条目（已行动过或条目已不在），本次请求即空操作。不指明角色即可唯一定位：一名玩家今晚至多只有一条待执行的角色条目——行动表按当前真实角色重算，换角时旧条目先行摘除，`insert` 插入的条目又不受 suppress 影响。角色文本中的"如果…"条件由调用插件自行判断——经 `query.truePerceive` 读取权威真值，恶魔判定用 `team === 'demon'`（恶魔角色不止一类，判阵营即免逐类列举），条件成立才发起请求；第一方插件可信持有真相，防泄漏不作为接口形状的约束（§8）。
- **`insert(action, { order })`**：今晚在 `order` 槽位追加一段行动，行动以**发起插件自己的上下文**运行——不允许借其他玩家的上下文运行，否则 `ctx.self` 会泄漏其真实角色。槽位已经过去的 `order` 会被宿主拒绝（抛错）；同一槽位的多个行动按插入顺序执行。发起者在时段到达前死亡、且角色未声明 `actsWhileDead` 时，这段行动不执行；发起者中途换角色时，这条插入条目随旧角色的能力一起作废。
- **`awaken(target)`**：目标被复活后，按他现在的角色把今晚**尚未到达**的角色动作补回表里——和换角色补行动同一把尺子（时段已过就不补，从下一晚起正常排）。表里已经有一条该座位的待跑角色动作、目标其实还死着、表已封时都当没调用。`ctx.revive` 落实复活后由宿主接到这里（见第 6 节"复活"）。

### 首批夜行角色（已落地）

`packages/characters/src/minions/poisoner.ts` 与 `demons/imp.ts` 是第一批真正改状态的夜间动作：

- **投毒者（58/58）**：`ctx.choose.player` 从 `ctx.players` 选目标（含死者，角色文本不限制存活），`ctx.applyMalady` 下一层；目标与层 handle 一起写进按座位的 `ctx.state.poison`。层的时效由插件自管：`onDusk` 摘上一夜那层（在下一次入夜前），`onAbilityLost`（死亡 / 换角）兜底清理；两处都要求幂等。中毒者当晚与随后白天的能力由状态修饰层接管（信息换假、改状态动词静默失效）。
- **小恶魔（154）**：只有 `onNight`，首夜不行动；`ctx.choose.player` 选人后 `ctx.kill`，宿主自动给意图补 `demon-ability` 标签与座位来源。目标同样是全部玩家（含自己与死者）。**自杀接任已接线（2026-10-30）**：`onDeath` 只在事件来源是自己且带 `demon-ability` 标签时接管（处决、说书人下刀不触发），经 `query.truePerceive` 筛出存活且**真身为爪牙**的玩家作候选——登记结果不参与，登记成爪牙的陌客不算、登记成镇民的间谍仍算——由说书人经 `ctx.storyteller.decide` 挑一名，再 `ctx.changeRole` 改成小恶魔；没有存活爪牙时不开决策点、无人接任，该局按恶魔全灭正常结算。
- **管家（252/252）**：首夜与之后每夜用 `ctx.choose.player` 从除自己以外的全部玩家（含死者）里选主人，每夜覆盖写进 `ctx.state.butler.master`。真正的限制不在夜间：`passive.voteSettlement` 在计票结算时读这份记录，主人不在 `draft.ballots` 里就把管家自己的票改成 0。死亡保留记录（下一夜重新选），换角色在 `onAbilityLost` 里清掉。

三者都不在插件里判醉/毒：中毒的小恶魔照常选人，`kill` 由状态修饰层吞掉并回一个成功形状；被毒的投毒者拿到的是假层，`releaseMalady` 对不存在的层自然幂等；醉/毒的管家由宿主跳过 `voteSettlement`、不建上下文。

### 第二批纯插件角色（2026-11-06 已落地）

本批五个角色只写插件、不改 core。三条信息角色的载荷与判定见 §8「第三批信息角色」，这里只记非信息部分：

- **僧侣（88）**：每夜用 `ctx.choose.player` 从除自己以外的全部玩家（含死者）里选一名受保护者，写进 `ctx.state.monk`；`passive.deathImmunity` 只挡目标身上带 `demon-ability` 的意图，处决、说书人下刀与 `pierce` 都不挡（穿透仍由管道阶段 2 处理）。保护在 `onDawn` 与 `onAbilityLost` 清掉，不设中央登记表。
- **男爵**：没有运行时能力，只声明 `setup.outsiderDelta: 2`；外来者配比的校验与座位分配由 core 的准备期规则完成。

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
      const speaker = await ctx.query.perceive(event.player, 'alignment');
      if (speaker.alignment === 'good' && event.claim.includes(ctx.state.keyword)) {
        ctx.state.markedForConversion.push(event.player);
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
      ctx.state.usedSlayerShot = true;
      // 陌客可能被登记为恶魔，从而被猎手射杀
      const target = await ctx.query.perceive(guess.target, 'role');
      if (target.team === 'demon') {
        // 来源由宿主标成 ctx.self.seat；猎手不额外加标签
        await ctx.kill(guess.target);
      }
    },
  },
};
```

### 运行时语义（已实现）

白天运行时落在 `core/day/day-bus.ts`：`createDayBus(state, { registry, buildContext })` 返回一局一个的 `DayBus`，`emit(event)` 是唯一动词，另有一个结算入口 `settleVotes(draft)`。事件载荷沿用 `hooks.ts` 里插件钩子的事件形状（`NominationEvent` / `ExecutionEvent` / `PublicClaimEvent` / `VoteResultEvent`），加 `type` 判别符组成 `DayEvent` 联合；`dawn` / `dusk` 两种昼夜切换也放进同一张联合 —— 宿主在夜晚结算完、进入白天时 emit `dawn`，在处决结算完、入夜前 emit `dusk`，分发机制完全一致。

- **受众与顺序**：分发开始那一刻还活着的玩家快照，按座位序逐个询问；记录活读，被前面钩子带走的成员照常收到事件（上下文照实读出 `alive: false`）—— 与死亡管道阶段 4 同一条受众规则（他响应的事发生时他还在场，就该听到）。"只对活着的角色分发"（含 `onDawn` / `onDusk`）一律按分发开始那一刻计。角色未注册或未声明匹配钩子的成员直接跳过，不为它建上下文。
- **订阅表就是注册表**：没有独立的订阅 API —— 分发时按成员当前角色现场查表，插件在 `hooks.onNomination` 等处声明即视为订阅；草图中 `on()` 的"注册时自动挂接"由此落地为查表。总线内部不存一晚独有的状态，一局一个实例复用到终局。
- **上下文接缝**：`buildContext(player)` 与夜晚的 `NightContextBuilder`、死亡的 `DeathResolverDeps.buildContext` 同型；状态修饰层（§7）由它插入，总线只管分发。
- **公开条目随分发落账**（Logging.md §2.3）：`nomination { nominator, nominee }`、`publicClaim { seat, claim }`、`execution { seat }`、`voteResult { nominee, votes, result, tied, invalidated, adjustments }` 四类公开事件在分发**前**追加 public 条目 —— 事件先发生，钩子响应里写的条目按时间序排在它后面；逐票 `vote { voter, nominee, inFavor: true }` 没有插件钩子，由 `voting.ts` 在指针定格时直接落账。载荷只装座位号与声明原文（写侧纪律），角色 / 阵营不进条目。`publicClaim` 的 `claim` 原样落账，`roleGuess` 的 `target` 因此是 `PlayerRef`（带 `alive`），与网络命令 DTO 只收座位号不同；协议侧用 `publicClaimLogDataSchema` 单独建模日志载荷。`dawn` / `dusk` 不落条目：昼夜切换的公开条目是阶段状态机（game-loop）的记录点，它才知道确切的切换时刻，入夜 / 天亮的 day / phase 戳才盖得对。
- **计票结算是静默判词**：`settleVotes(draft)` 按座位序**串行**询问声明了 `passive.voteSettlement` 的存活角色；拥有者醉/毒时直接跳过、不建上下文（与 `passive.deathImmunity` 同一条判词规则）。`draft.ballots` 是逐票可变的在账名单，`votes` 默认 1；插件直接改写自己关心的票数（管家把主人的缺席折算成自己的 0，负数票能力把目标改成 -1），返回 true 则整项提名作废。询问有先后：先被问的插件改过的票数，后被问的读到的是改后的值。所有人问完才由投票模块统一重算总票数 —— 总票数因此可为负、也可能突破座位数，协议记录只要求安全整数。
- **逐票权重直接改写**：结算钩子不返回权重增量，而是拿到可变 `VoteBallot[]` 就地修改 `votes`。这样"这票算 0"与"这票算 -1"是同一个动作，不需要在默认 +1 上做减法，避免"负数票"被误算成"默认票减一"（实际是从 +1 改成 -1，净变化 -2）。引擎在结算后校验每张票与总票数都是安全整数，否则抛 `VotingError`。
- **错误上抛**：钩子按座位序串行 `await`，抛错原样上抛、后面的成员不再被询问 —— 与夜晚管线同一约定，房间层当命令错误报出去。
- **公开声明入口**：`day/public-claim.ts` 的 `submitPublicClaim(state, { player, claim }, { bus })` 只做宿主侧结构校验（座位存在、声明者存活、`roleGuess` 的目标座位存在），然后 emit。core **不核对**声明角色与玩家真实角色 —— 真假声明在公开条目与事件上完全一致，只有说书人能从真实角色看出声明无效（DemandDesign/05 §3.3.2）。
- **总线只分发、不裁断**：提名是否合法、处决要不要走死亡结算、投票流程都归宿主命令层。这块已落在 `day/` 树的四个模块里：`nomination.ts`（校验 → emit 提名 → 跑投票 → 落记录）、`voting.ts`（指针计票）、`execution.ts`（处决结算）、`public-claim.ts`（公开声明入口）；它们把事实落定、emit 事件，总线忠实转发。白天控制器（`day-controller.ts`）仍归 game-loop，core 不做。

刻意未包含：`dayEnd` 事件类型（白天收尾由 game-loop 的阶段迁移承担，没有钩子消费；逐票与计票结论已由 `vote` / `voteResult` 承载）；白天控制器（`day-controller.ts`，昼夜切换时机归 game-loop）。

### 投票流程（已实现，`voting.ts` / `execution.ts`）

线上投票采用**指针计票**，规则拍板如下，也是 `day/voting.ts` 的验收标准（与官方规则的差异均已注明）：

- **提名**：`day/nomination.ts` 的 `nominate(state, { nominator, nominee }, { bus, gateway })` 是一个命令：先校验（发起者存活；每人每天只能**发起**一次 / 只能**被提名**一次；被提名者可以是任何人——包括发起者自己与死者），再 emit `nomination`，然后当场开票，最后才把记录写进 `dayState.nominations`。投票挂起期间房间队列拒绝其他写命令，"同一时间只有一项提名" 由此结构性成立。提名的总次数上限不在这里卡 —— 何时结束提名阶段归宿主命令 / UI。`endNominations` 也不在 core 留"提名已结束"状态：上限未到之前 `nominate` 一直合法，`endNominations` 只是说书人推进白天流程的信号（2026-10-30 拍板）。**处决一旦发生，今天的提名即全部关闭**（`dayState.executedToday`，见下条），但白天不收尾：白天真正收尾仍是说书人的 `endDay` —— 结算处决、分发 `onDusk`、跑 `dusk` 检查点后置 `dayEnded`，此后白天命令关闭，等说书人用 `enterNight` 开夜。
- **指针计票**：指针从**被提名者的下一位**座位起（被提名者最后投票），按座位序顺时针扫**完整一圈**、不早停——即使赞成票已过门槛也走完全场，再统一判定。实现为**投票开始时一次性为全部有资格座位开立玩家决策点**（`kind: 'vote'`、`ownerSeat`、稳定 id `${gameId}:day${n}:n${seq}:vote:${seat}`），`DecisionGateway` 挂起、答案按 `decisionId` 旁路注入，与夜晚 `ctx.choose` 同一条等待管道。**没有弃票这个动作，也没有弃票这个状态**——座位只有"投了"与"没投"两态：正面答案只接受 `'inFavor'`，"没投"由房间层在指针到达时 `abandon` 决策点表达、core 逐座捕获为没投；超时无需任何注入。投了之后、指针转到该座位之前可**撤销**，撤销后仍可再投，指针到达前两态自由翻转、到达时定格当下状态。core 只见指针经过时定格的投票状态，不见时钟。
- **可见性：投了即时可见，指针经过定格**：玩家投出赞成票的瞬间，其他人就看到"他投了"，撤销同样即时可见；没投票的座位对外只有一个状态——"没投"，不存在也不需要区分"还没决定"与"决定弃票"。指针经过前可投、可撤、可再投，指针经过即**定格**——此后不可再改，定格时在账的票逐条公开落账（Logging.md 开放问题 4 的逐票公开，条目 `vote { voter, nominee, inFavor: true }`，顺序即指针顺序），被撤销的票未被定格、不落条目。一圈走完后追加一条 `voteResult { nominee, votes, result, tied, invalidated, adjustments }` 公开条目。定格前的实时投票状态是进行中投票的会话状态，经投影实时广播，投票结束即消散；日志与复盘事件流只留定格后的逐票条目。翻转过程与操作顺序对 core 不可见，确定性不受影响。
- **死人票**：死者保留投票权。每个座位**一次死亡获得一张一次性死人票**：**票被计数时消耗**——指针经过定格、票在账上才算计数，撤销发生在定格之前、未被计数不消耗（若定为"投出即消耗"，投了再撤会把死人票白烧掉，撤销对死者就没有意义）。票数落权威 `Player.votes` 记录：开局 `UNLIMITED_VOTES`（99999，活人想投就投），死亡管道落实死亡时置 1，`voting.ts` 在票被计数时扣减（哨兵不参与扣减，活人投票天然不消耗）。复活把 `votes` 翻回 `UNLIMITED_VOTES`，与 `alive` 对称翻转（§6"复活只改生死"指角色、阵营与病层），死人票的授予只发生在死亡管道一处——复活后再死重新置 1，"复活可重置"由此自动成立。指针扫过每个座位，但只为有资格者建决策点：存活玩家一律询问；死者仅当死人票未消耗（`votes > 0`）时询问，已消耗者没有投票入口，定格即"没投"。官方"终局三人群死人可投票"的特例由一次性死人票规则取代。
- **计票与门槛**：转完整一圈后统一判定——赞成票**大于或等于存活玩家数的一半（向上取整）**，且**严格多于今日此前的最高票**即通过；分母只数投票开始时还活着的玩家，死人票不改变门槛。此前最高票从 `DayState.nominations` 的 `votes` 字段取（`NominationRecord` 因此保留票数，而不只是结论）。**平票**（达到门槛但等于此前最高票）时本次记 `rejected`、并清空 `pendingExecution`——双方都不处决，后面的提名要**超过**这个平票数才能重新挂上待处决项。平票作废此前通过项时只清待处决项，不回写历史记录里的结论。
- **逐票与结论交给插件**：每张定格在账的赞成票直接落公开 `vote` 条目（没有逐票插件钩子），一圈走完后先把可变 `ballots` 交给 `passive.voteSettlement` 结算，再重算总票数、门槛与平票，最后 emit `voteResult`（`onVoteResult`，携带按指针顺序的只读 `ballots` 与 `invalidated`）。结算钩子可把某张票改成 0（管家：主人没投）或 -1（负数票能力）；任一人返回 true 则整项作废，票数归零、结论记 `rejected`、`tied` 为 false。公开条目 `voteResult` 额外带 `adjustments`（所有 `votes !== 1` 的票），让复盘能从逐票 +1 的条目还原最终票数；归零的票数进 `dayState.nominations` 后不会挡住后续提名。死人票在定格时已消耗，即使被结算改成 0 / -1 也不退还。需要"谁投过票"的角色在 `onVoteResult` 里读 `ballots` 记账；钩子抛错按总线约定上抛。
- **处决**：`day/execution.ts` 的 `settleExecution(state, { bus, deathResolver })` 读 `dayState.pendingExecution`，向死亡结算管道提交 `kill(target, { tags: ['execution'], sourceSeat: null })`，阻止与仲裁（和平主义者、魔鬼代言人）照走五阶段，所以**处决 ≠ 必然死亡**。死亡管道跑完、待处决项清空后 emit `execution`（圣徒等已在 `onDeath` / `onExecution` 记账），再为每一个真正死掉的人（含连锁）补一条公开 `deathAnnounced { seat }`。没有待处决项时返回 null、不 emit；"今日无人被处决"的公告归宿主命令层，`endDay` 是这条公告对应的命令时机（core 不代写公告）。**处决一旦结算就置 `dayState.executedToday`**：无论被处决者最终是否死亡，今天的提名都到此为止（包括贞洁者这类提名现场的立即处决）；白天本身不随着处决自动结束，`onDusk` / `dusk` 检查点 / `dayEnded` 仍由说书人的 `endDay` 手动推进（2026-11-12 拍板）。每天最多处决一人（官方默认）。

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

`DeathIntent` 由宿主构造，携带能力引用、来源座位（`sourceSeat`，引擎/说书人直接下刀时为 `null`）与标签（如 `demon-ability`、`pierce`）。来源只给座位号，不带来源的角色/阵营——角色真相照旧经 `query.truePerceive` 读取（§8）。士兵、茶艺师等被动免疫的规则判定仍只依据目标与标签，`sourceSeat` 只是可见的附加信息。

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

管道按目录规划落在 `core/death`（`death-resolver.ts` + `stages/`），五阶段（另加阶段 2.5 的代死询问）的实现语义如下：

- **阶段 1（收集阻止）**：向每一名**存活**玩家的 `passive.deathImmunity` 逐个询问，ctx 为该玩家自己的上下文，钩子从 `ctx.self` / `intent.target` / `intent.tags` / `intent.sourceSeat` / `phase` 里取判断依据——士兵判目标是自己加标签含 `demon-ability`（已落地：`packages/characters/src/townsfolk/soldier.ts`，处决与说书人下刀不挡），茶艺师判目标是受保护的邻居，僧侣（已落地：`packages/characters/src/townsfolk/monk.ts`）/旅店老板判目标是否在自己今晚写进 `ctx.state` 的名单里。**这是纯判词，不得有副作用**：阶段 1 询问所有存活玩家，带副作用的代死/转嫁走阶段 2.5。**保护没有中央登记表**：谁护了谁、什么时候撤销都由角色插件自己的 `ctx.state` 记录，插件在 `onDawn` / `onDusk` / `onAbilityLost` 里清自己的名单；核心不存 `until`，也不在阶段切换时扫场。说书人通过插件写入的行动日志了解谁受保护。**醉/毒的玩家不被询问**：这是不需要玩家选择的静默能力，按 §7 的唯一标准直接不生效（茶艺师不保护、僧侣/旅店老板的保护也不生效）；不询问也不建上下文。询问集合在收集开始时快照：连锁死亡中途带走的玩家仍会被问到（记录是活对象，上下文照实读出 `alive: false`）。穿透意图也照常询问（见阶段 2）。
- **阶段 2（仲裁）**：`pierce` 标签（刺客式"即使因为任何原因让他不会死亡"）**使阻止无效但不跳过询问**——免疫照常被逐个询问，钩子与正常免疫不可分辨，玩家无法从询问流程分辨穿透与被尊重的免疫（与 §4"醉酒玩家仍被唤醒"同一防泄露原则）；仲裁无视阻止结果，目标死亡，`preventedBy` 为空。穿透意图也不进阶段 2.5：代死不能取代原目标死亡，替死只会多死一人。
- **阶段 2.5（代死询问）**：阶段 2 判定死亡要落实、且意图不带 `pierce` 时，宿主只向**死者自己的**角色插件询问 `hooks.onWillDeath(ctx, intent, phase)`——"即将死亡"是死者自己的事，不广播给全场。返回 true 表示这次死亡被替代/处理掉（镇长经说书人挑替死者，再用 `ctx.kill` 提交替死意图；替死作为连锁递归走完整管道），宿主把它记进 `preventedBy`，本次原目标不死亡；返回 false 则照常落实。**保护天然优先**：阶段 2 已判 prevented 时根本不会问到这里，所以僧侣护住镇长时不会再触发代死。钩子从原 intent 读到 `sourceSeat` 与 tags；要按规则把死亡仍归因于原来源（贤者/唱诗男孩看的是"杀死你的那个恶魔"），提交替死时显式带上 `sourceSeat: intent.sourceSeat` 与 `tags: intent.tags`——来源不做隐式继承，月之子式的新起因才不会被算到当初杀他的恶魔头上。**穿透不询问**：`pierce` 是"即使因为任何原因让他不会死亡"，代死在本阶段之前就被跳过；该钩子只有说书人可见，跳过不构成玩家可观察的泄漏。**醉/毒的死者不被询问**，与阶段 1 同一条静默判词规则，不建上下文。
- **阶段 3（执行死亡）**：死亡真值就是 `Player.alive = false`；死亡时点与原因不落状态（意图 tags 与引擎事件日志承载）。对已死玩家提交 kill 是彻底的空操作——不询问、不触发、不构建上下文，返回空 outcome；意图按座位号解析权威记录，`PlayerRef` 快照的 `alive` 字段不参与判断。
- **阶段 4（死亡触发）**：先死者的 `onDeath`，随后死者的 `onAbilityLost`（`reason: 'death'`，收掉能力留下的持续效果；永久性病层是例外——酒鬼的醉属于身份，只在换角色时解除，见 §10），再其余玩家的 `onOtherDeath`（座位序）。受众为"死亡发生时存活"的玩家快照：连锁死亡在轮到之前带走某玩家，他仍会收到通知（他响应的死亡发生时他还活着）。`DeathEvent` 携带死亡后快照 `{ seat, alive: false }`、意图 tags、`sourceSeat`（引擎/说书人直接下刀为 `null`）与死亡发生时所在的 `phase`（`'night' | 'day'`；处决与说书人白天直接下刀都是 `day`）。认知覆盖角色（酒鬼）在这一阶段把 `onDeath` / `onOtherDeath` 转给伪装插件；转发发生在 `onAbilityLost` 之前，而死亡这一路不摘酒鬼的醉层（只在换角色时解除，见 §10），所以唤醒照常发生，转发出去的 `learn` 仍被换成假话（§7）。
- **阶段 5（连锁死亡）**：没有独立的连锁 pass。阶段 1/4 期间经 `ctx.kill` 提交的意图**当场递归**走完整管道（`kill` 返回该意图的 `DeathOutcome`，插件可读），父结算用 frame 记录直接子意图，并把子 outcome 的全部死亡拼进自己的时间线。聚合规则：`actuallyDied` 是按时间序的全量死亡（含传递连锁）；`preventedBy` 只描述本次意图自身的阻止（连锁的阻止在其各自 outcome 里）；`chainTriggered` 只列直接子意图，更深的链沿子 outcome 逐层可见。对已死玩家的连锁提交仍计入 `chainTriggered`，只是不产生死亡。

**引擎接缝**：`DeathContextBuilder`（与夜晚的 `NightContextBuilder` 同型）由引擎组装完整 `PluginContext`；其中 `ctx.kill(target, opts)` 映射为 `submit({ target, source, sourceSeat: opts.sourceSeat ?? ctx.self.seat, tags: [...宿主能力标签, ...opts.tags] })`——宿主把发起能力自身的标签（如恶魔的 `demon-ability`）和提交者座位加在意图上，插件只补额外标签；代死类能力用 `opts.sourceSeat` 显式覆盖来源。`source`（`AbilityRef`）对管道不透明，管道不读它。

### 复活（已实现）

复活**不走五阶段管道**：没有可阻止、可仲裁的阶段，也没有连锁，所以 core 只提供一次权威翻面（`core/revival/`）。`ctx.revive(target)` 按座位号现读权威记录——目标已死就把 `Player.alive` 翻回 `true`，并追加一条 storyteller 日志 `revival { seat }`；目标本来就活着则是彻底空操作（不记日志、不回调），与 `kill` 对已死者的空操作对称。`PlayerRef` 的 `alive` 快照不参与判断。

复活只改生死：角色、阵营与病层原样保留（死亡时该清的层已由施加方在 `onAbilityLost` 里清过），复活者之后可以再次死亡。唯一跟着 `alive` 一起翻转的是可用票数（§5"死人票"）：复活把 `Player.votes` 翻回 `UNLIMITED_VOTES` —— 活人票数无限，再死时由死亡管道重新置 1。谁有资格复活、目标是不是镇民这类条件由调用方插件自己判断（信任模型与 `kill` 一致）。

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
2. 再调用死者的 `onAbilityLost`，收掉能力留下的持续效果（病层、保护、登记……）
3. 再触发**其他人的**响应能力（祖母、农夫、罂粟种植者、心上人、理发师、瘟疫医生）
4. 最后处理**连锁死亡**（递归回到阶段 1）

这个顺序保证了"死者先知道自己死了、做完死亡时能力，再结束能力、触发别人的响应"，符合规则书的叙述顺序。

---

## 7. 状态修饰层（醉酒/中毒）

**唯一标准**：醉/毒的玩家会以为自己是清醒的，照常完成整条能力选择（侍女照样选两名玩家），但能力不生效——信息类能力得知的是错的信息（由说书人给出）；不需要询问玩家的静默能力直接不生效（茶艺师不保护、镇长不代死）。

**醉酒和中毒不是事件，是能力的"失真滤镜"**。

```ts
function applyStatusModifiers<C extends PluginContext>(ctx: C, owner: Player): C {
  if (!hasAnyMalady(owner)) {
    return ctx; // 没病就是原上下文，连包装都不包
  }

  return {
    ...ctx,
    night: silentNightControl(), // insert / suppress / awaken 全部空操作
    learn: async (info) => {
      // 真信息只作参照发给说书人；编回来的假话过门槛才送达。
      const fake = validateFakeInfo(
        await ctx.storyteller.generatePlausibleLie({ seat: owner.seat, truth: info }),
      );
      return ctx.learn(fake);
    },
    kill: async (target) => ({
      // 静默失效：反馈与成功一致（§8 已拍板），不触碰死亡管道、不开决策点。
      // 下面是存活目标的形状；已死目标返回空 outcome，查无此座抛
      // DeathPipelineError（校验从略）。
      actuallyDied: [{ seat: target.seat, alive: false }],
      preventedBy: [],
      chainTriggered: [],
    }),
    revive: async () => {},
    changeRole: async () => {}, // 静默 no-op；查无此座仍抛 RoleChangeError
    applyMalady: async () => ({
      // 假层：形状合法，但不进任何人的层栈。
      applierSeat: owner.seat,
      applierAlignment: owner.alignment,
    }),
    purify: async () => {}, // 静默 no-op；releaseMalady 不在这里，见下
    query: {
      ...ctx.query,
      status: async (target) => {
        // 应答链照常运转（包括查自己），其结果只作说书人的参照；
        // 问题开成说书人决策点，答案过 schema 门槛回来（§8 第 5 条，已拍板）。
        const reference = await ctx.query.status(target);
        return ctx.storyteller.decide({
          type: 'freeform',
          prompt: fakeStatusPrompt(owner.seat, target, reference),
          schema: fakeStatusSchema,
        });
      },
    },
  };
}
```

### 关键点

- **玩家不知道自己是酒鬼**（酒鬼角色本身）。所以装饰器必须完全透明：玩家看到的界面、得到的反馈都像是能力生效了，但实际结果被替换。`choose` 原样透传——选择本身照常发生，插件不会从"没被要求选择"察觉异常。
- **说书人生成假信息**是核心机制。这需要说书人层（可以是 AI、可以是人）能理解"什么样的答案是合理的谎言"。
- **管辖面 = 能力的效果面**，分三类：① **信息出口**——`learn` 的内容、`query.status` 的答案换成说书人的假信息；② **改状态的效果**——`kill` / `revive` / `changeRole` / `applyMalady` / `purify` 静默失效，`night.insert` / `suppress` / `awaken` 也一并吞掉（调度增删补同样是能力效果；`hooks.onNightSchedule` 是例外——排期回答"谁本夜该被唤醒"，在管线里不套修饰层，见 §4）；③ **不需要询问玩家的判词**——`passive.deathImmunity` / `passive.voteSettlement` 不被询问、`hooks.onWillDeath` 不运行、`hooks.onStatusQuery` / `onPerceiveQuery` 不运行。`perceive` / `truePerceive` / `trueStatus` / `candidates` 是插件内部计算的输入，普通醉/毒不在输入通道上造假（拦截能力留给认知覆盖，酒鬼的妄想由修饰层维持）；`releaseMalady` 与 `log` 是记账而非能力效果，照常生效。问不问说书人的取舍原则见 §8"与醉酒/中毒的关系"。
- **判词类能力为什么是"不询问"而不是"调用后丢掉结果"**：passive / onStatusQuery 的返回值直接被 core 消费，修饰层够不到；而且它们内部可能经 `ctx.query.status` 开决策点、经 `ctx.log` 留痕，调用本身就会给一条已经失效的能力留下痕迹。所以由 core 在消费点直接判病、不询问。
- **可见的唤醒转发，被动与判词不转发**：酒鬼这类认知覆盖角色的伪装能力，在效果面上全部由醉/毒修饰层接管（信息换假、效果静默）；但"被唤醒"是玩家可感知的事实，不能因为醉酒而消失——夜晚行动由 `onNightSchedule` 每夜补插（§4），死亡触发则由酒鬼在自己的 `onDeath` / `onOtherDeath` 里转调伪装插件的同名钩子（`onDeath` 先于 `onAbilityLost`，而酒鬼的醉层不随死亡解除，转发出去的 `learn` 因此仍是假话）。`passive`、`onStatusQuery`、`onPerceiveQuery`、`winCondition` 不是玩家目睹的触发或判词，不转发：它们由真实角色消费，醉着自然静默。这条边界同时挡住"让玩家从没被唤醒推断出自己醉了"的信息泄露。
- **保护状态**（僧侣 / 旅店老板 / 茶艺师）是**死亡结算管道的输入**（见第 6 节），但**不是上下文动词，也没有中央登记表**。三者都走 `passive.deathImmunity`：僧侣 / 旅店老板在夜间行动里把“今晚护了谁”记进自己的 `ctx.state`，阶段 1 自查 `intent.target` 是否在名单里；茶艺师直接按邻居关系判断。保护的生命周期由设置的插件自己管——`onDawn` / `onDusk` / `onAbilityLost` 里清自己的名单，核心不存 `until`、不需要 game-loop 到期清理。醉/毒时 `passive` 不被询问，保护自然不生效；说书人通过插件写入的行动日志了解谁受保护。
- **醉酒和中毒的区别**：没有机制差别——同一套"能力失效 + 收到假信息"，唯一区别是**施加者阵营**：善良施加记为醉酒，邪恶施加记为中毒。数据层因此只有一套层数模型（见下），标签纯派生。

### 状态的定义与查询（已拍板）

**数据模型**（`domain/status.ts`，挂在 `Player.status`）：醉酒/中毒的每次施加是一个**层**（`MaladyLayer`：施加者座位，null 为说书人代施——那是宿主专用路径，插件下的层一律记自己的座位，保住"谁下谁摘"；施加时刻的施加者阵营快照）。标签不落盘——`maladyFor` 从阵营派生（善良→醉酒、邪恶→中毒），存阵营快照使舞蛇人换阵营后，先前施加的恶意保留原施加者的记法。多个角色可以叠加施加同一名玩家，**任一层存在即视为醉酒/中毒，仅当层数清零才解除**。**层不存失效时机——解除由施加方插件全权负责**：时间型的在宿主分发的 `onDawn` / `onDusk` 钩子里自己摘（只对活人分发），事件型的在自己收到钩子事件时摘；能力失效（死亡或换角色）时，谁下了病，谁在自己的 `onAbilityLost` 里逐个 `releaseMalady` 摘干净——下给了谁由插件自己记（`ctx.state` 存下 target + handle），core 不替插件全场扫描。死亡由死亡管道在 `onDeath` 之后自动调用，换角色由 `changePlayerRole` 在改写角色之前调用；直接给 `Player.role` 赋值会跳过清理。说书人代施的层归宿主管——"施加者死了还得接着生效"的病（心上人被杀一类）由宿主代下并管时长。插件面的病操作由宿主经 `createMaladyActions`（`status/malady-actions.ts`）拼进上下文：`applyMalady`（以自己座位 + 当下阵营快照施加，返回的层对象即 handle）、`releaseMalady`（按 target + handle 定向摘自己下的某一层——同一角色两个能力各下一层、活法不同时用；摘到别人的层抛 `MaladyReleaseError`，重复解除或目标对不上则幂等）与 **`purify` 直接清除**（映射 `clearMaladies`，净化类保护技能整栈清空——带标签只清醉酒或中毒一栈，不带则全清；清的是别人的手笔，不设归属门槛）。**层数下限为 0**：任何移除对空栈或不存在的层都是无操作，不存在负层。死亡真值仍是 `Player.alive`，不做层。

**状态查询**（`query.status`，运行时在 `status/status-resolver.ts`）：能力问"他醉了吗 / 死了吗"拿到的**不是存储真值**。宿主先算权威真值 `statusOf`（`{ alive, drunk, poisoned }`），再交给**被问玩家**的角色插件应答——`hooks.onStatusQuery(ctx, { askerSeat, truth })` 返回的值整体替换为答案，未声明该钩子的角色透传真值；应答运行在被问玩家自己的上下文上（`ctx.self` 即被问者）。"可能被当作还活着"一类的登记（尸妖）就落在这一层。询问方自身醉酒/中毒时，最终答案被本节装饰器整个替换成说书人生成的假值（§8 第 5 条，已拍板）——应答链照常运转，其结果只作说书人生成假值的参照。**被问玩家自己醉/毒时，应答能力不生效**：宿主不调用 `onStatusQuery`，直接回 `statusOf` 真值（醉僵王不再登记成活人）；连上下文都不建——失效的应答者不该再去开决策点。

**三类受众**：状态查询按"谁在看"分三类，通道各不相同——**给其他玩家看**走 `query.status`（上面的登记视图）；**给说书人看**不走查询面，view 层的 storyteller-view 直接消费 `statusOf` / `Player.status` 投影；**给自己看不设查询通道**——`ctx.self` 刻意不携带 malady 真值，`query.status(ctx.self)` 查到的是"经自己插件应答的登记值"而非特权真值，玩家对自身恶疾的认知只来自能力叙事（自己选了谁）与 §7 修饰层的认知覆盖。确需真值的第一方能力用 `query.trueStatus`（对称 `truePerceive`，登记应答不生效）。普通醉/毒不在真值通道上造假——糊弄只发生在对玩家的出口（§8 第 5 条）；包裹层拦截真值通道的能力留给认知覆盖（酒鬼的妄想由修饰层维持）。

### 运行时语义（已实现）

落在 `core/status/apply-status-modifiers.ts`：`applyStatusModifiers(ctx, owner)` 对带着醉/毒的拥有者返回包装后的上下文，没有病就原样返回同一个对象——病层读权威 `Player` 记录（`hasAnyMalady`），醉与毒没有机制差别，同时醉且中毒也只包一层。包装是普通对象展开，不是草图期的 Proxy：上下文都是纯数据对象，展开语义一致。`PluginContext` / `QueryContext` 的每个键都在修饰层里显式归类，新增动词而没归类时文件底部的编译期断言直接失败，堵住"默认透传"的静默回归。各效果面的行为如下：

- **`learn` 被替换**：真信息装进 `PlausibleLieRequest { seat, truth }` 发给 `ctx.storyteller.generatePlausibleLie`，编回来的假话过 `validateFakeInfo` 门槛后才经真 `learn` 送达。引擎接线（已落地）把 `generatePlausibleLie` 翻译成 DecisionGateway 的自由格式决策点（kind `'storyteller'`，`parse` 挂 `validateFakeInfo`），与 `decide` 同一条等待管道；门槛在修饰层送达前再验一道兜底——说书人实现绕开网关直接回答时，坏答案抛 `FakeInfoError` 变成响亮的错误，而不是送达玩家的"假话"。说书人要不要被问，由插件自己的控制流决定（条件不满足就不调 `learn`，自然不问）。
- **`query.status` 的答案被替换**：应答链照常运转（登记层照旧应答，包括查自己），其结果只作说书人的参照；问题原样开成自由格式决策点（`schema` 挂 `fakeStatusSchema`），说书人参照真实状态编一条形状一致的假值，答案过门槛回来整体替换（§8 第 5 条已拍板）。机械失败（查无此座的 `StatusQueryError`）原样上抛，不在糊弄之列。被问者自己醉/毒时走另一条路：应答能力不生效，`status-resolver` 直接给真值，不进入本装饰器的假答案分支。
- **`kill` / `revive` / `changeRole` / `night.insert` / `night.suppress` / `night.awaken` 静默失效**：不碰死亡管道与夜晚调度表、不开决策点（成功反馈机械可造，§8 已拍板）。`kill` 返回与成功一致的假 `DeathOutcome`：目标存活时在死亡时间线上、无阻止者、无连锁；目标已死时为空 outcome —— 所有角色都可能对死者开刀（制造"无人死亡"的假象、避免玩家看起来假死），真管道对已死者是早退空操作（§6 阶段 3），假反馈不能凭空报一次死亡。查无此座照旧抛 `DeathPipelineError` / `RevivalError` / `RoleChangeError`，与 `applyMalady` 的 `StatusQueryError` 同属机械失败。`revive` 正常 resolve、不做任何事；`changeRole` 不改角色、不调旧角色 `onAbilityLost`、不通知宿主重排（未注册角色在病中无法校验，一并吞掉——插件不能从"没报错"推断出自己没病）；夜间遥控的三个方法都变成空操作，连"时段已过 / 表已封"的机械失败也不抛——插件不该从遥控失败推断出自己病了。
- **透传的动词**：`perceive` / `truePerceive` / `trueStatus` / `candidates`（登记与真值是插件内部计算的输入，醉了的占卜师照样要有人登记成干扰项）；`ctx.storyteller.decide`（插件的裁定请求不是被替换的输出）；`log`（行动记录，不是能力输出）；`choose`（玩家的选择本身，照常发生）；`ctx.state`（插件记账，清理契约靠它）。
- **病操作按"效果 / 记账"拆开（已拍板）**：`applyMalady` / `purify` 算能力效果，随静默失效一并吞掉——醉玩家下病不算数；`releaseMalady` 是层的时长与清理记账，不是能力效果，照常生效。清理契约跑在 `onDawn` / `onDusk` / `onAbilityLost` 上，而这些钩子拿到的是同一个被包装的上下文——拦掉 `releaseMalady` 会让醉着死掉或换角的施加者永远摘不掉自己的层。被吞的 `applyMalady` 返回形状合法的假层（`applierSeat` 记自己、阵营快照记当下），但不进任何人的层栈；插件之后在 `onAbilityLost` 里拿它解除时，`removeMalady` 按引用相等自然幂等。查无此座的机械失败照旧抛（`applyMalady` 抛 `StatusQueryError`，`kill` / `revive` 分别抛 `DeathPipelineError` / `RevivalError`；修饰层用 `ctx.players` 的座位表校验——它带权威生死，假 `kill` 靠它把已死目标折成空 outcome），不在糊弄之列。
- **判词类效果由 core 在消费点跳过**：`collectPreventions` 不询问醉/毒的 `passive.deathImmunity`（茶艺师不保护、僧侣/旅店老板的保护也不生效），阶段 2.5 不询问醉/毒死者的 `hooks.onWillDeath`（镇长不代死），`settleVotes` 不询问醉/毒的 `passive.voteSettlement`（军团不生效），`createStatusResolver` 对醉/毒的应答者直接回真相（醉僵王不登记成活人），`createPerceiveResolver` 对醉/毒的被查者直接回真相（醉陌客不再被当作邪恶）。不询问也不建上下文——判词钩子内部可能经 `ctx.query.status` 开决策点、经 `ctx.log` 留痕。

**接线位置**：core 在把上下文交给插件之前统一套层——夜晚管线（`runNight`）、白天总线（`createDayBus`）、死亡触发（`runDeathTriggers`）与换角色入口（`changePlayerRole`）各一处；判词类效果在消费点直接判病（`collectPreventions` / `settleVotes` / `createStatusResolver` / `createPerceiveResolver`）。上下文构建器（`NightContextBuilder` / `DayBusDeps.buildContext` / `DeathResolverDeps.buildContext` / `RoleChangeDeps.buildContext`）只负责拼装，不再负责包装，避免套两层。`generatePlausibleLie` 的网关翻译已由 `engine/context.ts` 落地（见上）。

### 为什么不是中间件

如果把醉酒做成中间件，中间件需要：

1. 拦截能力的调用
2. 知道能力的"真输出"是什么
3. 生成一个"假输出"替换

第 2 步是致命的：中间件层不应该知道每个能力的具体语义。装饰器模式把"污染"下推到能力调用的上下文里，能力本身仍然正常执行（只是拿到的是假数据），耦合更低。

---

## 8. 感知与登记层（真相/登记/假信息）

官方规则里有一类效果不是"能力"，而是**对"能力看到什么"的改写**：

- 陌客"可能会被当作邪恶阵营、爪牙角色或恶魔角色"；
- 间谍"可能会被当作善良阵营、镇民角色或外来者角色"；
- 占卜师始终有一个被当作恶魔的干扰项；
- 中毒/醉酒玩家的能力会返回假信息。

如果在插件里直接写 `player.role.team` 或 `player.alignment`，陌客、间谍、干扰项会全部失灵；如果把这些判断硬编码进每个插件，规则又会散落到各处。所以把"关于其他玩家的信息"分成三层：

| 层 | 内容 | 谁可见 |
|---|---|---|
| 真相层 | `GameState` 中的真实角色、阵营、生死 | 宿主内部（调度、胜负、实际死亡结算）；第一方插件经 `ctx.query.truePerceive` 只读访问 |
| 登记层 | 能力查询时，说书人裁定的"该玩家被当作谁" | 通过 `ctx.query`，按查询者分别裁定 |
| 假信息层 | 醉酒/中毒时，替换后返回给玩家的答案 | 通过 `ctx.learn` / `ctx.query.status` 装饰器 |

### 插件侧契约

`ctx.players` 与白天事件里的玩家都是 `PlayerRef`——**座位号即局内身份**（开局后冻结、永不重排，见 ProjectStructure.md §15-9），不携带 `role` / `alignment` 字段。插件经 `ctx.query` 获取两类信息：`perceive` 返回登记结果（谎言本身是规则机制，不是保密手段），`truePerceive` 返回权威真相——第一方角色插件可信持有真相，角色文本里的条件判断（"如果目标是恶魔"）在插件内完成，对外边界由"核心只经 `learn` 向前端发送信息"守住：

```ts
interface PlayerRef {
  seat: number;
  alive: boolean;
}

interface QueryContext {
  /** 当前剧本里某队伍的角色 id（只含已注册角色）；给"被当作某类角色"的裁定构造候选 */
  roles(team: Team): Promise<RoleId[]>;
  /** 登记结果：可能被当作其他角色/阵营；由被查者插件的 onPerceiveQuery 应答，需要裁定就问说书人。`reading` 指明本次读哪一面（role = 角色/队伍，alignment = 阵营），应答者只裁定这一面 */
  perceive(player: PlayerRef, reading: 'role' | 'alignment'): Promise<PerceivedPlayer>;
  /** 权威真相：state 与注册表中的原值，登记规则不生效；第一方插件判断角色文本条件用 */
  truePerceive(player: PlayerRef): Promise<TruePlayer>;
  /** 状态的登记视图：alive / drunk / poisoned。宿主算真值后由被问玩家的角色插件应答（hooks.onStatusQuery），未必是真值；查自己也走这条路（经自己插件应答，非特权真值） */
  status(player: PlayerRef): Promise<PlayerStatus>;
  /** 状态的权威真值：登记应答不生效，与说书人视图同源（宿主侧 statusOf）；给自己看不设通道（见 §7 三类受众） */
  trueStatus(player: PlayerRef): Promise<PlayerStatus>;
  /** 按登记结果筛选候选，用于"得知一名镇民"这类信息生成 */
  candidates(filter?: CandidateFilter): Promise<PlayerRef[]>;
}

interface PerceivedPlayer {
  seat: number;
  role: RoleId;          // 登记后的角色，未必是真实角色
  team: Team;
  alignment: Alignment;
}

interface TruePlayer {
  seat: number;
  role: RoleId;          // 权威角色，登记规则不生效
  team: Team;
  alignment: Alignment;
}

interface CandidateFilter {
  team?: Team;
  alignment?: Alignment;
  role?: RoleId;
  exclude?: number[];    // 座位号
  includeDead?: boolean;
}

type RegistrationOption = { role?: RoleId; team?: Team; alignment?: Alignment };
```

约束：

- `ctx.self` 额外携带真实 `role`（玩家知道自己的角色）；认知覆盖（酒鬼/疯子/提线木偶）由状态修饰层替换，不经过登记层。其余玩家的真相经 `truePerceive` 开放给第一方插件：醉酒/中毒的状态修饰层包裹整个 context（§7），仍可拦截其查询，能力"失灵"机制不受影响。
- 登记由**被查玩家自己的插件**经 `hooks.onPerceiveQuery(ctx, { askerSeat, reading, truth })` 应答，运行时在 `perception/perceive-resolver.ts`。返回的是整体替换的 `PerceivedPlayer` 快照，不是补丁。`reading` 指明本次查询读哪一面：`role`（角色/队伍）或 `alignment`（阵营）；应答者只裁定这一面，另一面保持 `truth`。消费方直接读对应字段，不要从 `role` 反推队伍。
- **角色/队伍与阵营按查询面分别裁定**：陌客的能力文案是"可能被当作邪恶阵营、爪牙角色或恶魔角色"。其他人**查阵营**时，说书人只决定善良/邪恶，角色与队伍仍是陌客/外来者；**查角色**（含查"是不是爪牙/恶魔"）时，说书人决定这次被当作谁——真相角色（陌客），或当前剧本里的某名爪牙/恶魔，队伍随角色确定。两条路径互不牵连：同一次能力里可以先查到"邪恶的陌客"，再查到"被当作小恶魔"两个独立结果。间谍对称：查阵营只决定善良/邪恶，查角色只决定间谍/镇民/外来者。**队伍不能脱离角色单独登记**：只答了队伍时，插件再开一个 `chooseRole` 从该队伍里追问具体角色，避免送葬者/守鸦人读到"队伍是恶魔、角色还是陌客"的错位快照。候选由 `query.roles(team)` 从当前剧本的已注册角色里取。间谍/陌客共用的流程在 `packages/characters/src/register-as-role.ts`。
- 没写应答者就透传真相。**被查者自己醉/毒时宿主不调用应答者**，直接回真相，也不建上下文（登记能力不生效，§7）；**死者照常应答**——间谍/陌客死后仍可能被当作别的角色。
- 登记与**查询者**绑定，不是全局的：应答者拿到 `askerSeat`（要按询问者角色分支就自己经 `truePerceive` 查），占卜师干扰项一类的查询者专属效果由查询者插件自己覆盖结果即可，不会让该玩家在所有能力里都被当作恶魔。
- 宿主校验应答的 `seat` 与 `role`：座位对不上、角色没注册都抛 `PerceiveQueryError`。队伍/阵营本身不做一致性校验：角色面由插件从 `role` 推出 `team`，阵营面只改 `alignment`；二者是独立裁定。
- **登记裁定答案的门槛**：`registerPlayer` 的答案必须是某条 `allowed` 的**逐维子集**——答案里出现的 `role` / `team` / `alignment` 都要在那条选项里出现且相等，`allowed` 没写的维度不能自行补上；`allowed` 非空时答案不能为空（至少选一个维度），`allowed` 为空表示插件不设限。说书人只能从插件给出的登记菜单里挑，不能替插件发明它没允许的登记结果。
- 一次能力结算内，同一（询问者, 座位, 当时角色, 读取面）的应答结果缓存复用；真相直通与醉/毒直通不缓存，按查询时点读取。不同能力之间独立裁定，角色面与阵营面也各自独立。
- 每次问说书人的登记裁定都是一个决策点，写入事件日志。回放时直接重放裁定结果，不再重新询问说书人。应答者固定返回（`always`）时没有决策点，但结果仍应在能力日志里留痕（引擎接线时落实）。
- `truePerceive` 是真相通道：不跑应答者，不受登记影响。

```ts
// 陌客：查阵营只决定善良/邪恶，查角色只决定陌客/某爪牙/某恶魔；
// 两条路径各自独立。完整实现见 packages/characters/src/register-as-role.ts。
const recluse: CharacterPlugin = {
  id: 'recluse',
  team: 'outsider',
  hooks: {
    async onPerceiveQuery(ctx, { reading, truth }) {
      if (reading === 'alignment') {
        const chosen = await ctx.storyteller.decide({
          type: 'registerPlayer',
          prompt: '陌客这次被当作什么阵营？',
          player: ctx.self,
          allowed: [
            { role: truth.role, team: truth.team, alignment: truth.alignment },
            { role: truth.role, team: truth.team, alignment: 'evil' },
          ],
        });
        return { ...truth, alignment: chosen.alignment ?? truth.alignment };
      }

      const minions = await ctx.query.roles('minion');
      const demons = await ctx.query.roles('demon');
      const chosen = await ctx.storyteller.decide({
        type: 'registerPlayer',
        prompt: '陌客这次被当作什么角色？',
        player: ctx.self,
        allowed: [
          { role: truth.role, team: truth.team }, // 保留真相：陌客 / 外来者
          ...minions.map(role => ({ role, team: 'minion' })),
          ...demons.map(role => ({ role, team: 'demon' })),
        ],
      });
      // 实际实现还会在答案只给队伍时追问 chooseRole。
      return {
        ...truth,
        role: chosen.role ?? truth.role,
        team: chosen.team ?? truth.team,
      };
    },
  },
};

// 占卜师干扰项是查询者自己的能力：在占卜师插件里把自己的干扰项
// 覆盖成恶魔即可，只对它自己的查询生效，不需要 observer 侧通用登记面。
```

### 哪些地方仍然读真相

- **夜晚唤醒顺序与插件分发**：按真实角色调度，不按登记结果。
- **胜负判定**：看恶魔是否真的死亡。陌客即使被当作恶魔而死，也不会让善良阵营获胜。
- **实际效果**：击杀来源、保护、免疫使用真相。刺客的穿透依据"这是刺客的能力"，而不是目标被登记成了什么。
- **说书人魔典**：间谍查看魔典时直接看到真相，但这属于玩家视图，不经过插件查询。

### 与醉酒/中毒的关系

登记发生在 `ctx.query`，假信息发生在 `ctx.learn` 输出端：

1. **未中毒**：查询返回登记结果，`learn` 原样下发。
2. **中毒/醉酒**：插件逻辑照常执行，`learn` 被装饰器替换成说书人生成的假信息；假信息同样必须满足登记约束（例如"两名玩家之一是镇民"）。
3. **带副作用的失败**（猎手、贞洁者、刺客）：查询仍返回登记结果，但能力请求被丢弃——`kill` / `revive` 等动词被静默吞掉，`onNomination` 的 `immediateExecution` 也不被宿主执行——玩家收到的反馈与成功一致。
4. **状态查询**（"他醉了吗/死了吗"一类）：`query.status` 走被问玩家插件的 `onStatusQuery` 应答——真值由宿主算好交给它，它返回的才是答案；未声明该钩子的角色透传真值（见 §7"状态的定义与查询"）。**被问玩家自己醉/毒时，`onStatusQuery` 不运行、直接回真值**——登记能力不生效（醉僵王不再登记成活人）。确需真值的第一方能力走 `trueStatus`（对称 `truePerceive`，登记应答不生效）。角色/阵营查询对称：被查者自己醉/毒时 `onPerceiveQuery` 不运行，`perceive` 直接回真相（醉陌客不再被当作邪恶）。
5. **提问者醉/毒的状态查询**（已拍板）：`query.status` 的最终答案也被装饰器替换——问题原样开成说书人决策点，说书人参照真实状态生成一条形状一致的假值，应答链照常运转、其结果只作参照。`query.status` 本就是面向提问者的信息出口，醉/毒玩家的能力"查到了"就必须查到假象——包括查自己：醉玩家查自己也该查出"没醉"，认知自洽由此而来。`perceive` / `truePerceive` / `trueStatus` 不在此列：登记与真值是插件内部计算的输入（醉了的占卜师照样要有人登记成干扰项），糊弄只发生在对玩家的出口。

装饰的取舍原则：**问不问说书人，取决于糊弄需不需要发明内容**——要发明内容的出口（`learn` 的假信息、`query.status` 的假答案）开成说书人决策点，走 §9 的等待管道；机械的失败（`kill` / `revive` / `changeRole` / `applyMalady` / `purify` 静默吞掉、反馈与成功一致）装饰器自己造，不开决策点。醉/毒不改插件的执行路径，只改这几个动词的内容与效果——说书人要不要被问，由插件自己的控制流决定（条件不满足就不调 `learn`，说书人自然不被问）。

### 首批信息角色（已落地）

`packages/characters/src/first-night-info.ts` 的 `learnTwoPlayersOneRole` 是洗衣妇（126）、图书管理员（128）、调查员（130）共用的首夜流程；行动值镜像 `CharacterSkills.md` 的行动顺序表。三者只有候选阵营与"没有该阵营"时的信息形状不同：

| 角色 | 候选阵营 | 无候选时的载荷 |
|---|---|---|
| 洗衣妇 | `townsfolk` | 本人也是候选：可展示本人与任意一名玩家（官方允许，即使还有其他镇民，通常不推荐） |
| 图书管理员 | `outsider` | `noOutsiders` |
| 调查员 | `minion` | `noMinions` |

洗衣妇这一行是**已拍板（2026-11-02）的官方口径**：本人按登记阵营参与候选，即使场上还有其他镇民也可以被展示；图书管理员 / 调查员本人是镇民，不进入候选，仍返回各自角色文本写明的缺席载荷。

1. **候选与玩家池都不排除本人**：`query.candidates({ team })` 不排除本人，本人是否成为角色持有者由登记阵营决定——洗衣妇本人是镇民，可以成为候选；图书管理员 / 调查员本人不是外来者 / 爪牙，不会成为候选。两名玩家的候选池同样包含本人，因此信息角色也可以作为两名玩家之一被展示。间谍/陌客"被当作"的结果自然进入候选，插件不读真相。
2. **说书人裁定两名玩家**：命中者与陪衬各开一个 `choosePlayer` 决策点（`count: { min: 1, max: 1 }`），信息不是随机抽签；陪衬的候选只排除自己与命中者，不带阵营过滤。
3. **角色取登记结果**：`role = query.perceive(target, 'role').role`，不调用 `truePerceive`；信息"这两名玩家之一是某角色"按玩家看到的世界成立。
4. **顺序随机**：`players` 的先后由 `ctx.random.next()` 决定，避免"第一位总是持有者"成为免费情报；消费方不得按位置解读。
5. **载荷**：`{ type: 'twoPlayersOneRole', players: [PlayerRef, PlayerRef], role: RoleId }`；没有可指阵营时是一条 `{ type: 'noTownsfolk' | 'noOutsiders' | 'noMinions' }`。洗衣妇例外：本人也被登记为镇民时进入候选，可展示本人与任意一名玩家（即使还有其他镇民，§11-11）。
6. **醉/毒**：流程照常跑完（候选与决策点照开），`learn` 由状态修饰层替换成说书人生成的假信息，形状仍必须满足登记约束（§7、上文"与醉酒/中毒的关系"第 2 条）。

### 第二批信息角色（已落地）

共情者（248）与占卜师（250）首夜、后续夜晚同值，分别落在 `packages/characters/src/townsfolk/empath.ts` 与 `fortune-teller.ts`；行动值镜像 `CharacterSkills.md`。

**共情者**：

1. **邻居按座位环取最近的存活者**：左右各找一名，死者跳过；场上只剩两名存活时两侧取到同一人，同一名邪恶邻居会计 2。
2. **数的是登记阵营**：每名邻居走 `query.perceive(..., 'alignment')`，`alignment === 'evil'` 才计数——间谍/陌客"被当作"的结果自然生效，插件不读真相。
3. **载荷**：`{ type: 'evilNeighborCount', count: number }`。邻居是谁在桌面上本就公开，信息只给数量。

**占卜师**：

1. **干扰项在 `onSetup` 选定**：说书人从**真实阵营**为善良的玩家中挑一名（含自己），结果写入 `ctx.state` 并落一条说书人可见日志；发牌阶段跑完就不再重选。首个夜晚入口会兜底补选一次（例如重放或开局未落的状态），但伪装成占卜师的动作（`ctx.self.role` 不是 `fortuneteller`）不选——干扰项只属于真占卜师。
2. **判定按登记结果**：每夜选两名玩家（含死者），其中一人是干扰项或 `query.perceive(..., 'role').team === 'demon'` 即为"是"。看的是登记**队伍**而不是角色 id——小恶魔的角色 id 是 `imp`。
3. **干扰项不是全局登记规则**：它只在占卜师自己的插件里覆盖结果，别的角色查同一名玩家仍看到真相，与上文"登记与查询者绑定"一致。
4. **载荷**：`{ type: 'demonAmongTwo', players: [PlayerRef, PlayerRef], yes: boolean }`。
5. **醉/毒**：选人与查询照常跑（干扰项在发牌时已定），`learn` 由状态修饰层替换成说书人生成的同形假信息（§7）。

### 第三批信息角色（已落地）

**厨师**（`packages/characters/src/townsfolk/chef.ts`，首夜 132）：

1. **按座位环数相邻邪恶**：逐座位 `query.perceive(..., 'alignment')` 读登记阵营，相邻两人都邪恶记一对；开局至少 5 人，环上每条边只数一次。
2. **载荷**：`{ type: 'evilNeighborPairs', count: number }`。

**送葬者**（`packages/characters/src/townsfolk/undertaker.ts`，其他夜晚 254）：

1. **只认处决**：`onOtherDeath` 只在 `DeathEvent.tags` 含 `execution` 时记下座位；夜杀、连锁死亡与说书人下刀都不记。
2. **读登记角色**：当夜 `onNight` 对记录座位走 `query.perceive(..., 'role')`，载荷 `{ type: 'executedRole', player, role }`，读后清掉记录；当天没人死于处决时报 `{ type: 'noExecutionToday' }`。
3. **兜底清理**：`onDawn` 与 `onAbilityLost` 清掉尚未消费的记录，避免跨天误报。

**守鸦人**（`packages/characters/src/townsfolk/ravenkeeper.ts`，其他夜晚 230）：

1. **只在夜里死亡时唤醒**：`onDeath` 检查 `DeathEvent.phase === 'night'`，白天处决或白天直接下刀都不触发；候选是全场玩家（含自己与死者）。
2. **读登记角色**：`query.perceive(target, 'role').role`，载荷 `{ type: 'playerRole', player, role }`。
3. **行动值只为镜像文档表**：死亡触发不走夜晚管线，因此声明 `order: 230` 但没有 `onNight`。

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
| 所有醉酒/中毒玩家 | 生成假信息（`learn`）；醉/毒提问者的状态查询同样由说书人给假答案；静默效果（`kill` / `revive` / 换角 / 病操作 / 夜间遥控 / passive / 状态应答）直接不生效 |
| 间谍 / 陌客 | 每次被能力查询时，按查询面分别裁定：查阵营决定善良/邪恶，查角色决定原角色/某爪牙或恶魔（间谍为镇民/外来者）；被查者 `onPerceiveQuery` 决定，需要裁定就问说书人 |
| 占卜师干扰项 | 固定登记为恶魔，且只对占卜师的能力生效（查询者插件自己覆盖，不问说书人） |

这些不能硬编码在插件里。插件通过 `ctx.storyteller.decide(question)` 显式让出控制权：

```ts
// 唯一定义处：core/ports/storyteller.ts（实现在 packages/storyteller，core 不含实现）
interface Storyteller extends StorytellerDecider {
  // StorytellerDecider：decide(question)，问题形状见 storyteller/decision-point.ts
  // 为醉/毒玩家把一条真信息编成一条"听起来合理"的假信息（状态修饰层专用，§7）
  generatePlausibleLie(request: PlausibleLieRequest): Promise<LearnQuery>;
}

interface PlausibleLieRequest {
  seat: number;      // 被糊弄的玩家（身上带着醉/毒的那位）
  truth: LearnQuery; // 能力本来说出的真信息：假信息要与它同形状、接得上话
}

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

待决策由房间层在挂起时持久化，答案作为裁定结果写入事件日志。引擎只在命令完成时提交领域事件；如果进程在等待期间退出，未完成的命令不会留下半成品状态，重启后按事件日志确定性重放，再次到达同一决策点。

### 运行时语义（已实现）

等待管道落在 `core/ports/decision-gateway.ts`：`createDecisionGateway({ onOpened, onSettled })` 返回一局一个的 `DecisionGateway`，内存态登记表，没有 I/O、没有时钟、不碰 `GameState`。说书人决策（`ctx.storyteller.decide`）、玩家选择（`ctx.choose`）、投票决策点全走同一个开立形状 —— 与"投票与 `ctx.choose` 同一条等待管道"的拍板一致：

- **挂起（引擎侧）**：`open({ kind, question, ownerSeat?, id?, parse })` 登记一条决策并返回 Promise。`kind` 是决策族标签（通信层照它路由决策界面，首个取值 `'storyteller'`，投票决策点随后落地）；`ownerSeat` 标注玩家决策点归属的座位（§15 约束 9 决策以座位号为键），缺省即说书人决策；`question` 原样透传，网关不解释。挂起时刻同步触发 `onOpened` —— 房间层在这里持久化待决策（§15 约束 8）；回调抛错则决策点不挂起、原样上抛。
- **答案门槛**：`parse` 是注入答案的唯一关口 —— 抛错即打回（决策点保持挂起，可重新注入），返回值才 resolve 给挂起方，引擎拿到的是收窄/规范化后的答案而非原始载荷。自由格式问题直接挂 `question.schema.parse`。
- **注入（通信层）**：`answer(decisionId, answer)` 是旁路唯一入口：查无此决策（含已了结的二次注入）抛错让它刷新，合格答案 resolve 挂起的 Promise、唤醒 `dispatch()`。注入不经命令队列、不写任何状态 —— 状态由被唤醒的命令继续跑完后自己提交。
- **放弃与收场**：`abandon(id)` 让挂起方以"已放弃"拒绝——说书人路径任其上抛（命令失败、不提交事件），投票路径逐座捕获 = 定格"没投"、超时无需注入（§5 投票拍板）；对不存在的决策幂等。`close()` 放弃全部未决并封网关（此后 `open()` 一律抛错），对局中止时收场。
- **决策 id**：缺省由网关按开立顺序发 `dec<n>`（一局内确定）；调用方可自带稳定 id —— 进程重启后重放再次开立同一决策点，持久化的待决策靠它重新对上（§15 约束 8）；已了结的 id 即死，重放重新开立同一 id 合法。
- **待决策清单**：`pending()` 返回开立顺序的快照；通信层照它路由、重绘决策界面与断线重连恢复，并按 `ownerSeat` 与决策族做查看者鉴权裁剪 —— `question` 可能携带只有说书人该看的内容（登记裁定暴露真角色一类），core 不做投影过滤，与"只有投影可以离开服务端"同一纪律。协议信封据此联动校验 `kind` 与 `ownerSeat`：`storyteller` 不带座位，`choose` / `vote` 必须带归属座位。
- **应答归属（已拍板 2026-11-01）**：玩家只能回答或放弃属于自己的决策；说书人是例外 —— 玩家掉线且暂时无法重连时，说书人可代为回答或放弃，事后告知本人。房间层没有在线状态，何时把代操作入口交给说书人、如何事后告知，都是通信层的职责；房间层只按 `storytellerId` 与 `ownerSeat` 鉴权（`decision-not-owner`）。

刻意未包含：`ctx.storyteller.decide` / `ctx.choose` 到 `DecisionRequest` 的翻译（引擎拼 `PluginContext` 时接线，形状见下「引擎接线」）；投票决策点的批量开立（随 `voting.ts`）；待决策的持久化与重启对账（房间层职责，随 room 包落地）。

**说书人端口**：`Storyteller` 接口（`decide` + `generatePlausibleLie`）的唯一定义处在 `core/ports/storyteller.ts`，core 不含实现——人类 / AI / 脚本三种适配器落在 `packages/storyteller`（§15 约束 2 的单出口纪律同样约束它）。`generatePlausibleLie(request { seat, truth })` 是状态修饰层替换 `ctx.learn` 时请说书人编假信息的口子（§7）：引擎接线把它翻译成同一条等待管道上的自由格式决策点，答案门槛挂 `storyteller/fake-info.ts` 的 `validateFakeInfo`——与 `decide` 的翻译同批接线，现已由 `engine/context.ts` 落地。

### 引擎接线：唯一的上下文工厂（已落地）

一局一份的 `core/engine/context.ts` 是 `PluginContext` 的唯一生产实现。夜晚（`NightContextBuilder`）、白天（`DayBusDeps.buildContext`）、死亡（`DeathResolverDeps.buildContext`）、换角（`RoleChangeDeps.buildContext`）以及状态 / 登记 resolver 全部共用同一个 `buildContext(player)`；夜晚额外补 `nightNumber` 与当晚的 `NightControl`。工厂只拼装、不套病层——`applyStatusModifiers` 仍由各执行器在外层统一包一次（§7「接线位置」）。

- **`self` / `players`**：座位、生死、阵营从 `GameState` 现读；角色以调用方传入的 `player` 为准（夜晚上下文按条目角色建，见 `buildNightContext`），`team` 取该角色在注册表里的队伍。`players` 用权威生死、不带登记。座位序即数组序。
- **`query`**：`perceive` / `status` 接 `createPerceiveResolver` / `createStatusResolver`，插件查询以 `self.seat` 作为 `askerSeat`（宿主自查传 `null`）；`perceive` 的应答缓存随上下文（一次能力结算）新建，`candidates` 之后再 `perceive` 不重复问说书人。`truePerceive` / `trueStatus` 走真相通道。`candidates` 按**登记后**的 role / team / alignment 过滤，`exclude` 按座位、`includeDead` 决定是否把死者纳入（缺省只给活人），输出保持座位序。
- **`choose`**：`gateway.open({ kind: 'choose', ownerSeat: self.seat, question, parse })`；问题形状复用 `storyteller/decision-point.ts` 的 `ChoosePlayerQuestion` / `ChooseRoleQuestion`，`parse` 校验座位在候选内、数量在范围内。
- **`storyteller`**：`decide` 开 `kind: 'storyteller'`（不带 `ownerSeat`）；`generatePlausibleLie` 开自由格式决策点，门槛挂 `validateFakeInfo`。两者与 `choose` 同一条等待管道。
- **`learn`**：只负责把**实际送达**的 `LearnQuery` 追加为 player(self) 条目并交给事件 / 投影层（Logging.md §2）。它位于状态修饰层内层——醉/毒时被替换后的假话才是落账与送达的那条。
- **`log`**：`appendLogEntry`；`self` 映成 `{ scope: 'player', seat: self.seat }`，`public` / `storyteller` 原样。
- **`kill`**：`deathResolver.submit`，默认 `sourceSeat = self.seat`，标签为宿主注入的行动者标签与插件 `KillOptions.tags` 的并集；插件显式给 `sourceSeat` 时覆盖（代死）。`revive` 接 `createRevivalActions`，夜晚把 `onRevived` 接到 `NightControl.awaken`。
- **病操作**：`applyMalady` / `releaseMalady` / `purify` 接 `createMaladyActions`。
- **`changeRole`**：先按注册表校验新角色（未注册抛 `RoleChangeError`，不改任何状态），再走 `changePlayerRole`——旧角色 `onAbilityLost({ reason: 'roleChange' })` → 改写 `Player.role` → 回调 `onRoleChanged`。引擎把回调接到**当前夜**的 `NightScheduler.rescheduleAfterRoleChange`（主循环跑夜时登记，夜外为空操作）。
- **`state`**：按座位一份的 `PluginState`，换角色沿用同一个对象（§11-2）；工厂只负责取，不负责开新容器。
- **决策 id**：工厂为每条决策生成局内稳定 id（不以网关自增计数为准），重启重放才能与持久化的待决策重新对上（§15 约束 8）。
- **`night`**：只有夜晚由调度器注入真正的 `NightControl`；白天 / 死亡 / 换角入口不持有当晚的表，工厂给空操作实现，插件在那些钩子里调它是无事发生。

### 举例

```ts
// 将军：每个夜晚得知说书人认为哪个阵营更有优势
const general: CharacterPlugin = {
  id: 'general',
  team: 'townsfolk',
  order: 304,
  hooks: {
    onNight: async (ctx) => {
      const advantage = await ctx.storyteller.decide<'good' | 'evil' | 'balanced'>({
        type: 'freeform',
        prompt: '你认为当前哪个阵营更有优势？',
        schema: z.enum(['good', 'evil', 'balanced']),
      });
      await ctx.learn({ type: 'alignmentAdvantage', advantage });
    },
  },
};
```

### 开局配置校验（已实现）

`rules/setup.ts` 汇聚公开入口，保留上文结构 API，并公开 `validateGameSetup({ players, scriptRoles, outsiderChoices? }, registry)` 与抛错包装 `assertGameSetup`。两种校验复用 `game-setup.ts` 的结构/依赖内核和 `setup-character-rules.ts` 的配比计算，基础表只存在于 `setup-composition.ts`。严格入口接收房间层已选定的真实座位/角色/阵营，输出 `{ ok, issues, actual, expected }`（expected 为候选列表）；不负责随机抽取、分发、说书人选择或首夜效果。core 不读取官方角色 ID。

只有在场角色激活插件 `setup` 声明，教父等候选调整必须提供显式选择；缺少选择时可展示合法配比预览但禁止开局。增减合并后再处理外来者下限，镇民补足总人数；必带角色必须真实在场，不增加座位；旅行者不计基础配比但保留真实邻接。`one-evil-townsfolk`、`demon-neighbor`、`no-evil-characters`、`replace-minions-with-self`、`majority-self` 支持已写明的阵营、邻座与整体配比例外。相互冲突或缺乏叠加基数的整体配比明确拒绝，不静默忽略规则。

`characters/setup-modifiers.ts` 提供技能正文全部 14 条方括号配置声明，供未来完整角色插件导入；不因此把角色当作已实现并注册。认知覆盖、初始目标/醉毒和首夜通报仍归插件/身份送达方。完整的角色逐项审计、口径与 52 个无技能正文的缺项见 [SetupRules.md](./SetupRules.md)。酒鬼按真实外来者计数、唱诗男孩按镇民计数；军团与小怪宝仅采用现有正文明确写出的设置，不猜测缺失的非座位或外部规则。

### 准备期值选择（已拍板 2026-11-01，已落地）

准备期选择分成两条契约：`setup.rules` 继续只描述完整座位表上的结构约束（配比、邻座）；`setup.requirements` 描述需要说书人给出的值（例如酒鬼的 `disguise`），候选由插件同步纯函数声明，不读 `PluginContext`、不产生决策。房间层把值按座位存进 `rolePresets[].choices`，逐座写入走 `setRoleChoice`，换角色或候选变化后由 `pruneRoleChoices` 只删不改（换剧本清空全部角色预设；增减座位保留仍存在座位上的预设，删座丢弃被删座位的预设并前移其后预设）；说书人配置视图新增 `pendingChoices`，公开 readiness 只给布尔聚合——`assignmentValid` 只判座位表与结构规则，选择是否齐全只体现在 `canStart`，提示词不会进玩家可见面——未填齐不允许开局。随机分发在抽好配比后自动补齐候选，并按注入的 `RandomSource` 对整份座位表有上限重试（64 次），`demon-neighbor` 一类座位约束不再表现为偶发失败。

开局时房间把 `setupChoices` 一并提交；引擎在 `createInitialState` 前把缺值、越界值、未声明键与空候选当作启动错误拒绝，`GameSetup.setupChoices` 保存快照，`PluginContext.setup.choices` 只注入本座选择，投影不携带 choices。`setupChoices` 缺省时内核跳过这段校验，酒鬼 `onSetup` 回退到发牌阶段向说书人 `chooseRole` —— CLI 手玩因此保持原行为。结构规则仍只在完整座位表上判，单座 `presetRole` 不跑邻座检查；`GameView` 不泄露准备期选择。

### 引擎命令面与阶段推进（已拍板 2026-10-29，已落地）

`packages/core/engine/` 的上下文工厂、开局设置（`game-options.ts`）、阶段机（`phase-machine.ts`）、命令面（`command.ts`）、主循环（`game-loop.ts`）与门面（`game-engine.ts`）均已落地；下面六条是门面的验收前提。

1. **首批命令面**：`enterDay`、`endDay`、`enterNight`、`nominate`、`endNominations`、`publicClaim`、`storytellerKill`、`forceEnd`，加门面入口 `start()`。命令在 `command.ts` 收窄成 `Command` 联合（操作者 + 载荷），`dispatch()` 返回 `Promise<CommandResult>`；纯查询与聊天不进命令面。投票不单设命令：指针计票由 `voting.ts` 在提名后为整圈座位一次性开立决策点完成（§5）。
2. **阶段只由说书人命令推进**：`start()` 初始化 → 发牌 → 跑完首夜；发牌环节按座位序跑各角色的 `onSetup`，收集认知身份后经 `onDealt` 回调交给宿主，再进入首夜行动 —— 角色分发与伪装裁定都不拖到夜晚。之后 `enterDay`（夜晚结算 → `dawn` 检查点 → `onDawn` 分发 → 白天）、`endDay`（处决结算 → `execution` 检查点 → `onDusk` → `dusk` 检查点 → 置 `dayEnded`）与 `enterNight`（迁移 → 公开 `dusk` 条目 → 跑夜）是唯一的昼夜切换入口。`endDay` 与 `enterNight` 之间的窗口留给说书人准备入夜，期间白天命令关闭、阶段仍是白天。阶段机只校验迁移合法与不变量（`nightNumber = dayNumber + 1`、首夜 = `phase === 'night'` 且 `dayNumber === 0`），不替说书人决定时机。
3. **白天运行状态进 `GameState.dayState`**：当天已发起 / 已被提名的座位、提名记录与计票、待处决项都是权威状态，不放在引擎实例内存里 —— 重启重放后白天进度不丢。`GameState` 同时补齐 `status` / `verdict`（第 4 条）与开局设置快照（`game-options.ts`）。
4. **终局行为**：`GameState.status: 'running' | 'ended'` 与 `verdict`；任一检查点拿到结论即写入、`sealLog`、`gateway.close()`，此后 `dispatch()` 拒绝一切后续写命令（宿主仍可读状态快照）。`forceEnd` 不是判定检查点：说书人是最终裁定者，载荷必填 `{ winner, reason }`，引擎不跑插件链，直接写入结论后走同一条终局流程。
5. **本阶段不做领域事件流与引擎 `view()` 门面**：`dispatch()` 只返回 `CommandResult`（本次写入的日志 `seq`、检查点结论等），`events/` 仍留到下一阶段。独立的 `core/view/projector.ts` 已提前落地，宿主可对已提交的 `GameState` 调用 `projectGameView`，不用等引擎门面；原始真相快照仍不得直接发给客户端。日志与决策 id 已按稳定戳记，事件流落地后从同一批写点派生，重放路径不变。
6. **首夜爪牙 / 恶魔互认由恶魔的首夜行动实现**：引擎不内置"首夜通报爪牙名单"的调度步骤；恶魔插件在 `hooks.onFirstNight` 里自行询问说书人并用 `ctx.learn` 送达，引擎只负责把首夜与其他夜晚一样跑起来。原提案的引擎内置调度在拍板时被这一条取代。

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
- **进白天**：`dawn` 检查点 → 迁移（`dayNumber + 1`）→ 公开 `dawn` 条目 → 把公开生死对齐到真相（夜里未公告的死亡补 `deathAnnounced`，复活补 `revivalAnnounced`）→ 分发 `onDawn`。黎明检查点直接终局时不迁移、不分发，但收场仍会补齐公开生死。
- **结束白天**：有待处决项时先 `settleExecution`（死亡管道 → `execution` 事件 → 处决与连锁的公开死亡公告），再跑 `execution` 检查点；然后分发 `onDusk`、跑 `dusk` 检查点；通过后置 `dayState.dayEnded` 并停在白天，等说书人准备入夜。任一检查点终局，后面的阶段、事件与夜晚全部不再执行。
- **开夜**：`dayEnded` 必须为真（`assertCanEnterNight` 兜底），然后迁移、公开 `dusk` 条目并跑夜。同一天重复 `endDay` 被循环拒绝；未收尾就 `enterNight` 被阶段机拒绝。
- **`endNominations` 只是信号**：不落状态、不结算待处决项；处决统一在 `endDay` 结算，晚点提名仍然合法（§5）。
- **检查点**：`baseWinVerdict` 起头、`evaluateWinCondition` 按座位链式询问；结论写入 `status` / `verdict`、补齐公开生死、`sealLog`、`gateway.close()`。`forceEnd` 不跑插件链，载荷即结论。
- **公开生死对齐**：从完整日志重放 `public/deathAnnounced` 与 `public/revivalAnnounced`（开局全活），只补真相与桌面标记的差；幂等，重复调用安全。终局收场必须在对齐之后再封卷 —— 封卷只放宽日志可见性，不会替未公告的死亡补座位标记。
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

- **公共部分**：局号、昼夜/天数、终局状态/结论、座位、已完成的 `dayState`（含提名定格后的赞成票数）与 `logHead`（该查看者已送达的可见日志条数，不携带日志内容）。公共座位不带真实身份、病状态或真实剩余票数。开局座位按存活初始化，公开生死可由完整日志里的 `public/deathAnnounced`、`public/revivalAnnounced`（载荷均为 `{ seat }`）重放，也可由宿主在提交边界增量维护的 `publicAlive` 表直接给出；未公告的真实死亡、复活不会提前改变桌面标记。日志不能截断到某个 seq 后再交给投影器，否则会丢失公开生死的历史。
- **玩家部分**：公共部分加 `self`。身份取 `options.playerKnowledge: ReadonlyMap<number, PlayerKnownIdentity>` 中本人座位，未提供为 `null`；既不回退到真实角色/阵营，也不用登记层的答案冒充认知身份。宿主须在发牌、告知换角等送达点维护并持久化这份知识快照；酒鬼/疯子等的认知规则由送达方决定。引擎在发牌结束、首夜开始前经 `GameEngineDeps.onDealt` 交付全部座位的身份（普通角色 = 真实角色与阵营，认知覆盖角色 = `onSetup` 的返回值），房间层与 CLI 都只从这里更新快照；发牌尚未完成时快照为空，投影为 `null`，同样不回退真相。普通醉毒不改变已送达身份。
- **说书人部分**：每座的真实生死、角色、阵营、剩余票与 `statusOf` 推导的醉毒标记；无限票在视图中编码为 `'unlimited'`（权威状态用 99999 哨兵代替 `Infinity`，整份 `GameState` 因此可原样 JSON 序列化）。不套登记规则。

所有固定字段按白名单构造，返回容器与日志载荷深复制，快照与权威状态互不影响；日志载荷在类型层被限定为 JSON 值（core 的 `LogData`，与 protocol 的 `z.json()` 对齐），因此既能安全深复制，也能原样交给协议校验；可见性仍由写侧纪律保证。`projectGameView` 支持 `withLog: false` 跳过日志投影，也接受 `publicAlive` 直接查增量维护的公开生死表；`afterSeq` 仍只裁剪本地输出日志，不影响公开生死。封卷沿用日志全员放行规则，不自动改变座位视图的字段或 `kind`；`visibility` 是写侧来源标签，封卷后客户端不得再据此过滤日志。封卷后网络快照只报新的 `logHead`，客户端保留旧条目、把送达位置归零后从 0 重拉，按 `seq` 去重补齐此前不可见的私密历史。

当前 protocol 使用统一 v4 游戏、房间与准备 DTO。唯一 `RoomManager` 管理 `GameSession`、配置和生命周期，server 统一 HTTP/Cookie/WS，实时投票与浏览器重连已接通。服务端按查看者发布已提交状态快照（日志只报 `logHead`，内容经 `session.log` 按 `afterOffset` 分页拉取，服务端固定每页 500 条），并通过明确出口发送已送达私密信息和授权待决策；不发送命令中的其他临时真相。对局、待决策持久化与服务进程重启恢复仍未实现。历史落地过程见 `TaskLog/2026-10-31.md` 与 `TaskLog/2026-11-01.md`。

---

## 10. 一次完整回合的走查

假设场景：8 人局，首夜。

**角色分配**：

| 玩家 | 角色 | 行动值（首夜） |
|---|---|---|
| P1 | 洗衣妇 | 126 |
| P2 | 占卜师 | 250 |
| P3 | 士兵 | （被动） |
| P4 | 小恶魔 | —（除首夜） |
| P5 | 投毒者 | 58 |
| P6 | 酒鬼（以为自己是共情者） | 0（伪装共情者的 248 由 `onNightSchedule` 每夜补插） |
| P7 | 陌客 | （被动） |
| P8 | 罂粟种植者 | 16 |

**发牌阶段**（首夜调度之前，按座位序）：

- P6 是酒鬼：`onSetup` 由说书人从不在场的镇民里挑"共情者"，写入插件状态并返回 `{ role: 'empath', alignment: 'good' }`。引擎把全部座位的认知身份经 `onDealt` 交给宿主，P6 从这一刻起看到的身份就是共情者，不必等到夜里。
- 其他角色没有 `onSetup`，送达的就是真实角色与阵营。伪装只影响送达的身份，不改权威记录里的真实角色。

**首夜执行**（按行动值升序）：

1. **罂粟种植者 (16)**：`onFirstNight` 触发，标记"爪牙和恶魔互不认识"状态。

2. **投毒者 (58)**：`onFirstNight` 触发，选择 P3（士兵）中毒。
   - 状态修饰层：`P3.status.poisoned = true`（活多久由投毒者插件自己管——时限到就在自己的 `onDusk` 里摘层）

3. **洗衣妇 (126)**：`onFirstNight` 触发。
   - 宿主通过登记层挑一名被当作镇民的玩家；本人是否为角色持有者由登记阵营决定，洗衣妇本人也可以被展示（见 §11-11）。
   - 假设挑了 P3（士兵），返回两名玩家 `[P3, P7]` 和角色"士兵"。
   - **P1 没中毒**，所以信息是真的。

4. **酒鬼 (0)**：`onFirstNight` 触发，只给自己施加醉酒层。伪装共情者的行动由 `onNightSchedule` 在动作开跑前补插到 248（首夜读 `firstNightOrder` / `onFirstNight`，之后读 `order` / `onNight`）。
   - 插入的共情者行动仍以酒鬼身份建上下文；此时 P6 已醉，`ctx.learn` 被状态修饰层替换成 `storyteller.generatePlausibleLie`。
   - 说书人返回一个假数字（比如 1，实际是 0）。
   - P6 看到"1"，以为自己真的是共情者。
   - 醉酒层只随换角色解除，死亡不摘——酒鬼永远醉，复活后滤镜仍在；发牌阶段只定身份、不施加效果，滤镜在首夜槽位 0 才戴上。之后每夜的补插由不套修饰层的排期钩子负责，所以不会因为永久醉酒而中断。
   - 夜晚死亡时，酒鬼在自己的 `onDeath`（自己死）或 `onOtherDeath`（别人死）里把事件转给伪装角色；管道先跑 `onDeath` 再摘醉层，所以"被唤醒"照常发生，共情者式死亡信息仍被说书人换成假话。

5. **占卜师 (250)**：`onFirstNight` 触发。
   - 选择两名玩家（比如 P4 和 P5），询问"其中是否有恶魔"。
   - 真答案：是（P4 是小恶魔）。
   - 但占卜师有"干扰项"机制：一名善良玩家始终被当作恶魔，干扰项已在发牌阶段由说书人选定、记在占卜师插件状态里。
   - 判定发生在占卜师自己的插件中：选中干扰项，或选中登记队伍为恶魔的玩家，答案都是"是"。它只影响占卜师自己看到的结果，不注册成全局登记规则。

6. **夜晚结束**，进入白天。

小恶魔只在其他夜晚行动（`order` 154）；它的击杀如何被士兵免疫、刺客又如何穿透，见第 6 节"为什么不能是简单的 middleware"的走查。

**白天事件**：

- P2 提名 P4 → `DayBus.emit({ type: 'nomination', nominator: P2, nominee: P4 })`
- 所有插件的 `onNomination` 处理器被调用（贞洁者、恐惧之灵等，本例中无）
- 投票 → `DayBus.emit({ type: 'vote', ... })` × N
- 处决 → `DayBus.emit({ type: 'execution', player: P4 })`
- 死亡结算管道：P4 是小恶魔，被处决 → 死亡
  - 阶段 1：无阻止修饰（小恶魔没有免疫）
  - 阶段 2：仲裁 → 执行
  - 阶段 3：P4 标记为死亡
  - 阶段 4：调用小恶魔的 `onDeath`，但本次来源是处决、不带 `demon-ability` 标签，不触发自杀接任（§11-12）
  - 阶段 5：无连锁
- 游戏结束检查：先由插件胜负钩子判定（链式改写）；无结论时按基础规则兜底 —— 恶魔全部死亡 → 善良阵营获胜。

### 胜负判定的询问时机

钩子只在**命令完成、状态已提交**的检查点询问，不在钩子内部、也不在夜晚中途询问 —— 命令跑到一半就终局会留下半成品状态，违反 ProjectStructure.md §15-8。

| 检查点 | `trigger` | 具体时机 |
|---|---|---|
| 夜晚结算完成 | `dawn` | `runNight` 返回、夜晚死亡全部落实后；**在**分发 `onDawn` / 进入白天之前 |
| `endDay` 的处决结算完成 | `execution` | 死亡管道跑完 **且** `execution` 事件分发完（圣徒等已在 `onDeath` / `onExecution` 记账） |
| 公开声明命令完成 | `publicClaim` | 声明分发完、猎手开枪一类死亡落实之后 |
| `endDay` 的黄昏阶段 | `dusk` | 分发 `onDusk` 之后、置 `dayEnded` / 进入夜晚之前（利维坦“第五天结束”这类条件） |
| 其他改写真值的命令 | `ability` / `death` | 换角、复活、说书人直接下刀等命令的末尾；直接下刀用 `death` |
| 说书人强制结束 | —（不判定） | `forceEnd` 命令本身：直接采用说书人载荷的结论，不询问插件 |

圣徒（`packages/characters/src/outsiders/saint.ts`）是这条时机的落地样板：`onDeath` 只在 `DeathEvent.tags` 含 `execution` 时落旗（夜杀、说书人下刀都不算），`winCondition` 只在 `execution` 检查点读旗并改写为"本方落败"；死亡本身保留旗子（判定要读），换角色才在 `onAbilityLost` 里清掉。

判定顺序与边界：

1. `baseWinVerdict` 现算当前局面作为 `base`，`evaluateWinCondition` 再按座位序链式询问。
2. 拿到结论 → 终局：`sealLog`、封 `DecisionGateway`、发结束事件；后续阶段与事件不再执行。
3. 返回 `'defer'` → 本次不结束，命令剩余流程照走，到下一个检查点再问一次。
4. 纯查询、聊天、只写日志的命令不询问；新开局也不询问（人数下限归开局校验）。
5. **夜晚中途不询问**：整夜动作跑完后在 `dawn` 判一次，与官方“黎明结算”节奏一致，也避免恶魔中途死亡让剩余夜间行动被掐断。
6. **`forceEnd` 不在链上**：说书人手动结束不调用 `evaluateWinCondition`，载荷里的 `{ winner, reason }` 即终局结论 —— 插件的改写（异端对调）与推迟（主谋）都不参与。这是“说书人宣布结束”，不是局面判定，不能有被插件改写或推迟的空间；`WinCheckTrigger` 因此不含 `'manual'`。

两个走查：

- 猎手白天开枪打死恶魔 → `publicClaim` 命令结束 → 判 `publicClaim` → 善良获胜。
- 主谋在场、恶魔被处决 → `execution` 检查返回 `'defer'` → 白天继续 → `endDay` 的 `dusk` 检查点再判一次，由主谋插件按自己的 `ctx.state` 给出延迟结算后的结论。

---

## 11. 开放问题

1. **说书人 AI 的实现（方案已拍板 2026-11-09；账号级模型配置已实现，provider 与自动主持未实现）**：AI 只回答局内说书人决策，不接管大厅配座（开局角色与开局选项纯随机）和玩家行动；白天多数玩家同意后进入提名，投票、处决、入夜与夜晚结束按倒计时自动推进；模型走 OpenAI 兼容接口，API key、地址与多模型由说书人账号保存，所有模型失败时暂停并允许人工接管或稍后重试。账号级配置的加密存储与 HTTP 接口已落地，环境变量见 [Runtime.md](Runtime.md#ai-模型配置)；实现计划与待确认项见 [AIStorytellerPlan.md](AIStorytellerPlan.md)。剩余问题：生成"合理的谎言"需要多强的模型；是否预生成谎言库；假信息是否需要事后可复盘；掉线玩家的能力选择是否允许 AI 代选。

2. **状态持久化（已拍板 2026-10-29）**：限次能力与角色私有状态由宿主按座位持有一份 `PluginState`（一局一份），换角色后沿用同一份，不随角色替换重开；旧角色应在 `onAbilityLost` 里清掉自己的键（清理要求幂等）。插件本身是无状态的声明对象，注册表里共享，"插件实例"不按玩家复制。

3. **角色转换（已拍板 2026-10-29）**：与上一条同一决定 —— 不存在"插件实例替换/叠加"的问题，换角只是改写 `Player.role` 后查表结果改变；行动值按第 4 节补排（新槽位今晚未到则补，已过则当晚不再行动），插件状态沿用。

4. **旅行者**：旅行者不在行动顺序表里，但有自己的能力（乞丐、枪手、盗贼等）。如何融入夜晚管线？建议：旅行者有独立的行动值区间，或者在管线末尾统一处理。

5. **自定义角色**：行动顺序表里注明"奇数行动值是自定义角色"。插件注册表是否支持热加载？自定义角色的 `order` 如何与官方角色协调？

6. **网络同步（已拍板 2026-10-31，当前实现更新 2026-11-08）**：服务器权威，客户端不做预测；只有按查看者裁剪的投影离开服务端。人类决策经 `DecisionGateway` 挂起并按 decisionId 旁路作答，房间、投票与待决策共用唯一会话。REST 大厅与 WS 对局使用同一 Cookie 身份。房间采用六位房号与密钥、摘要校验及冷却，已有成员凭有效会话恢复同一存活房间时免密钥。每个账号同时只能属于一个未结束（`lobby` / `playing`）房间；创建或加入第二间返回 `active-room`，已结束（`finished`）的房间不占名额；解散后的房间不再有记录。`GET /api/rooms/mine`（协议 `room.mine`）返回账号当前未结束房间，供跨设备大厅恢复入口；多间并存的历史数据取最近加入的一间。浏览器重连经 `session.get` 取状态快照（日志只报 `logHead`），再按 `session.log` 的 `afterOffset` 分页补齐日志；待决策持久化、事件重放和服务进程重启恢复仍是后续目标（ProjectStructure §15-8），不能由当前内存 Promise 恢复。

7. **复盘与日志**：游戏结束后是否需要展示"真相时间线"？如果需要，所有装饰器层的"假信息"和"真信息"都要被记录。

8. **测试策略**：
   - 单元测试：每个插件独立测试（mock `ctx`）
   - 集成测试：夜晚管线 + 死亡结算管道的组合场景
   - 回归测试：官方规则书里的经典判例（刺客 vs 士兵、镇长代死、祖母跟随…）

9. **登记的一致性**：一次能力结算内缓存、跨能力独立裁定是否足够？是否需要支持"当晚始终登记为 X"或"本局始终登记为 X"这类持续性约束？说书人 AI 做登记裁定时，如何在"对玩家有利"和"保持可复盘"之间取平衡？

10. **胜负判定的插件钩子（已拍板 2026-10-29）**：`hooks.winCondition(ctx, { trigger, current })` 链式改写 —— 基础规则先出结论，插件按座位序返回 `null`（保留当前结论）、新结论（改写；异端对调、圣徒被处决）或 `'defer'`（推迟本次结算，立即终止判定，后续座位不再询问；主谋）。死者照常询问（胜负条件常由"我死了"触发，插件自己读 `ctx.state`），醉/毒拥有者不询问。基础规则内部的善良优先已算好，插件的明确结论即最终裁定，引擎不再覆盖。

11. **洗衣妇本人的信息（已拍板 2026-11-02）**：按官方口径，洗衣妇本人也是合法候选——她可以与任意一名玩家一起被展示，信息为"这两名玩家之一是洗衣妇"；即使场上还有其他镇民也同样允许，只是通常没有信息量、不推荐这么做，说书人自行取舍。极端情况（如 5 人局且男爵在场，镇民只剩洗衣妇）自然落入同一规则，此时不再返回 `noTownsfolk`，且等同于半公开地明示男爵在场，说书人应在发牌前调整角色配置、尽量避免。判定按登记阵营：本人属于候选阵营就成为角色持有者，洗衣妇因此可以展示自己；图书管理员 / 调查员本人是镇民，不会成为外来者 / 爪牙的角色持有者，但可以作为两名玩家之一出现，此时角色由另一名玩家持有。没有对应阵营时仍返回缺席载荷。引擎不强制拦截，只按官方形状交付信息。

12. **小恶魔自杀接任（已拍板 / 已接线 2026-10-30）**：采用**插件面 `ctx.changeRole(target, role)`** 方案——规则语义留在小恶魔插件里，引擎不为"某类恶魔"内置接任逻辑。角色文本是"如果你以这种方式自杀，一名爪牙会变成小恶魔"：小恶魔 `onDeath` 在事件来源为自己、且带 `demon-ability` 标签时接管（处决 / 说书人下刀不触发）；候选经 `query.truePerceive` 筛出**存活且真身为爪牙**的玩家（登记结果不参与：登记成爪牙的陌客不算，登记成镇民的间谍仍算），由说书人在该插件开出的 `choosePlayer` 决策点里挑一名；`ctx.changeRole` 完成旧角色收尾与改写后，`NightScheduler` 按新角色重排——接任发生在同一夜的死亡结算里，154 槽已过，新小恶魔当晚不再行动。本局没有存活爪牙时不开决策点、无人接任，该局按恶魔全灭正常结算（善良获胜），不为接任留例外。`changeRole` 在状态修饰层里属静默效果，醉/毒的拥有者换角不生效（机械失败照抛，见 §7）。

13. **进行中解散与胜负记录（解散待拍板 2026-11-05；战绩已实现 2026-11-08；引用式保留 2026-11-09；三档可见性 2026-11-09；终局房间按时间回收 2026-11-10）**：进行中的对局禁止直接 `room.close`（`room-started`），唯一例外是对局已无法继续时的 `reclaim`；胜负来自引擎结算或显式提供胜方与原因的说书人 `forceEnd`。解散（房主关闭、最后一人离开、后台强制关闭）直接删除房间记录，不保留 `closed` 快照，也不判定、不记录胜负；异常失败局同样没有胜负结论。终局房间不依赖成员显式离开：`finished` 房间从终局起保留默认 30 分钟，到期由宿主按低于对局 tick 的频率调用 `reclaimFinishedRooms` 回收（当前 15 分钟一次；房间层可配 `finishedRoomTtlMs`），与 250ms 的对局 `tick` 解耦，删除记录时同样丢弃进程内会话；首次调用先与仓库对齐到期时刻，因此持久化仓储在进程重启前终局的房间也会被回收；战绩已独立落库，回收不影响对局记录。若将来允许进行中解散，仍需决定先强制终局还是新增无胜方的中止语义。终局战绩已落账号持久化：房间提交 `finished` 后由房间层回调宿主，以 `(account_id, game_id)` 幂等写入每名入座玩家的真实角色、终局阵营与胜负。存储采用共享记录 + 账号引用：`game_records` 每局一份（胜方、结束时间），账号引用按结束时间只保留最近 20 条，另可收藏最多 20 条；引用全部消失后删除共享记录。累计胜率统计不再从会被裁剪的引用反推，单独保存在账号累计计数中（后续 MVP 局数同处），接口只返回 `games` / `wins` 计数，胜率由前端换算。`GET /api/accounts/:accountId/games` 提供最近对局与收藏列表，`PUT/DELETE /api/accounts/me/games/:gameId/favorite` 切换收藏；统计与对局列表共用三档可见性 `recordsVisibility`：`public` 对所有登录玩家可见，`friends` 仅好友可见，`private` 仅本人可见；被挡住时返回 `403 forbidden`，本人始终可读。迁移 `0009_records_visibility` 把旧的 `profile_hidden` 改名为 `records_visibility`，并将 `true` 映射为 `private`。当前没有完整历史分页、对局详情或复盘；解散与异常失败局不写战绩；房间与进行中对局本身仍不持久化，服务进程重启丢失。

---

## 附录：与 `CharacterSkills.md` 的映射

| `CharacterSkills.md` 章节 | 对应架构层 |
|---|---|
| 首个夜晚·你会得知 | 插件 `hooks.onFirstNight` |
| 每个夜晚·你会得知 | 插件 `hooks.onNight` + `ctx.learn` |
| 每个夜晚·你要选择 | 插件 `hooks.onNight` + `ctx.choose` |
| 限次能力 | 插件状态 `usesRemaining` |
| 被动触发 | 插件 `hooks.passive` |
| 被动免疫（士兵 / 僧侣） | 插件 `hooks.passive.deathImmunity` + 死亡管道阶段 1 / 2 |
| 夜间代死（镇长） | 插件 `hooks.onWillDeath` + 死亡管道阶段 2.5（保护优先、pierce 不询问） |
| 处决落败（圣徒） | 插件 `hooks.onDeath`（只认 `execution` 标签）+ `hooks.winCondition` + `execution` 检查点 |
| 公开触发能力 | 插件 `hooks.onPublicClaim` + 白天事件总线 |
| 逐票与计票事件（卖花女孩等） | 插件 `hooks.onVoteResult` + 白天事件总线；逐票记录由投票模块直接落公开日志 |
| 计票作废（军团） | 插件 `hooks.passive.voteSettlement` + `DayBus.settleVotes` |
| 死亡触发能力 | 插件 `hooks.onDeath` + 死亡结算管道阶段 4 |
| 能力失效收尾（死亡 / 换角色） | 插件 `hooks.onAbilityLost` + 死亡管道阶段 4 / `rules/role-change.ts` |
| 登记/被当作（间谍、陌客、占卜师干扰项） | `ctx.query` 登记层 + `hooks.onPerceiveQuery` + 说书人决策 |
| 认知覆盖（酒鬼/疯子/提线木偶） | `hooks.onSetup` 定伪装 + `hooks.onNightSchedule` 每夜补插伪装行动 + `onDeath` / `onOtherDeath` 转发死亡唤醒 + 状态修饰层 + 说书人决策 |
| 设置调整（[+1外来者] 等） | 插件 `setup` 元数据 |
| 行动顺序表 | 插件 `order` / `firstNightOrder` 字段 |
