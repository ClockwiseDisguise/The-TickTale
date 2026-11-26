import type {
  CharacterPlugin, ChoosePlayerOptions, ChoosePlayersOptions, NightContext, PlayerRef,
  PluginContext, PluginState, RoleId, SetupCandidateView,
} from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { characterName, defineCharacter } from '../define-character.js';
import { imp } from '../demons/imp.js';
import { pukka } from '../demons/pukka.js';
import { shabaloth } from '../demons/shabaloth.js';
import { po } from '../demons/po.js';
import { zombuul } from '../demons/zombuul.js';

const DEMONS: readonly CharacterPlugin[] = [imp, pukka, zombuul, shabaloth, po];
const DISGUISE_PROMPT = '疯子：选择他自以为是的恶魔角色';

interface LunaticRecord {
  readonly disguise: RoleId;
  readonly simulatedState?: PluginState;
  readonly nightNumber?: number;
  readonly targets?: readonly number[];
  readonly informedDemons?: readonly number[];
}
const record = (ctx: PluginContext) => ctx.state.lunatic as LunaticRecord | undefined;

export function lunaticDisguiseCandidates(view: Pick<SetupCandidateView, 'scriptRoles'>): readonly RoleId[] {
  return DEMONS.filter(plugin => view.scriptRoles.includes(plugin.id)).map(plugin => plugin.id);
}

async function setup(ctx: PluginContext) {
  const existing = record(ctx);
  if (existing) return { role: existing.disguise, alignment: 'evil' as const };
  return ctx.action.run('setup', async () => {
    const candidates = lunaticDisguiseCandidates({ scriptRoles: ctx.scriptRoles.map(role => role.id) });
    let disguise = ctx.setup.choices.disguise;
    if (disguise !== undefined && !candidates.includes(disguise)) throw new Error(`疯子的预选认知 ${disguise} 不是本剧本已实现的恶魔`);
    if (disguise === undefined) {
      const chosen = await ctx.storyteller.decide({
        type: 'chooseRole', prompt: DISGUISE_PROMPT,
        candidates: candidates.map(id => ({ id, name: characterName(id) ?? id, team: 'demon' as const })),
      });
      disguise = chosen.id;
    }
    if (!candidates.includes(disguise)) throw new Error('疯子必须选定本剧本已实现的恶魔认知');
    await ctx.update(draft => { draft.state.lunatic = { disguise } satisfies LunaticRecord; });
    ctx.action.rule({ type: 'setup.applied', rule: 'disguise', selectedRole: disguise });
    ctx.action.resolve({ outcome: 'effective' });
    return { role: disguise, alignment: 'evil' as const };
  });
}

async function informDemons(ctx: PluginContext): Promise<void> {
  if (impaired(ctx) || !ctx.self.alive || ctx.ability.role !== 'lunatic') return;
  const current = record(ctx);
  if (!current) return;
  const targets = current?.nightNumber === ctx.clock.nightNumber && ctx.clock.phase === 'night'
    ? (current.targets ?? []).map(seat => ({ seat })) : [];
  for (const demon of ctx.players.filter(player => player.team === 'demon' && (player.actualAlive ?? player.alive))) {
    if (record(ctx)?.informedDemons?.includes(demon.seat)) continue;
    await ctx.informPlayer(playerRef(demon), { type: 'lunaticChoice', player: { seat: ctx.self.seat }, targets });
    await ctx.update(draft => {
      const previous = draft.state.lunatic as LunaticRecord;
      draft.state.lunatic = { ...previous, informedDemons: [...(previous.informedDemons ?? []), demon.seat] };
    });
  }
}

/** 局中新获疯子尚未经过发牌，只初始化认知一次，不重放全局设置。 */
async function ensureDisguise(ctx: PluginContext): Promise<void> {
  if (record(ctx)) return;
  const known = await setup(ctx);
  await ctx.informPlayer(playerRef(ctx.self), { type: 'identity', ...known });
}

/** 假互认只发给疯子；绝不能把假的爪牙关系发给被指向的其他玩家。 */
async function learnFalseSetup(ctx: NightContext): Promise<void> {
  await ctx.action.run('recognition', async () => {
    const minionCount = ctx.players.filter(player => player.team === 'minion').length;
    const minions = minionCount ? await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: '疯子：选择要展示给他的假爪牙（可以选择真正的爪牙）',
      candidates: ctx.players.filter(player => player.seat !== ctx.self.seat).map(playerRef),
      count: { min: minionCount, max: minionCount },
    }) : [];
    await ctx.informPlayer(playerRef(ctx.self), {
      type: 'evilRecognition', demon: { seat: ctx.self.seat }, minions: minions.map(player => ({ seat: player.seat })),
    });
    const roles = ctx.scriptRoles.filter(role => role.team === 'townsfolk' || role.team === 'outsider')
      .map(role => ({ id: role.id, name: characterName(role.id) ?? role.id, team: role.team }));
    const bluffs = await ctx.storyteller.decide({
      type: 'freeform', prompt: '疯子首夜：选择三个善良角色作为假伪装，允许在场角色',
      form: { type: 'bluffs', roles, count: 3 },
      schema: { parse(value: unknown): string[] {
        if (!Array.isArray(value) || value.length !== 3 || new Set(value).size !== 3
          || !value.every(id => typeof id === 'string' && roles.some(role => role.id === id))) {
          throw new Error('疯子的假伪装必须是三个不同的本剧本善良角色');
        }
        return [...value];
      } },
    });
    await ctx.informPlayer(playerRef(ctx.self), { type: 'demonBluffs', bluffs });
    ctx.action.resolve({ outcome: 'effective' });
  });
}

/** 选择仍经过真实choose端口，能力与私密记忆则显式绑定为simulated。 */
async function simulateChoice(ctx: NightContext, firstNight: boolean): Promise<void> {
  if (!ctx.self.alive || ctx.ability.role !== 'lunatic') return;
  await ensureDisguise(ctx);
  const current = record(ctx);
  if (!current) return;
  const disguise = DEMONS.find(plugin => plugin.id === current.disguise);
  if (!disguise) throw new Error('疯子的恶魔认知没有已实现的角色插件');
  const action = firstNight ? (disguise.id === 'pukka' ? disguise.hooks.onFirstNight : undefined) : disguise.hooks.onNight;
  const simulated = ctx.simulate(disguise.id, ['lunatic', 'simulatedState']);
  const targets: number[] = [];
  async function choosePlayer(options: ChoosePlayerOptions & { optional: true }): Promise<PlayerRef | undefined>;
  async function choosePlayer(options: ChoosePlayerOptions): Promise<PlayerRef>;
  async function choosePlayer(options: ChoosePlayerOptions & { optional?: true }): Promise<PlayerRef | undefined> {
    const selected = options.optional ? await simulated.choose.player({ ...options, optional: true }) : await simulated.choose.player(options);
    if (selected) targets.push(selected.seat);
    return selected;
  }
  async function choosePlayers(options: ChoosePlayersOptions & { optional: true }): Promise<readonly PlayerRef[] | undefined>;
  async function choosePlayers(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
  async function choosePlayers(options: ChoosePlayersOptions & { optional?: true }): Promise<readonly PlayerRef[] | undefined> {
    const selected = options.optional ? await simulated.choose.players({ ...options, optional: true }) : await simulated.choose.players(options);
    if (selected) targets.push(...selected.map(player => player.seat));
    return selected;
  }
  const wrapped: NightContext = Object.assign(Object.create(simulated), {
    nightNumber: ctx.nightNumber, choose: { player: choosePlayer, players: choosePlayers, role: simulated.choose.role },
  });
  if (action) await action(wrapped);
  if (!ctx.self.alive || ctx.ability.role !== 'lunatic') return;
  await ctx.update(draft => {
    draft.state.lunatic = { ...(draft.state.lunatic as LunaticRecord), nightNumber: ctx.nightNumber, targets, informedDemons: [] };
  });
  await informDemons(ctx);
}

async function clear(ctx: PluginContext): Promise<void> {
  if (!record(ctx)) return;
  await ctx.update(draft => {
    const current = draft.state.lunatic as LunaticRecord;
    draft.state.lunatic = { disguise: current.disguise } satisfies LunaticRecord;
  });
}

/** 疯子：模拟恶魔认知与行动，仅真恶魔私密获知其身份和夜间选择。 */
export const lunatic = defineCharacter('lunatic', '疯子', {
  team: 'outsider', firstNightOrder: 28, order: 142,
  setup: { requirements: [{ id: 'disguise', kind: 'role', prompt: DISGUISE_PROMPT, candidates: lunaticDisguiseCandidates }] },
  hooks: {
    onSetup: setup,
    onFirstNight: async ctx => {
      if (!ctx.self.alive || ctx.ability.role !== 'lunatic') return;
      await ensureDisguise(ctx);
      await learnFalseSetup(ctx);
      await simulateChoice(ctx, true);
    },
    onNight: ctx => simulateChoice(ctx, false),
    onOtherDeath: informDemons,
    onStatusChanged: async (ctx, event) => {
      if (event.player.seat === ctx.self.seat && (event.before.drunk || event.before.poisoned) && !impaired(ctx)) await informDemons(ctx);
    },
    onAbilityLost: clear,
    onDawn: async ctx => {
      if (!record(ctx)) return;
      await ctx.update(draft => {
        const current = draft.state.lunatic as LunaticRecord;
        draft.state.lunatic = { disguise: current.disguise,
          ...(current.simulatedState ? { simulatedState: current.simulatedState } : {}),
          ...(current.informedDemons ? { informedDemons: current.informedDemons } : {}) };
      });
    },
  },
});
