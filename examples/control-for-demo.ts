/**
 * controlFor 到底干什么 —— 用真实 scheduler + runNight 验证。
 *
 * 运行：npx tsx examples/control-for-demo.ts
 */
import type { GameState } from '../packages/core/src/domain/game-state.js';
import type { GameId } from '../packages/core/src/domain/ids.js';
import type { Player } from '../packages/core/src/domain/player.js';
import type { NightContext } from '../packages/core/src/night/night-context.js';
import type { NightContextRequest } from '../packages/core/src/night/night-pipeline.js';
import { runNight } from '../packages/core/src/night/night-pipeline.js';
import type { CharacterPlugin } from '../packages/core/src/plugin/character-plugin.js';
import type { CharacterRegistry } from '../packages/core/src/plugin/plugin-registry.js';
import type { ChooseContext } from '../packages/core/src/plugin/plugin-context.js';
import type { QueryContext } from '../packages/core/src/perception/query-context.js';
import type { RandomSource } from '../packages/core/src/ports/random-source.js';
import type { StorytellerDecider } from '../packages/core/src/storyteller/decision-point.js';

const log = (m: string) => console.log(m);
const head = (t: string) => console.log(`\n${'═'.repeat(74)}\n${t}\n${'═'.repeat(74)}`);

function makeRegistry(list: readonly CharacterPlugin[]): CharacterRegistry {
  const byId = new Map(list.map((p) => [p.id, p]));
  return {
    register: (p) => void byId.set(p.id, p),
    get: (id) => byId.get(id),
    has: (id) => byId.has(id),
    all: () => [...byId.values()],
    byTeam: (team) => [...byId.values()].filter((p) => p.team === team),
    byActionValue: () => [...byId.values()],
  };
}

const players: Player[] = [
  { seat: 1, role: 'washerwoman', alignment: 'good', alive: true },
  { seat: 4, role: 'imp', alignment: 'evil', alive: true },
  { seat: 5, role: 'poisoner', alignment: 'evil', alive: true },
];
const state: GameState = { gameId: 'g1' as GameId, players, phase: 'night', dayNumber: 0 };

// ══════════════════════════════════════════════════════════════
head('① controlFor 只是个工厂：进去 seat+role，出来一个遥控器');
// ══════════════════════════════════════════════════════════════

const registry = makeRegistry([
  { id: 'poisoner', team: 'minion', firstNightOrder: 58, hooks: { onFirstNight: async () => {} } },
  { id: 'washerwoman', team: 'townsfolk', firstNightOrder: 126, hooks: { onFirstNight: async () => {} } },
]);
const { createNightScheduler } = await import('../packages/core/src/night/night-scheduler.js');

const s = createNightScheduler(state, registry);
const a = s.controlFor(5, 'poisoner');
const b = s.controlFor(5, 'poisoner');
const c = s.controlFor(1, 'washerwoman');

log(`  s.controlFor(5,'poisoner') 返回 ${typeof a}，字段：[${Object.keys(a).join(', ')}]`);
log(`  两次同样的参数是同一个对象吗？ ${a === b}   ← 每次都新建，但行为一样`);
log(`  不同身份是同一个对象吗？      ${a === c}   ← 不同`);

// ══════════════════════════════════════════════════════════════
head('② 身份绑在哪：insert 出来的条目，owner/role 是【调用者】的');
// ══════════════════════════════════════════════════════════════

log('  动作 58 的执行者插入一条 100 的动作');
s.controlFor(5, 'poisoner').insert(async () => {}, { order: 100 });
log('  动作 1 的执行者也插入一条 200 的动作');
s.controlFor(1, 'washerwoman').insert(async () => {}, { order: 200 });

for (const e of s.pending()) {
  log(`    order=${String(e.order).padStart(4)}  kind=${e.kind.padEnd(8)}  role=${e.role.padEnd(12)}  owner=座位${e.owner.seat}`);
}
log('  ↑ 100 那条记的是 座位5/poisoner；200 那条是 座位1/washerwoman');
log('  ↑ 注意：这两个遥控器从来没被告知"我是谁"以外的任何事');
s.close();

// ══════════════════════════════════════════════════════════════
head('③ runNight 里：每条动作拿到的遥控器，都绑在【它自己】身上');
// ══════════════════════════════════════════════════════════════

const seenControls: { seat: number; role: string; sameAsCtx: boolean }[] = [];
let ctxBySeat = new Map<number, NightContext>();

const plugins: CharacterPlugin[] = [
  {
    id: 'poisoner', team: 'minion', firstNightOrder: 58,
    hooks: {
      onFirstNight: async (ctx) => {
        log(`  [58] 投毒者醒来（ctx.self.seat=${ctx.self.seat}）`);
        log('       它调用 ctx.night.insert 安排一条 100 的动作');
        ctx.night.insert(async (inner) => {
          log(`       [100] 插入的动作跑了，inner.self.seat=${inner.self.seat}，角色=${inner.self.role}`);
        }, { order: 100 });
      },
    },
  },
  {
    id: 'washerwoman', team: 'townsfolk', firstNightOrder: 126,
    hooks: {
      onFirstNight: async (ctx) => {
        log(`  [126] 洗衣妇醒来（ctx.self.seat=${ctx.self.seat}）`);
      },
    },
  },
  {
    id: 'imp', team: 'demon', firstNightOrder: 154,
    hooks: {
      onFirstNight: async (ctx) => {
        log(`  [154] 小恶魔醒来（ctx.self.seat=${ctx.self.seat}）`);
      },
    },
  },
];

const requests: NightContextRequest[] = [];
const buildContext = (req: NightContextRequest): NightContext => {
  requests.push(req);
  const ctx: NightContext = {
    self: { seat: req.owner.seat, alive: req.owner.alive, role: req.role, team: 'townsfolk', alignment: 'good' },
    players: state.players.map((p) => ({ seat: p.seat, alive: p.alive })),
    query: {} as QueryContext,
    storyteller: {} as StorytellerDecider,
    random: {} as RandomSource,
    choose: {} as ChooseContext,
    state: {},
    night: req.night,
    learn: async () => {},
    kill: async () => ({ actuallyDied: [], preventedBy: [], chainTriggered: [] }),
    protect: async () => {},
    nightNumber: req.nightNumber,
  };
  return ctx;
};

log('  开始跑夜：');
await runNight(state, { registry: makeRegistry(plugins), buildContext });

log('\n  宿主收到的上下文请求（顺序即执行顺序）：');
for (const r of requests) {
  log(`    座位${r.owner.seat}  role=${r.role.padEnd(12)}  night 是遥控器吗=${typeof r.night === 'object'}`);
}

// 验证每条拿到的遥控器互不相同
const controls = requests.map((r) => r.night);
const unique = new Set(controls).size;
log(`\n  ${controls.length} 条动作拿到了 ${unique} 个不同的遥控器对象  ← 每条一个`);
log('  ★ controlFor 在循环里【每条动作调一次】，不是整晚一个');

// ══════════════════════════════════════════════════════════════
head('④ 关键场景：借来的动作不能偷看别人的角色');
// ══════════════════════════════════════════════════════════════

log('  假设 5 号（恶魔）在 58 槽插入一条动作，让 4 号（士兵）跑');
log('  如果 insert 允许指定 owner=4，那条动作的 ctx.self.role 就会是士兵');
log('  → 5 号就白嫖到了 4 号的身份');
log('');
log('  实际实现：insert 完全不接受 owner 参数，owner 只能在 controlFor(seat, role) 时定');
log('  → 5 号手里的遥控器，只能以 5 号的身份插动作');

// ══════════════════════════════════════════════════════════════
head('⑤ 同一个遥控器，suppress 也是"以它的身份"看你给的目标');
// ══════════════════════════════════════════════════════════════

const noop = async () => {};
const s2 = createNightScheduler(state, makeRegistry([
  { id: 'poisoner', team: 'minion', firstNightOrder: 58, hooks: { onFirstNight: noop } },
  { id: 'washerwoman', team: 'townsfolk', firstNightOrder: 126, hooks: { onFirstNight: noop } },
  { id: 'imp', team: 'demon', firstNightOrder: 154, hooks: { onFirstNight: noop } },
]));

log('  初始表：');
for (const e of s2.pending()) log(`    order=${String(e.order).padStart(4)} role=${e.role} owner=座位${e.owner.seat}`);

log('\n  5 号取到遥控器后，suppress(座位4)');
s2.controlFor(5, 'poisoner').suppress({ seat: 4, alive: true });

log('  现在的表：');
for (const e of s2.pending()) log(`    order=${String(e.order).padStart(4)} role=${e.role} owner=座位${e.owner.seat}`);
log('  ↑ 4 号（小恶魔）那条被删了，1 号（洗衣妇）不受影响');
log('  ★ suppress 只作用于"目标玩家还没跑的角色条目"，和遥控器自己的身份无关');
s2.close();

head('结束');
