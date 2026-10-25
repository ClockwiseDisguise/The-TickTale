/**
 * perception 目录是干什么的 —— 用真实的 status resolver 演示。
 *
 * 运行：npx tsx examples/perception-demo.ts
 */
import type { Player } from '../packages/core/src/domain/player.js';
import type { PlayerStatus } from '../packages/core/src/domain/status.js';
import type { GameId } from '../packages/core/src/domain/ids.js';
import type { GameState } from '../packages/core/src/domain/game-state.js';
import type { PlayerRef } from '../packages/core/src/perception/player-ref.js';
import type { CharacterPlugin } from '../packages/core/src/plugin/character-plugin.js';
import type { CharacterRegistry } from '../packages/core/src/plugin/plugin-registry.js';
import type { PluginContext } from '../packages/core/src/plugin/plugin-context.js';
import { createStatusResolver } from '../packages/core/src/status/status-resolver.js';

const log = (m: string) => console.log(m);
const head = (t: string) => console.log(`\n${'═'.repeat(74)}\n${t}\n${'═'.repeat(74)}`);

// ══════════════════════════════════════════════════════════════
head('① 插件手里只有 PlayerRef —— 类型上就没有角色字段');
// ══════════════════════════════════════════════════════════════

const ref: PlayerRef = { seat: 3, alive: true };
log(`  PlayerRef = ${JSON.stringify(ref)}`);
log('  ↑ 想知道 3 号是谁？读不出来。必须问。');

// ══════════════════════════════════════════════════════════════
head('② 三种"玩家"形状：能看到多少，一字不差地写在类型里');
// ══════════════════════════════════════════════════════════════

const shapes = [
  ['PlayerRef', '{ seat, alive }', '插件默认拿到的；生死而已'],
  ['PerceivedPlayer', '{ seat, role, team, alignment }', '问 perceive() 得到的，可能是假的'],
  ['TruePlayer', '{ seat, role, team, alignment }', '问 truePerceive() 得到的，是真的'],
];
for (const [name, fields, note] of shapes) {
  log(`  ${name.padEnd(16)} ${fields.padEnd(38)} ${note}`);
}
log('  ★ 后两个字段一样，区别只在"是谁在回答"');

// ══════════════════════════════════════════════════════════════
head('③ 五个查询方法，成对出现');
// ══════════════════════════════════════════════════════════════

const methods = [
  ['perceive(p)', '登记后的角色/阵营', '会撒谎'],
  ['truePerceive(p)', '真实角色/阵营', '真相'],
  ['status(p)', '登记后的生死/醉/毒', '会撒谎'],
  ['trueStatus(p)', '真实的生死/醉/毒', '真相'],
  ['candidates(filter)', '按登记结果筛座位', '会撒谎'],
];
for (const [sig, ret, honesty] of methods) {
  log(`  ${sig.padEnd(20)} → ${ret.padEnd(26)} ${honesty}`);
}

// ══════════════════════════════════════════════════════════════
head('④ 真实演示：同一个玩家，两人来问，答案不同');
// ══════════════════════════════════════════════════════════════

// 3 号是僵尸（Zombuul）：规则里"你死了但会登记成活着"。
const zombuul: CharacterPlugin = {
  id: 'zombuul',
  team: 'demon',
  hooks: {
    onStatusQuery: (_ctx, event) => {
      // 死人也回答"我还活着" —— 这就是登记层在状态上的说谎
      const answer: PlayerStatus = { ...event.truth, alive: true };
      return answer;
    },
  },
};

const zombie: Player = { seat: 3, role: 'zombuul', alignment: 'evil', alive: false, status: { layers: [] } };
const state: GameState = {
  gameId: 'g1' as GameId,
  players: [zombie],
  phase: 'night',
  dayNumber: 1,
};

const register = new Map<string, CharacterPlugin>([['zombuul', zombuul]]);
const registry: CharacterRegistry = {
  register: (p) => void register.set(p.id, p),
  get: (id) => register.get(id),
  has: (id) => register.has(id),
  all: () => [...register.values()],
  byTeam: (team) => [...register.values()].filter((p) => p.team === team),
  byActionValue: () => [...register.values()],
};

const buildContext = (player: Player): PluginContext =>
  ({ self: { seat: player.seat, alive: player.alive, role: player.role, team: 'demon', alignment: player.alignment } } as PluginContext);

const respond = createStatusResolver(state, { registry, buildContext });

log('  记录里存的真相：');
log(`    alive = ${zombie.alive}   （已经死了）`);
log('');
const asSeenByAbility = await respond({ seat: 3, alive: false });
log(`  某个能力问 status(3 号)      → alive = ${asSeenByAbility.alive}   ← 僵尸插件的回答`);
log(`  说书人视图问 trueStatus(3 号) → alive = ${zombie.alive}   ← 直接读记录`);

// ══════════════════════════════════════════════════════════════
head('⑤ 没有应答者时，真相直通');
// ══════════════════════════════════════════════════════════════

const plain: Player = { seat: 5, role: 'soldier', alignment: 'good', alive: true, status: { layers: [] } };
const state2: GameState = { ...state, players: [plain] };
const register2 = new Map<string, CharacterPlugin>([
  ['soldier', { id: 'soldier', team: 'townsfolk', hooks: {} }],
]);
const registry2: CharacterRegistry = {
  ...registry,
  get: (id) => register2.get(id),
  has: (id) => register2.has(id),
};
const respond2 = createStatusResolver(state2, { registry: registry2, buildContext });
const seen = await respond2({ seat: 5, alive: true });
log(`  soldier 没写 onStatusQuery → status(5 号) = ${JSON.stringify(seen)}`);
log('  ★ 没写钩子 = 原样返回真相');

head('结束');
