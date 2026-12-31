import { taowu } from '../demons/taowu.js';
import { ojo } from '../demons/ojo.js';
import { baseSetupComposition } from '@ticktale/core';
import type {
  AttackDeclaration, CharacterPlugin, NightContext,
  PluginContext, PluginState, RoleId, SetupCandidateView,
} from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { chooseBluffs } from '../ability/bluffs.js';
import { roleChangePlayers } from '../ability/role-mutation.js';
import { characterName, defineCharacter } from '../define-character.js';
import { baojunLegacy } from '../demons/baojun-legacy.js';
import { deathRuler } from '../demons/death-ruler.js';
import { imp } from '../demons/imp.js';
import { pukka } from '../demons/pukka.js';
import { shabaloth } from '../demons/shabaloth.js';
import { po } from '../demons/po.js';
import { zombuul } from '../demons/zombuul.js';

const DEMONS: readonly CharacterPlugin[] = [imp, deathRuler, baojunLegacy, pukka, zombuul, shabaloth, po, ojo, taowu];
const DISGUISE_PROMPT = '疯子：选择他自以为是的恶魔角色';

interface LunaticRecord {
  readonly disguise: RoleId;
  readonly simulatedState?: PluginState;
  readonly nightNumber?: number;
  readonly targets?: readonly number[];
  readonly roles?: readonly RoleId[];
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
  for (const demon of ctx.demons().filter(player => (player.actualAlive ?? player.alive))) {
    if (record(ctx)?.informedDemons?.includes(demon.seat)) continue;
    await ctx.informPlayer(playerRef(demon), { type: 'lunaticChoice', player: { seat: ctx.self.seat }, targets,
      ...(current.nightNumber === ctx.clock.nightNumber && current.roles?.length ? {roles:[...current.roles]} : {}) });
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
  const disguise = record(ctx)?.disguise;
  const playerCount = roleChangePlayers(ctx).length;
  if (!disguise || disguise === 'taowu' || playerCount < 7) return;
  const base = baseSetupComposition(playerCount);
  if (!base) throw new Error('疯子：人数没有基础爪牙配比');
  // 假互认只按认知恶魔调整基础配比，避免泄露小怪宝等真实配置。
  const minionCount = base.minion + (ctx.character(disguise)?.setup?.minionDelta ?? 0);
  await ctx.action.run('recognition', async () => {
    const minions = minionCount ? await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: '疯子：选择要展示给他的假爪牙（可以选择真正的爪牙）',
      candidates: ctx.players.filter(player => player.seat !== ctx.self.seat).map(playerRef),
      count: { min: minionCount, max: minionCount },
    }) : [];
    await ctx.informPlayer(playerRef(ctx.self), {
      type: 'evilRecognition', demon: { seat: ctx.self.seat }, minions: minions.map(player => ({ seat: player.seat })),
    });
    const bluffs = await chooseBluffs(ctx, '疯子首夜');
    if (bluffs.length) await ctx.informPlayer(playerRef(ctx.self), { type: 'demonBluffs', bluffs });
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
  const roles: RoleId[] = [];
  const wrapped: NightContext = Object.assign(Object.create(simulated), {
    nightNumber: ctx.nightNumber,
    attack: { record(declaration: AttackDeclaration) {
      simulated.attack.record(declaration);
      targets.push(...declaration.targets);
      if (declaration.selectedRole) roles.push(declaration.selectedRole);
    } },
  });
  if (action) await action(wrapped);
  if (!ctx.self.alive || ctx.ability.role !== 'lunatic') return;
  await ctx.update(draft => {
    draft.state.lunatic = { ...(draft.state.lunatic as LunaticRecord), nightNumber: ctx.nightNumber, targets, roles, informedDemons: [] };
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
  team: 'outsider',
  concealedInformationSource: true, firstNightOrder: 28, order: 142,
  setup: { requirements: [{ id: 'disguise', kind: 'role', prompt: DISGUISE_PROMPT, candidates: lunaticDisguiseCandidates }] },
  hooks: {
    onDealIdentity: setup,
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
