import type { CharacterHooks, NightContext, PluginContext, RoleId, SetupCandidateView } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { marionetteHuntsmanSetup } from '../interactions/huntsman/marionette.js';
import { marionetteBalloonistSetup } from '../interactions/balloonist/marionette.js';
import { deferMarionette, deferredMarionetteIdentity, postponesMarionette } from '../interactions/marionette/deferred.js';

interface MarionetteRecord { disguise: RoleId; firstNightOrder?: number; order?: number; actsWhileDead?: boolean; }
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
async function forward(ctx: PluginContext, key: keyof CharacterHooks, event?: unknown): Promise<void> {
  const current = record(ctx); if (!current) return;
  const plugin = ctx.character(current.disguise);
  if (!ctx.self.alive && !plugin?.actsWhileDead && !['onDeath', 'onAbilityLost'].includes(key)) return;
  const hook = plugin?.hooks[key];
  if (typeof hook === 'function') await (hook as (ctx: PluginContext, event: unknown) => unknown)(ctx.simulate(current.disguise, ['marionette', 'simulatedState']), event);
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
  dayAbilities: {
    actual: (ctx, id) => { const current = record(ctx); return current ? ctx.character(current.disguise)?.dayAbilities?.actual?.(ctx.simulate(current.disguise, ['marionette', 'simulatedState']), id) : undefined; },
    nominationReference: (ctx, event) => { const current = record(ctx); return current ? ctx.character(current.disguise)?.dayAbilities?.nominationReference?.(ctx.simulate(current.disguise, ['marionette', 'simulatedState']), event) ?? {} : {}; },
    preview: ctx => { const current = record(ctx); return current ? ctx.character(current.disguise)?.dayAbilities?.preview?.(ctx.simulate(current.disguise, ['marionette', 'simulatedState'])) ?? [] : []; },
  },
  hooks: {
    onDealIdentity: setup,
    onSetup: setup,
    onFirstNight: async ctx => { if (!record(ctx)) await setup(ctx); },
    onNightSchedule: view => {
      const current = record(view); if (!current || !view.self.alive && !current.actsWhileDead) return [];
      const first = view.nightNumber === 1 || !!view.revived && current.order === undefined;
      return [{ order: (first ? current.firstNightOrder : current.order) ?? 34, ...(view.revived ? { onRevival: 'immediate' as const } : {}), action: async ctx => {
        if (!ctx.ability.active) return;
        const plugin = ctx.character(current.disguise); if (!plugin) return;
        const simulated = Object.assign(ctx.simulate(current.disguise, ['marionette', 'simulatedState']), { nightNumber: ctx.nightNumber }) as NightContext;
        const action = first ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
        const plans = plugin.hooks.onNightSchedule?.({ character: ctx.character, self: simulated.self, players: simulated.players, state: simulated.state, ability: simulated.ability, nightNumber: ctx.nightNumber, revived: view.revived });
        for (const plan of plans ?? []) if (plan.action !== action) ctx.night.insert(async () => {
          if (!ctx.ability.active || !ctx.self.alive && !plugin.actsWhileDead) return;
          await plan.action(Object.assign(ctx.simulate(current.disguise, ['marionette', 'simulatedState']), { nightNumber: ctx.nightNumber }) as NightContext);
        }, { order: plan.order });
        await action?.(simulated);
      } }];
    },
    onDeath: (ctx, event) => forward(ctx, 'onDeath', event), onOtherDeath: (ctx, event) => forward(ctx, 'onOtherDeath', event),
    onPrivateVisit: (ctx, event) => forward(ctx, 'onPrivateVisit', event), onPublicClaim: (ctx, event) => forward(ctx, 'onPublicClaim', event),
    onNomination: (ctx, event) => forward(ctx, 'onNomination', event), onExecution: (ctx, event) => forward(ctx, 'onExecution', event),
    onExecutionCommitted: (ctx, event) => forward(ctx, 'onExecutionCommitted', event), onVoteResult: (ctx, event) => forward(ctx, 'onVoteResult', event),
    onDawn: (ctx, event) => forward(ctx, 'onDawn', event), onDusk: (ctx, event) => forward(ctx, 'onDusk', event),
    onStatusChanged: (ctx, event) => forward(ctx, 'onStatusChanged', event), onRoleChanged: (ctx, event) => forward(ctx, 'onRoleChanged', event),
    onAlignmentChanged: (ctx, event) => forward(ctx, 'onAlignmentChanged', event), onChosen: (ctx, event) => forward(ctx, 'onChosen', event),
    onMadness: async (ctx, event) => { await forward(ctx, 'onMadness', event); }, onRevived: ctx => forward(ctx, 'onRevived'),
    onAbilityLost: async (ctx, event) => { await forward(ctx, 'onAbilityLost', event); if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.marionette; }); },
    passive: { expectedNightWake: ctx => { const current = record(ctx); return !!current && !!ctx.character(current.disguise)?.hooks.passive?.expectedNightWake?.(ctx.simulate(current.disguise, ['marionette', 'simulatedState'])); } },
  },
});
