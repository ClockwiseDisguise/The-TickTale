/**
 * 血染钟楼 · Promise 极简演示
 *
 * 运行：node examples/promise-night-demo.ts
 * （Node 22.18+ / 24 原生支持直接跑 .ts，会剥掉类型注解）
 *
 * 这个文件只讲一件事：Promise 是「取餐号」，await 是「凭票取餐」。
 * 它用钟楼谜团的首夜做背景，因为那里的顺序是规则强制的。
 */

import { inspect } from 'node:util';

const t0 = performance.now();
const stamp = () => String(Math.round(performance.now() - t0)).padStart(4, ' ');

const log = (who: string, msg: string) => {
  console.log(`[${stamp()}ms] ${who} › ${msg}`);
};

const head = (title: string) => {
  console.log(`\n${'═'.repeat(76)}`);
  console.log(title);
  console.log('═'.repeat(76));
};

// ════════════════════════════════════════════════════════════════════
// ① Promise 就是取餐号
// ════════════════════════════════════════════════════════════════════

head('① Promise 就是取餐号');

/**
 * 最小 Promise：把 setTimeout 的回调式 API 包成 Promise。
 * `new Promise((resolve) => ...)` 里的 resolve 就是「叫号」。
 */
function sleep(durationMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, durationMs);
  });
}

/** 模拟说书人思考：真的会花时间，所以返回 Promise 而不是 string。 */
async function askStoryteller(prompt: string, answer: string, thinkMs = 40): Promise<string> {
  log('说书人', `思考「${prompt}」…`);
  await sleep(thinkMs);
  log('说书人', `裁定「${answer}」`);
  return answer;
}

const ticket = askStoryteller('3 号是不是恶魔？', '不是', 120);
log('插件', `拿到小票：${inspect(ticket)}`);
log('插件', '↑ 后厨还在做，但代码已经走到下一行了');
log('插件', '先干点别的：渲染界面…');
await sleep(20);
log('插件', '界面渲染完了');
log('插件', `再瞄一眼小票：${inspect(ticket)}`);
const answer = await ticket;
log('插件', `凭票取餐 → ${answer}`);
log('插件', `取完再看小票：${inspect(ticket)}（定住了，不能再变）`);

// ════════════════════════════════════════════════════════════════════
// ② 夜晚管线：有 await vs 没有 await
// ════════════════════════════════════════════════════════════════════

head('② 首夜：投毒者(58) → 洗衣妇(126) → 小恶魔(154)');

interface RosterEntry {
  readonly seat: number;
  readonly role: string;
}

const roster: RosterEntry[] = [
  { seat: 1, role: '洗衣妇' },
  { seat: 3, role: '士兵' },
  { seat: 4, role: '小恶魔' },
  { seat: 5, role: '投毒者' },
];

const roleOf = (seat: number): string => roster.find((p) => p.seat === seat)?.role ?? '?';

/** 中了毒 / 醉酒的座位：能力照跑，但输出被替换成假信息。 */
const poisoned = new Set<number>();

/** 玩家点人 —— 要真的等人点击，所以是 Promise。 */
async function choosePlayer(label: string, candidates: number[], thinkMs = 90): Promise<number> {
  log(label, `等待玩家点击（候选 ${candidates.join('/')} 号）…`);
  await sleep(thinkMs);
  const picked = candidates[0] ?? 0;
  log(label, `玩家点了 ${picked} 号`);
  return picked;
}

/** 把真话改写成一条「看起来很合理的谎言」。 */
function lieFor(truth: string): string {
  if (truth.includes('士兵')) return '2 号或 4 号其中一位是占卜师';
  return '（说书人编的另一条假信息）';
}

interface NightCtx {
  readonly seat: number;
  readonly role: string;
  learn(info: string): Promise<void>;
}

/**
 * 插件拿到的工具箱。注意「是否中毒」不是在 learn 里现查的 ——
 * 真实实现里是宿主在把 ctx 递过去之前套一层透明 Proxy（Architecture.md §7）。
 */
function makeCtx(seat: number, role: string): NightCtx {
  const isPoisoned = poisoned.has(seat);

  return {
    seat,
    role,
    async learn(info: string) {
      await sleep(15);
      if (isPoisoned) {
        log(`${seat}号(${role})`, `【屏幕】${lieFor(info)}`);
        log('  ↳失真滤镜', `真相是「${info}」—— 玩家永远看不到`);
      } else {
        log(`${seat}号(${role})`, `【屏幕】${info}`);
      }
    },
  };
}

/** 死亡结算管道（真实实现有 5 个阶段，这里压成 2 个）。 */
async function deathPipeline(target: number): Promise<boolean> {
  log('　死亡管道', `阶段 1：收集阻止修饰（目标 ${target} 号）`);
  await sleep(20);

  const role = roleOf(target);
  if (role === '士兵' && !poisoned.has(target)) {
    log('　死亡管道', '阶段 2：士兵免疫恶魔能力 → 阻止');
    return false;
  }

  log('　死亡管道', `阶段 2：无有效阻止 → ${target} 号死亡`);
  return true;
}

interface NightAction {
  readonly order: number;
  readonly seat: number;
  readonly role: string;
  readonly run: (ctx: NightCtx) => Promise<void>;
}

const night: NightAction[] = [
  {
    order: 58,
    seat: 5,
    role: '投毒者',
    async run() {
      log('5号(投毒者)', '醒来 —— 想毒人，得先等玩家做选择');
      const target = await choosePlayer('5号(投毒者)', [1, 3]);
      poisoned.add(target);
      log('5号(投毒者)', `给 ${target} 号下毒（此后该座位的能力全部失真）`);
    },
  },
  {
    order: 126,
    seat: 1,
    role: '洗衣妇',
    async run(ctx) {
      log('1号(洗衣妇)', '醒来 —— 要查登记结果，得等说书人裁定');
      await askStoryteller('谁在我眼里算镇民？（排除我自己）', '3 号、5 号');
      log('1号(洗衣妇)', '挑 3 号当真货、5 号当陪衬');
      await ctx.learn('3 号或 5 号其中一位是士兵');
    },
  },
  {
    order: 154,
    seat: 4,
    role: '小恶魔',
    async run() {
      log('4号(小恶魔)', '醒来 —— 选择杀害 3 号');
      const died = await deathPipeline(3);
      log('4号(小恶魔)', died ? '3 号死了' : '3 号没死（被能力挡下）');
    },
  },
];

/** 正确：一条一条 await。规则要求严格顺序，代码就把顺序写出来。 */
async function runNightSequential(): Promise<void> {
  for (const action of night) {
    const ctx = makeCtx(action.seat, action.role);
    await action.run(ctx);
  }
}

/** 常见 bug：把小票攒起来最后一起等 → 三个人同时在跑。 */
async function runNightConcurrent(): Promise<void> {
  const tickets = night.map((action) => action.run(makeCtx(action.seat, action.role)));
  await Promise.all(tickets);
}

console.log('\n>>> 版本 A：漏掉 await（把小票攒进数组，最后一起 Promise.all）\n');
poisoned.clear();
const startA = performance.now();
await runNightConcurrent();
console.log(
  `\n   ⚠️  整晚 ${Math.round(performance.now() - startA)}ms 就跑完了 —— 看起来更快，但顺序全乱了：`,
);
console.log('      · 1号洗衣妇开口时毒还没落地 → 她说的是【真话】');
console.log('      · 4号小恶魔的死亡管道在洗衣妇之前就结算完了');
console.log('      · 三个人同时在跑，谁先谁后取决于谁的 setTimeout 更短');

console.log('\n>>> 版本 B：每条都 await（规则要求的严格顺序）\n');
poisoned.clear();
const startB = performance.now();
await runNightSequential();
console.log(
  `\n   ✅ 整晚 ${Math.round(performance.now() - startB)}ms —— 因果链成立：`,
);
console.log('      · 毒先落地 → 洗衣妇的能力失真 → 她拿到【假信息】');
console.log('      · 小恶魔必须等前两人都结束才开始');
console.log('      · 每一行的耗时相加，因为它们是串行的');

// ════════════════════════════════════════════════════════════════════
// ③ await 不挑食：等「值」和等「Promise」都行
// ════════════════════════════════════════════════════════════════════

head('③ await 既能等 Promise，也能等普通值');

// night-pipeline.ts 里的 NightContextBuilder 就是这样声明的：
//   (request) => NightContext | Promise<NightContext>
// 所以测试里可以写同步版本，引擎照样 await。

const buildSync = () => ({ seat: 1, role: '洗衣妇' });
const buildAsync = async () => {
  await sleep(10);
  return { seat: 1, role: '洗衣妇' };
};

log('引擎', `await 普通值          → ${(await buildSync()).role}`);
log('引擎', `await Promise 包装值 → ${(await buildAsync()).role}`);
log('引擎', '两种写法对调用者完全一样');

head('演示结束');
