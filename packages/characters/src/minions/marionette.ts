import type { PluginContext, RoleId, SetupCandidateView } from '@ticktale/core';
import { perceivedRole, type PerceivedRole as MarionetteRecord } from '../ability/perceived-role.js';
import { characterName, defineCharacter } from '../define-character.js';
import { marionetteHuntsmanSetup } from '../interactions/huntsman/marionette.js';
import { marionetteBalloonistSetup } from '../interactions/balloonist/marionette.js';
import { deferMarionette, deferredMarionetteIdentity, postponesMarionette } from '../interactions/marionette/deferred.js';

const perceived = perceivedRole('marionette');
const record = (ctx: Pick<PluginContext, 'state'>) => ctx.state.marionette as MarionetteRecord | undefined;
export function marionetteDisguiseCandidates(view: SetupCandidateView): readonly RoleId[] {
  const inPlay = new Set(view.seats.map(p => p.role));
  return view.scriptRoles.filter(id => { const role = view.registry.get(id); return role && ['townsfolk', 'outsider'].includes(role.team) && !inPlay.has(id); });
}
async function setup(ctx: PluginContext) {
  const existing = record(ctx);
  if (existing) return { role: existing.disguise, alignment: 'good' as const };
  const inherited = await deferredMarionetteIdentity(ctx);
  if (inherited) {
    const plugin = ctx.character(inherited);
    if (!plugin || !['townsfolk', 'outsider'].includes(plugin.team)) throw new Error('延迟提线木偶：认知必须沿用原善良角色');
    await ctx.update(d => { d.state.marionette = { disguise: inherited, firstNightOrder: plugin.firstNightOrder, order: plugin.order, actsWhileDead: plugin.actsWhileDead } satisfies MarionetteRecord; });
    return { role: inherited, alignment: 'good' as const };
  }
  const inPlay = new Set(ctx.players.map(p => p.role));
  const roles = ctx.scriptRoles.filter(r => ['townsfolk', 'outsider'].includes(r.team) && !inPlay.has(r.id));
  let disguise = ctx.setup.choices.disguise;
  if (disguise === undefined) disguise = (await ctx.storyteller.decide({ type: 'chooseRole', prompt: '提线木偶：选择他以为自己是的不在场善良角色', candidates: roles.map(r => ({ ...r, name: characterName(r.id) ?? r.id })) })).id;
  const plugin = ctx.character(disguise);
  if (!roles.some(r => r.id === disguise) || !plugin) throw new Error('提线木偶：必须选择不在场的善良角色');
  if (postponesMarionette(ctx)) return deferMarionette(ctx, disguise);
  await ctx.update(d => { d.state.marionette = { disguise, firstNightOrder: plugin.firstNightOrder, order: plugin.order, actsWhileDead: plugin.actsWhileDead } satisfies MarionetteRecord; });
  return { role: disguise, alignment: 'good' as const };
}

export const marionette = defineCharacter('marionette', '提线木偶', { team: 'minion', firstNightOrder: 34, actsWhileDead: true,
  concealedInformationSource: true,
  informationReception: (_ctx, message) => !['teamRecognition', 'demonBluffs', 'roleInPlay', 'preacherChosen'].includes(message.type),
  recognition: { concealsTeam: true, project: (ctx, plan) => {
    if (plan.audience === 'minions') return { ...plan, minions: plan.minions.filter(seat => seat !== ctx.self.seat) };
    return plan;
  } },
  grimoire: { perception: marionetteDisguiseCandidates },
  setup: { rules: ['demon-neighbor'], requirements: [{ id: 'disguise', kind: 'role', prompt: '提线木偶认知身份', candidates: marionetteDisguiseCandidates }],
    dynamic: (view, choices) => ({ ...marionetteHuntsmanSetup(view, choices), ...marionetteBalloonistSetup(view, choices) }),
  },
  dayAbilities: perceived.dayAbilities,
  hooks: {
    ...perceived.hooks,
    onDealIdentity: setup,
    onSetup: setup,
    onFirstNight: async ctx => { if (!record(ctx)) await setup(ctx); },
  },
});
