/**
 * plugin 到底在干什么 —— 用真实 scheduler + pipeline + 契约校验跑一遍。
 *
 * 运行：npx tsx examples/plugin-demo.ts
 */
import type { GameState } from '../packages/core/src/domain/game-state.js';
import type { GameId } from '../packages/core/src/domain/ids.js';
import type { Player } from '../packages/core/src/domain/player.js';
import type { RoleId } from '../packages/core/src/domain/role.js';
import type { NightContext } from '../packages/core/src/night/night-context.js';
import type { NightContextRequest } from '../packages/core/src/night/night-pipeline.js';
import { runNight } from '../packages/core/src/night/night-pipeline.js';
import type { CharacterPlugin } from '../packages/core/src/plugin/character-plugin.js';
import type { CharacterRegistry } from '../packages/core/src/plugin/plugin-registry.js';
import type { ChooseContext, PluginContext } from '../packages/core/src/plugin/plugin-context.js';
import type { PerceivedPlayer, PlayerRef } from '../packages/core/src/perception/player-ref.js';
import type { QueryContext } from '../packages/core/src/perception/query-context.js';
import type { RandomSource } from '../packages/core/src/ports/random-source.js';
import type { StorytellerDecider } from '../packages/core/src/storyteller/decision-point.js';
import { validateCharacterContract } from '../packages/core/src/plugin/contract.js';

const log = (m: string) => console.log(m);
const head = (t: string) => console.log(`\n${'═'.repeat(74)}\n${t}\n${'═'.repeat(74)}`);

// ══════════════════════════════════════════════════════════════
head('① 插件是什么：一个纯数据对象（没有 class、没有 state 字段）');
// ══════════════════════════════════════════════════════════════

/**
 * 洗衣妇 —— 首夜醒来，得知两名玩家 + 一个镇民角色，其中一人是那个角色。
 * 全部逻辑都写在这一个对象字面量里。
 */
const washerwoman: CharacterPlugin = {
  id: 'washerwoman',
  team: 'townsfolk',
  firstNightOrder: 126,
  hooks: {
    onFirstNight: async (ctx: NightContext) => {
      log('   ┌─ 洗衣妇醒了，开始干活');
      log(`   │ ctx.self = { seat: ${ctx.self.seat}, role: '${ctx.self.role}' }  ← 只有我知道自己是谁`);
      log(`   │ ctx.players.length = ${ctx.players.length}  ← 只知道座位和生死`);
      log(`   │ ctx.nightNumber = ${ctx.nightNumber}`);
      log('   │');

      // ① 通过 query 问"谁在我眼里算镇民"（不能直接读真相）
      const townsfolk = await ctx.query.candidates({ team: 'townsfolk', exclude: [ctx.self.seat] });
      log(`   │ query.candidates(team:'townsfolk') → [${townsfolk.map((p) => p.seat).join(', ')}]`);

      if (townsfolk.length === 0) {
        await ctx.learn({ type: 'noTownsfolk' });
        log('   └─ 没有镇民，告知玩家"无"');
        return;
      }

      // ② 随机挑真货 + 陪衬
      const target = ctx.random.pick(townsfolk);
      const others = await ctx.query.candidates({ exclude: [ctx.self.seat, target.seat] });
      const decoy = ctx.random.pick(others);
      log(`   │ 挑中真货 = 座位${target.seat}，陪衬 = 座位${decoy.seat}`);

      // ③ 问"这个人在我眼里算谁"
      const registered = await ctx.query.perceive(target);
      log(`   │ query.perceive(座位${target.seat}) → { role: '${registered.role}', team: '${registered.team}' }`);

      // ④ 告诉玩家
      await ctx.learn({
        type: 'twoPlayersOneRole',
        players: [target, decoy],
        role: registered.role,
      });
      log('   └─ 干活结束，ctx 被丢弃');
    },
  },
};

log(`  typeof 插件 = ${typeof washerwoman}`);
log(`  Object.keys = [${Object.keys(washerwoman).join(', ')}]`);
log(`  hooks 里有几个钩子 = ${Object.keys(washerwoman.hooks).length}`);

// ══════════════════════════════════════════════════════════════
head('② 契约校验：声明写错了，加载时就炸（不用等到跑游戏）');
// ══════════════════════════════════════════════════════════════

const broken = [
  { label: '忘了 firstNightOrder', value: { id: 'x', team: 'townsfolk', hooks: { onFirstNight: async () => {} } } },
  { label: '钩子拼错', value: { id: 'x', team: 'townsfolk', firstNightOrder: 1, hooks: { onNihgt: async () => {} } } },
  { label: '阵营非法', value: { id: 'x', team: 'villager', hooks: {} } },
  { label: '多写一个字段', value: { id: 'x', team: 'townsfolk', hooks: {}, name: '洗衣妇' } },
];

for (const { label, value } of broken) {
  const r = validateCharacterContract(value);
  log(`  ✗ ${label.padEnd(20)} → ${r.issues.map((i) => i.code).join(', ')}`);
}
log('  ★ 校验器是插件层的"编译期之外的保险"：JS 写法、JSON 驱动、第三方扩展都会走它');

// ══════════════════════════════════════════════════════════════
head('③ 九种钩子：插件能"订阅"的时机');
// ══════════════════════════════════════════════════════════════

const hookTable = [
  ['onFirstNight', '仅首夜，按 firstNightOrder', '洗衣妇'],
  ['onNight', '除首夜的每夜，按 order', '小恶魔 / 僧侣'],
  ['onDeath', '自己死时', '守鸦人 / 贤者 / 月之子'],
  ['onOtherDeath', '别人死时', '祖母 / 送葬者'],
  ['onNomination', '白天有人被提名', '贞洁者 / 恐惧之灵'],
  ['onExecution', '白天有人被处决', '和平主义者 / 魔鬼代言人'],
  ['onPublicClaim', '有人公开声明', '猎手 / 灵言师 / 哥布林'],
  ['onStatusQuery', '别人查我的状态', '僵王'],
  ['passive.deathImmunity', '死亡管道每次都问', '士兵 / 弄臣'],
];
for (const [hook, when, example] of hookTable) {
  log(`  ${hook.padEnd(24)} ${when.padEnd(28)} 例如 ${example}`);
}
log('\n  ★ 插件不自带事件循环 —— 它只声明"我在什么时候被叫"，宿主负责叫');

// ══════════════════════════════════════════════════════════════
head('④ 把洗衣妇交给真实 runNight 跑一遍');
// ══════════════════════════════════════════════════════════════

const players: Player[] = [
  { seat: 1, role: 'washerwoman', alignment: 'good', alive: true },
  { seat: 3, role: 'soldier', alignment: 'good', alive: true },
  { seat: 4, role: 'imp', alignment: 'evil', alive: true },
];
const state: GameState = { gameId: 'g1' as GameId, players, phase: 'night', dayNumber: 0 };

const imp: CharacterPlugin = {
  id: 'imp',
  team: 'demon',
  firstNightOrder: 154,
  hooks: { onFirstNight: async (ctx) => log(`  [154] 小恶魔（座位${ctx.self.seat}）` ) },
};
const soldier: CharacterPlugin = {
  id: 'soldier',
  team: 'townsfolk',
  hooks: { passive: { deathImmunity: () => true } },   // 无槽位
};

function makeRegistry(list: readonly CharacterPlugin[]): CharacterRegistry {
  const byId = new Map(list.map((p) => [p.id, p]));
  return {
    register: (p) => void byId.set(p.id, p),
    get: (id) => byId.get(id) as CharacterPlugin | undefined,
    has: (id) => byId.has(id),
    all: () => [...byId.values()],
    byTeam: (team) => [...byId.values()].filter((p) => p.team === team),
    byActionValue: () => [...byId.values()],
  };
}

// —— 一个"够用"的 ctx（真实引擎会造得更完整）——
const teamOf = (role: RoleId): string => (role === 'imp' ? 'demon' : 'townsfolk');

const learnCalls: unknown[] = [];
const buildContext = (req: NightContextRequest): NightContext => {
  const query: QueryContext = {
    async perceive(p: PlayerRef): Promise<PerceivedPlayer> {
      const truth = players.find((x) => x.seat === p.seat)!;
      return { seat: p.seat, role: truth.role, team: teamOf(truth.role) as never, alignment: truth.alignment };
    },
    async truePerceive(p: PlayerRef) {
      const t = players.find((x) => x.seat === p.seat)!;
      return { seat: p.seat, role: t.role, team: teamOf(t.role) as never, alignment: t.alignment };
    },
    async status(p: PlayerRef) { return { alive: p.alive, drunk: false, poisoned: false }; },
    async trueStatus(p: PlayerRef) { return { alive: p.alive, drunk: false, poisoned: false }; },
    async candidates(filter) {
      return players
        .filter((x) => !filter?.exclude?.includes(x.seat))
        .filter((x) => (filter?.includeDead ? true : x.alive))
        .filter((x) => (filter?.team ? teamOf(x.role) === filter.team : true))
        .map((x) => ({ seat: x.seat, alive: x.alive }));
    },
  };

  const ctx: NightContext = {
    self: { seat: req.owner.seat, alive: req.owner.alive, role: req.role, team: 'townsfolk', alignment: 'good' },
    players: players.map((p) => ({ seat: p.seat, alive: p.alive })),
    query,
    storyteller: {} as StorytellerDecider,
    random: {
      next: () => 0.5,
      int: (a: number) => a,
      pick: <T,>(items: readonly T[]): T => items[0]!,
      shuffle: <T,>(items: readonly T[]): readonly T[] => items,
    } satisfies RandomSource,
    choose: {} as ChooseContext,
    state: {},
    night: req.night,
    learn: async (info) => { learnCalls.push(info); },
    kill: async () => ({ actuallyDied: [], preventedBy: [], chainTriggered: [] }),
    protect: async () => {},
    nightNumber: req.nightNumber,
  };
  return ctx satisfies PluginContext;
};

await runNight(state, { registry: makeRegistry([washerwoman, imp, soldier]), buildContext });

log('\n  宿主收到的 learn 调用：');
for (const call of learnCalls) log(`    ${JSON.stringify(call)}`);
log('  ★ 插件只负责"产出这条信息"，投递到屏幕是宿主的活');

// ══════════════════════════════════════════════════════════════
head('⑤ 注册表：宿主的"角色查找表"');
// ══════════════════════════════════════════════════════════════

const reg = makeRegistry([washerwoman, imp, soldier]);
log(`  reg.get('washerwoman')?.firstNightOrder = ${reg.get('washerwoman')?.firstNightOrder}`);
log(`  reg.has('poisoner') = ${reg.has('poisoner')}   ← 没注册，调度器会跳过该座位`);
log(`  reg.byTeam('demon').map(id) = [${reg.byTeam('demon').map((p) => p.id).join(', ')}]`);
log('');
log('  调度器只用了 get()：');
log("    const plugin = registry.get(player.role)");
log("    if (!plugin) continue;          ← 未注册就跳过");
log('  byTeam / byActionValue / all 是给开局配置、说书人视图、测试用的');

head('结束');
