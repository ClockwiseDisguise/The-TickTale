# The TickTale · 架构设计草案

> 配套文档：[`CharacterSkills.md`](./CharacterSkills.md)（角色能力清单与行动顺序表）

## 目录

1. [为什么不用单一模式](#1-为什么不用单一模式)
2. [分层总览](#2-分层总览)
3. [角色插件层](#3-角色插件层)
4. [夜晚中间件管线](#4-夜晚中间件管线)
5. [白天事件总线](#5-白天事件总线)
6. [死亡结算管道](#6-死亡结算管道)
7. [状态修饰层（醉酒/中毒）](#7-状态修饰层醉酒中毒)
8. [说书人决策点](#8-说书人决策点)
9. [一次完整回合的走查](#9-一次完整回合的走查)
10. [开放问题](#10-开放问题)

---

## 1. 为什么不用单一模式

《染·钟楼谜团》的规则有三种截然不同的"时间形状"：

| 阶段 | 时间形状 | 自然模型 |
|---|---|---|
| **夜晚** | 严格顺序（行动值 0 → 118），每个角色在自己的槽位醒来一次，做完就睡 | 线性管线（中间件） |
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
│  │  ─ 状态修饰（醉酒/中毒/保护）                       │  │
│  │  ─ 说书人决策点                                     │  │
│  │  ─ 玩家/阵营/角色状态                               │  │
│  └────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────┘
```

三个执行器共享同一个插件注册表，但各自只调用插件声明的相关钩子。横切层对所有执行器透明。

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
    onFirstNight?: NightAction;        // 首夜
    onNight?: NightAction;             // 除首夜外的每个夜晚
    onDeath?: DeathTrigger;            // 自己死亡时
    onOtherDeath?: DeathListener;      // 别人死亡时（祖母、送葬者）
    onNomination?: DayListener;        // 白天提名事件
    onExecution?: DayListener;         // 白天处决事件
    onPublicClaim?: DayListener;       // 白天公开声明（灵言师关键词、猎手等）
    passive?: PassiveModifier;         // 常驻修饰（士兵、茶艺师、陌客）
  };

  // 元数据：调整设置
  setup?: {
    outsiderDelta?: number;   // [+1外来者] [-1外来者]
    minionDelta?: number;
    extraRoles?: string[];    // [+落难少女] [+国王]
  };
}
```

### 关键约束

- **插件不知道其他插件的存在**。所有交互通过宿主提供的 `ctx` 完成。这保证插件可以独立测试、独立加载。
- **能力分两类**：
  - **询问式**（占卜师得知信息、洗衣妇得知玩家）→ 挂在 `onNight` / `onFirstNight`
  - **修饰式**（士兵使恶魔能力无效、茶艺师保护邻居）→ 挂在 `passive`，由死亡结算管道或状态修饰层读取
- **限次能力**（食人族、哲学家、教授、刺客、灵言师…）由插件自己维护 `usesRemaining`，宿主提供持久化。
- **行动顺序表是配置，不是代码**。`CharacterSkills.md` 末尾的表格可以直接编译成插件的 `order` 字段，新增角色不需要改执行器。

### 举例

```ts
// 洗衣妇：首夜得知两名玩家和一个镇民角色
const washerwoman: CharacterPlugin = {
  id: 'washerwoman',
  team: 'townsfolk',
  firstNightOrder: 126,
  hooks: {
    onFirstNight: async (ctx) => {
      const townsfolk = ctx.players.filter(
        p => p.role.team === 'townsfolk' && p !== ctx.self
      );
      if (townsfolk.length === 0) {
        await ctx.learn({ type: 'noTownsfolk' });
        return;
      }
      const target = ctx.random.pick(townsfolk);
      const decoy = ctx.random.pick(
        ctx.players.filter(p => p !== target && p !== ctx.self)
      );
      await ctx.learn({
        type: 'twoPlayersOneRole',
        players: [target, decoy],
        role: target.role,
      });
    },
  },
};

// 士兵：恶魔的负面能力对我无效
const soldier: CharacterPlugin = {
  id: 'soldier',
  team: 'townsfolk',
  hooks: {
    passive: {
      deathImmunity: (ctx, cause) => cause.source.team === 'demon',
    },
  },
};

// 贞洁者：首次被提名时，如果提名者是镇民，提名者立即被处决
const chaste: CharacterPlugin = {
  id: 'chaste',
  team: 'townsfolk',
  hooks: {
    onNomination: async (ctx, event) => {
      if (event.nominee !== ctx.self) return;
      if (ctx.state.usedChasteAbility) return;
      ctx.state.usedChasteAbility = true;
      if (event.nominator.role.team === 'townsfolk') {
        await ctx.execute(event.nominator);   // 走死亡结算管道
      }
    },
  },
};
```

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

  // 从注册表中挑出今晚要行动的角色，按行动值排序
  const actors = state.alivePlayers
    .map(p => ({
      player: p,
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

### 谁"应该行动"

- **首夜**：查 `firstNightOrder`，没有就跳过。
- **其他夜晚**：查 `order`，且跳过某些角色（驱魔人、僧侣、半兽人等在首夜不行动）。
- **死亡玩家是否行动**？看角色：
  - 守鸦人、贤者、月之子在死亡时行动 → 挂在 `onDeath`，不走夜晚管线
  - 罂粟种植者死亡触发其他事件 → 挂在 `onDeath`
  - 利维坦、异端分子等"即使你已死亡"的能力 → 死亡玩家仍然在管线里
- **醉酒/中毒玩家**：**仍然被"唤醒"**（走完中间件），但拿到的是被污染的能力（见第 7 节）。这是关键：不能跳过他们，否则会泄露"你没被唤醒 = 你中毒了"的信息。

### 行动顺序表就是配置

`CharacterSkills.md` 末尾的行动顺序表可以**直接编译成插件的 `order` 字段**。表格里的"奇数行动值是自定义角色"注释也提示了：自定义角色可以插入到任意偶数行动值之间，不需要重排官方角色。

---

## 5. 白天事件总线

白天没有严格的顺序，任何人都可能响应任何事件。用 pub/sub：

```ts
type DayEvent =
  | { type: 'nomination'; nominator: Player; nominee: Player }
  | { type: 'vote'; voter: Player; nominee: Player; inFavor: boolean }
  | { type: 'execution'; player: Player }
  | { type: 'publicClaim'; player: Player; claim: string }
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

### 举例

```ts
// 灵言师：说出关键词的善良玩家当晚转变为邪恶
const fearmonger: CharacterPlugin = {
  id: 'fearmonger',
  team: 'minion',
  hooks: {
    onPublicClaim: async (ctx, event) => {
      if (event.player.alignment === 'good' && event.claim.includes(ctx.state.keyword)) {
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
      if (event.player !== ctx.self) return;
      if (event.claim.type !== 'slayerShot') return;
      if (ctx.state.usedSlayerShot) return;
      ctx.state.usedSlayerShot = true;
      if (event.claim.target.role.team === 'demon') {
        await ctx.kill(event.claim.target, { source: ctx.self, cause: 'slayer' });
      }
    },
  },
};
```

### 为什么不用中间件

考虑"提名"这个事件：贞洁者、恐惧之灵、维齐尔、哥布林、魔像、街头风琴手…都可能响应。如果用中间件，每个插件都要包一层 `next()`，但插件之间没有顺序依赖（贞洁者的处理和恐惧之灵的处理互不影响），强行排序只会引入人为耦合。事件总线让"谁关心谁订阅"，更自然。

---

## 6. 死亡结算管道

这是最需要小心的一层。一次"死亡意图"要经过多个阶段才能变成"实际死亡"。

```
┌──────────────────────────────────────────────────────────┐
│  死亡意图 (DeathIntent)                                   │
│  { target: Player, source: Plugin, cause: 'demon'|... }  │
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
       │ ─ 镇长 (代死)                         │
       └─────────────────┬───────────────────┘
                         ↓
       ┌─────────────────────────────────────┐
       │ 阶段 2: 仲裁                          │
       │ ─ 刺客的"穿透"优先于所有阻止          │
       │ ─ 如果所有修饰都阻止 → 不死           │
       │ ─ 镇长代死：选择另一个玩家死亡        │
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

```ts
interface DeathResolver {
  submit(intent: DeathIntent): Promise<DeathOutcome>;
}

interface DeathOutcome {
  actuallyDied: Player[];
  preventedBy: Array<{ player: Player; plugin: string }>;
  chainTriggered: DeathIntent[];
}
```

### 为什么不能是简单的 middleware

考虑这个场景：小恶魔杀了 A，A 是士兵（免疫恶魔），但 B 是刺客（今晚选了 A，"即使因为任何原因让他不会死亡"）。这时候：

- 士兵的免疫要**失效**（刺客穿透）
- 但茶艺师的邻近保护**仍然生效**？还是也失效？

规则书的答案是：刺客的能力**穿透所有阻止**，但只在刺客自己的那次死亡意图上生效。所以管道需要**按死亡意图分别结算**，而不是全局合并。

Middleware 链难以表达"每条意图独立走完全程"，管道 + 每阶段可插入策略更清晰。

### 阶段 4 的顺序

"死亡时"能力的触发顺序也需要定义。建议：

1. 先触发**死者自己的**能力（守鸦人、贤者、月之子、呆瓜）
2. 再触发**其他人的**响应能力（祖母、农夫、罂粟种植者、心上人、理发师、瘟疫医生）
3. 最后处理**连锁死亡**（递归回到阶段 1）

这个顺序保证了"死者先知道自己死了，再触发别人的响应"，符合规则书的叙述顺序。

---

## 7. 状态修饰层（醉酒/中毒）

**醉酒和中毒不是事件，是能力的"失真滤镜"**。

```ts
function applyStatusModifiers(ctx: NightContext, player: Player): NightContext {
  if (!player.status.drunken && !player.status.poisoned) {
    return ctx;
  }

  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'learn') {
        // 返回假信息：说书人生成一个"看起来合理"的答案
        return async (query: LearnQuery) => {
          const fake = await ctx.storyteller.generatePlausibleLie(query, ctx.state);
          return target.learn(fake);
        };
      }
      if (prop === 'kill' || prop === 'execute' || prop === 'protect') {
        // 副作用静默失效，但玩家"以为"自己做了
        return async (...args: unknown[]) => {
          await target.learn({ type: 'actionAccepted', args });  // 假装成功
          return { silentlyFailed: true };
        };
      }
      return Reflect.get(target, prop);
    },
  });
}
```

### 关键点

- **玩家不知道自己是酒鬼**（酒鬼角色本身）。所以装饰器必须完全透明：玩家看到的界面、得到的反馈都像是能力生效了，但实际结果被替换。
- **说书人生成假信息**是核心机制。这需要说书人层（可以是 AI、可以是人）能理解"什么样的答案是合理的谎言"。
- **保护状态**（僧侣/旅店老板/茶艺师）不是装饰器，而是**死亡结算管道的输入**（见第 6 节）。装饰器只处理"能力输出被污染"的情况。
- **醉酒和中毒的区别**：醉酒是"能力失效 + 收到假信息"，中毒是"能力失效 + 收到假信息 + 可能死亡"（普卡的毒）。在装饰器层可以统一处理，差异在状态标记的元数据里。

### 为什么不是中间件

如果把醉酒做成中间件，中间件需要：

1. 拦截能力的调用
2. 知道能力的"真输出"是什么
3. 生成一个"假输出"替换

第 2 步是致命的：中间件层不应该知道每个能力的具体语义。装饰器模式把"污染"下推到能力调用的上下文里，能力本身仍然正常执行（只是拿到的是假数据），耦合更低。

---

## 8. 说书人决策点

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
| 所有醉酒/中毒玩家 | 说书人生成假信息 |

这些不能硬编码在插件里。插件通过 `ctx.storyteller.decide(question)` 显式让出控制权：

```ts
interface Storyteller {
  decide<T>(question: StorytellerQuestion<T>): Promise<T>;
  generatePlausibleLie(query: LearnQuery, state: GameState): Promise<LearnResult>;
}

type StorytellerQuestion<T> =
  | { type: 'choosePlayer'; prompt: string; candidates: Player[] }
  | { type: 'chooseAlignment'; prompt: string }
  | { type: 'chooseRole'; prompt: string; candidates: Role[] }
  | { type: 'freeform'; prompt: string; schema: Schema<T> };
```

### 说书人的三种实现

- **人类**（在线模式）：说书人客户端弹出决策界面，等待人类输入
- **AI**（单机模式）：调用 LLM 生成合理决策
- **规则脚本**（教程模式）：预设答案，用于新手引导

插件不关心是哪种，只调用 `ctx.storyteller.decide(...)`。这个抽象让同一套插件代码可以在不同模式下运行。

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

---

## 9. 一次完整回合的走查

假设场景：8 人局，首夜。

**角色分配**：

| 玩家 | 角色 | 行动值（首夜） |
|---|---|---|
| P1 | 洗衣妇 | 126 |
| P2 | 占卜师 | 250 |
| P3 | 士兵 | （被动） |
| P4 | 小恶魔 | 154 |
| P5 | 投毒者 | 58 |
| P6 | 酒鬼（以为自己是共情者） | 248 |
| P7 | 陌客 | 1 |
| P8 | 罂粟种植者 | 16 |

**首夜执行**（按行动值升序）：

1. **陌客 (1)**：无首夜能力，跳过。

2. **罂粟种植者 (16)**：`onFirstNight` 触发，标记"爪牙和恶魔互不认识"状态。

3. **投毒者 (58)**：`onFirstNight` 触发，选择 P3（士兵）中毒。
   - 状态修饰层：`P3.status.poisoned = true`（直到明天黄昏）

4. **洗衣妇 (126)**：`onFirstNight` 触发。
   - 宿主从注册表挑一个镇民角色（排除自己）。
   - 假设挑了 P3（士兵），返回两名玩家 `[P3, P7]` 和角色"士兵"。
   - **P1 没中毒**，所以信息是真的。

5. **小恶魔 (154)**：`onFirstNight` 触发。
   - 选择 P3（士兵）杀死。
   - **死亡结算管道启动**：
     - 阶段 1：士兵的 `passive.deathImmunity` 触发（免疫恶魔能力）。
     - 阶段 2：仲裁 → 阻止。
     - 阶段 3：不执行死亡。
     - 阶段 4：无死亡触发。
   - 结果：P3 存活。

6. **酒鬼/共情者 (248)**：`onFirstNight` 触发。
   - 状态修饰层：`P6.status.drunken = true`（永久）。
   - 装饰器包裹 `ctx.learn`，调用 `storyteller.generatePlausibleLie({ type: 'empathCount' }, state)`。
   - 说书人返回一个假数字（比如 1，实际是 0）。
   - P6 看到"1"，以为自己真的是共情者。

7. **占卜师 (250)**：`onFirstNight` 触发。
   - 选择两名玩家（比如 P4 和 P5），询问"其中是否有恶魔"。
   - 真答案：是（P4 是小恶魔）。
   - 但占卜师有"干扰项"机制：一名善良玩家始终被当作恶魔。
   - 宿主在装饰器层处理这个：如果占卜师选中了干扰项，返回"是"。

8. **夜晚结束**，进入白天。

**白天事件**：

- P2 提名 P4 → `DayBus.emit({ type: 'nomination', nominator: P2, nominee: P4 })`
- 所有插件的 `onNomination` 处理器被调用（贞洁者、恐惧之灵等，本例中无）
- 投票 → `DayBus.emit({ type: 'vote', ... })` × N
- 处决 → `DayBus.emit({ type: 'execution', player: P4 })`
- 死亡结算管道：P4 是小恶魔，被处决 → 死亡
  - 阶段 1：无阻止修饰（小恶魔没有免疫）
  - 阶段 2：仲裁 → 执行
  - 阶段 3：P4 标记为死亡
  - 阶段 4：无"死亡时"能力（小恶魔没有）
  - 阶段 5：无连锁
- 游戏结束检查：恶魔死亡 → 善良阵营获胜。

---

## 10. 开放问题

1. **说书人 AI 的实现**：生成"合理的谎言"需要多强的模型？是否可以预生成一个谎言库？醉酒玩家收到的假信息是否需要"看起来合理但事后可以复盘"？

2. **状态持久化**：限次能力（食人族、哲学家、教授等）的 `usesRemaining` 存在哪里？插件实例还是全局状态？如果是插件实例，角色转换（麻脸巫婆、方古）时如何处理？

3. **角色转换**：麻脸巫婆、方古、红唇女郎、工程师、巡山人等会改变玩家的角色。插件实例是替换还是叠加？转换后的行动值如何计算（今晚已经行动过的角色，转换后是否再次行动）？

4. **旅行者**：旅行者不在行动顺序表里，但有自己的能力（乞丐、枪手、盗贼等）。如何融入夜晚管线？建议：旅行者有独立的行动值区间，或者在管线末尾统一处理。

5. **自定义角色**：行动顺序表里注明"奇数行动值是自定义角色"。插件注册表是否支持热加载？自定义角色的 `order` 如何与官方角色协调？

6. **网络同步**：如果是多人在线：
   - 夜晚管线是服务器权威还是客户端预测？
   - 醉酒玩家的假信息如何在客户端渲染而不泄露真相？（建议：服务器只发送"你看到的"，不发送"真相"）
   - 说书人决策的延迟如何处理？（人类说书人可能需要几分钟）

7. **复盘与日志**：游戏结束后是否需要展示"真相时间线"？如果需要，所有装饰器层的"假信息"和"真信息"都要被记录。

8. **测试策略**：
   - 单元测试：每个插件独立测试（mock `ctx`）
   - 集成测试：夜晚管线 + 死亡结算管道的组合场景
   - 回归测试：官方规则书里的经典判例（刺客 vs 士兵、镇长代死、祖母跟随…）

---

## 附录：与 `CharacterSkills.md` 的映射

| `CharacterSkills.md` 章节 | 对应架构层 |
|---|---|
| 首个夜晚·你会得知 | 插件 `hooks.onFirstNight` |
| 每个夜晚·你会得知 | 插件 `hooks.onNight` + `ctx.learn` |
| 每个夜晚·你要选择 | 插件 `hooks.onNight` + `ctx.choose` |
| 限次能力 | 插件状态 `usesRemaining` |
| 被动触发 | 插件 `hooks.passive` |
| 公开触发能力 | 插件 `hooks.onPublicClaim` + 白天事件总线 |
| 死亡触发能力 | 插件 `hooks.onDeath` + 死亡结算管道阶段 4 |
| 认知覆盖（酒鬼/疯子/提线木偶） | 状态修饰层 + 说书人决策 |
| 设置调整（[+1外来者] 等） | 插件 `setup` 元数据 |
| 行动顺序表 | 插件 `order` / `firstNightOrder` 字段 |
