/**
 * 用仓库里【真实的】 createNightScheduler + runNight 跑一遍首夜。
 *
 * 运行：npx tsx examples/night-runtime-demo.ts
 * （core 的 import 用 .js 后缀，原生 node 跑不了，必须走 tsx/vitest）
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
const head = (t: string) => console.log(`\n${'═'.repeat(72)}\n${t}\n${'═'.repeat(72)}`);

// ── 角色插件（只写今晚用得上的部分）──────────────────────────
const plugins: CharacterPlugin[] = [
  {
    id: 'poisoner', team: 'minion', firstNightOrder: 58,
    hooks: { onFirstNight: async (ctx) => { log(`   [58] 投毒者(座位${ctx.self.seat}) 醒来`); } },
  },
  {
    id: 'washerwoman', team: 'townsfolk', firstNightOrder: 126,
    hooks: { onFirstNight: async (ctx) => { log(`  [126] 洗衣妇(座位${ctx.self.seat}) 醒来，得知「3 号或 5 号其中一位是士兵」`); } },
  },
  {
    id: 'imp', team: 'demon', firstNightOrder: 154,
    hooks: { onFirstNight: async (ctx) => { log(`  [154] 小恶魔(座位${ctx.self.seat}) 醒来，选择杀害 3 号`); } },
  },
  {
    id: 'soldier', team: 'townsfolk',
    hooks: { passive: { deathImmunity: () => true } },   // 无槽位，不进行动表
  },
];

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

// ── 8 人首夜状态 ────────────────────────────────────────────
const players: Player[] = [
  { seat: 1, role: 'washerwoman', alignment: 'good', alive: true },
  { seat: 2, role: 'fortuneteller', alignment: 'good', alive: true },  // 未注册 → 跳过
  { seat: 3, role: 'soldier', alignment: 'good', alive: true },        // 无槽位 → 跳过
  { seat: 4, role: 'imp', alignment: 'evil', alive: true },
  { seat: 5, role: 'poisoner', alignment: 'evil', alive: true },
];

const state: GameState = {
  gameId: 'g1' as GameId,
  players,
  phase: 'night',
  dayNumber: 0,          // 首夜
};

head('① 用真实 createNightScheduler 看基础行动表');

const { createNightScheduler } = await import('../packages/core/src/night/night-scheduler.js');
const registry = makeRegistry(plugins);
const probe = createNightScheduler(state, registry);

log('  每晚从【存活玩家的当前真实角色】重算基础表（首夜查 firstNightOrder）：');
for (const entry of probe.pending()) {
  log(`    order=${String(entry.order).padStart(4)}  kind=${entry.kind.padEnd(8)} role=${entry.role.padEnd(12)} owner=座位${entry.owner.seat}`);
}
log('  ↑ 座位 2（未注册）、座位 3（士兵无槽位）都没进表');
probe.close();

head('② 用真实 runNight 执行这一夜');

const requests: NightContextRequest[] = [];
const buildContext = (request: NightContextRequest): NightContext => {
  requests.push(request);
  const { owner, role, nightNumber, night } = request;
  return {
    self: { seat: owner.seat, alive: owner.alive, role, team: 'townsfolk', alignment: 'good' },
    players: state.players.map((p) => ({ seat: p.seat, alive: p.alive })),
    query: {} as QueryContext,
    storyteller: {} as StorytellerDecider,
    random: {} as RandomSource,
    choose: {} as ChooseContext,
    state: {},
    night,
    learn: async (info) => log(`          → learn(${JSON.stringify(info)})`),
    kill: async () => ({ actuallyDied: [], preventedBy: [], chainTriggered: [] }),
    protect: async () => {},
    nightNumber,
  };
};

await runNight(state, { registry, buildContext });

log('\n  执行完毕后宿主收到的上下文请求：');
for (const r of requests) {
  log(`    座位${r.owner.seat} / role=${r.role} / nightNumber=${r.nightNumber}`);
}

head('③ 对照：非首夜读 order 列，nightNumber = dayNumber + 1');

const night2: GameState = { ...state, phase: 'night', dayNumber: 1 };   // 第 1 天夜晚
const probe2 = createNightScheduler(night2, makeRegistry([
  { id: 'washerwoman', team: 'townsfolk', firstNightOrder: 126, hooks: { onFirstNight: async () => {}, onNight: async () => {} } },
  { id: 'soldier', team: 'townsfolk', order: 30, hooks: { onNight: async () => {} } },
]));
log(`  isFirstNight(${night2.phase}, ${night2.dayNumber}) = false → 查 order 列`);
for (const entry of probe2.pending()) {
  log(`    order=${entry.order}  role=${entry.role}`);
}
log('  ↑ 洗衣妇只有 firstNightOrder，没有 order → 第二夜不行动');
probe2.close();

head('结束');
