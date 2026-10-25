/**
 * 插件状态：唯一形状 `PluginState`，由宿主按 (座位, 角色) 提供。
 *
 * 运行：npx tsx examples/plugin-state-dynamic-demo.ts
 */
import type { GameState } from '../packages/core/src/domain/game-state.js';
import type { GameId } from '../packages/core/src/domain/ids.js';
import type { Player } from '../packages/core/src/domain/player.js';
import type { NightContext } from '../packages/core/src/night/night-context.js';
import type { NightContextRequest } from '../packages/core/src/night/night-pipeline.js';
import { runNight } from '../packages/core/src/night/night-pipeline.js';
import type { CharacterPlugin } from '../packages/core/src/plugin/character-plugin.js';
import type { CharacterRegistry } from '../packages/core/src/plugin/plugin-registry.js';
import type { PluginState } from '../packages/core/src/plugin/plugin-state.js';
import type { ChooseContext } from '../packages/core/src/plugin/plugin-context.js';
import type { QueryContext } from '../packages/core/src/perception/query-context.js';
import type { RandomSource } from '../packages/core/src/ports/random-source.js';
import type { StorytellerDecider } from '../packages/core/src/storyteller/decision-point.js';

const log = (m: string) => console.log(m);
const head = (t: string) => console.log(`\n${'═'.repeat(74)}\n${t}\n${'═'.repeat(74)}`);

// ══════════════════════════════════════════════════════════════
head('① 插件对象里没有 state 这个键');
// ══════════════════════════════════════════════════════════════

const slayer: CharacterPlugin = {
  id: 'slayer',
  team: 'townsfolk',
  order: 500,
  hooks: {
    onNight: async (ctx) => {
      // 自定义字段写入自由（索引签名）；
      const used = ctx.state.usedSlayerShot;      // 读出来是 unknown
      if (typeof used === 'boolean' && used) return;
      ctx.state.usedSlayerShot = true;
    },
  },
};

log(`  Object.keys(插件) = [${Object.keys(slayer).join(', ')}]`);
log(`  有 'state' 这个键吗？ ${'state' in slayer}`);
log(`  → 状态不属于插件；插件只是一个常量对象`);

// ══════════════════════════════════════════════════════════════
head('② PluginState 是唯一形状：写自由，读要收窄');
// ══════════════════════════════════════════════════════════════

const sample: PluginState = {};
sample.usedSlayerShot = true;                    // ✅ 写：索引签名放行
sample.usesRemaining = { slayerShot: 0 };        // ✅ 写：唯一有约束的字段
const raw = sample.usedSlayerShot;               // unknown
log(`  写入后：${JSON.stringify(sample)}`);
log(`  读出 usedSlayerShot 的类型是 unknown，需要自己收窄：`);
if (typeof raw === 'boolean') {
  log(`    typeof 收窄之后 → ${raw}`);
}

// ══════════════════════════════════════════════════════════════
head('③ 宿主按 (座位, 角色) 提供状态');
// ══════════════════════════════════════════════════════════════

const stateBySeatAndRole = new Map<string, PluginState>();
const stateFor = (seat: number, role: string): PluginState => {
  const key = `${seat}:${role}`;
  let s = stateBySeatAndRole.get(key);
  if (!s) {
    s = {};
    stateBySeatAndRole.set(key, s);
    log(`  [宿主] 为 ${key} 新建状态`);
  }
  return s;
};

// ══════════════════════════════════════════════════════════════
head('④ 跑两夜：同一个插件对象服务两名玩家，状态互相独立');
// ══════════════════════════════════════════════════════════════

const players: Player[] = [
  { seat: 1, role: 'slayer', alignment: 'good', alive: true },
  { seat: 2, role: 'slayer', alignment: 'good', alive: true },
];

const register = new Map<string, CharacterPlugin>([['slayer', slayer]]);
const registry: CharacterRegistry = {
  register: (p) => void register.set(p.id, p),
  get: (id) => register.get(id),
  has: (id) => register.has(id),
  all: () => [...register.values()],
  byTeam: (team) => [...register.values()].filter((p) => p.team === team),
  byActionValue: () => [...register.values()],
};

const observed: string[] = [];

const spy: CharacterPlugin = {
  id: 'slayer',
  team: 'townsfolk',
  order: 500,
  hooks: {
    onNight: async (ctx) => {
      const used = ctx.state.usedSlayerShot;
      observed.push(`座位${ctx.self.seat} 第${ctx.nightNumber}夜 醒来时 usedSlayerShot=${String(used)}`);
      ctx.state.usedSlayerShot = true;
    },
  },
};
register.set('slayer', spy);

const buildContext = (req: NightContextRequest): NightContext => ({
  self: { seat: req.owner.seat, alive: req.owner.alive, role: req.role, team: 'townsfolk', alignment: 'good' },
  players: players.map((p) => ({ seat: p.seat, alive: p.alive })),
  query: {} as QueryContext,
  storyteller: {} as StorytellerDecider,
  random: {
    next: () => 0.5,
    int: (a: number) => a,
    pick: <T,>(items: readonly T[]) => items[0]!,
    shuffle: <T,>(items: readonly T[]) => items,
  } satisfies RandomSource,
  choose: {} as ChooseContext,
  state: stateFor(req.owner.seat, req.role),
  night: req.night,
  learn: async () => {},
  kill: async () => ({ actuallyDied: [], preventedBy: [], chainTriggered: [] }),
  protect: async () => {},
  nightNumber: req.nightNumber,
});

for (const dayNumber of [1, 2]) {
  const state: GameState = { gameId: 'g' as GameId, players, phase: 'night', dayNumber };
  log(`\n  ── 第 ${dayNumber} 天夜晚（nightNumber=${dayNumber + 1}）──`);
  await runNight(state, { registry, buildContext });
}

log('\n  观察到的序列：');
for (const line of observed) log(`    ${line}`);
log('  ★ 插件对象始终是同一个，状态按座位分开');

// ══════════════════════════════════════════════════════════════
head('⑤ 换角色 → 换格子');
// ══════════════════════════════════════════════════════════════

const beforeCell = stateBySeatAndRole.get('1:slayer');
const afterCell = stateFor(1, 'imp');
log(`  座位1 作为 slayer 的状态：${JSON.stringify(beforeCell)}`);
log(`  座位1 作为 imp 的状态：   ${JSON.stringify(afterCell)}`);
log(`  是同一个对象吗：${beforeCell === afterCell}`);
log('  ★ 旧格子的数据还在（留给变回来或审计），新角色看不到它');

head('结束');
