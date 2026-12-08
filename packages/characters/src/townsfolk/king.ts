import type { GameInformation, NightContext, PluginContext, RegistrationPlanChoice } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { forcedFalseInformation, impaired, informationRef, playerRef } from '../ability/ability.js';
import { deliverInformationPlan, type InformationOutcome } from '../ability/information-plan.js';

/** The penalty is real third-party information, never a simulated King's output. */
async function notifyDemons(ctx: PluginContext): Promise<void> {
  if (ctx.clock.phase !== 'night' || !ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
  for (const demon of ctx.players.filter(player => (player.actualAlive ?? player.alive) && player.team === 'demon')) {
    const key = `${demon.seat}:${ctx.abilityInstanceIdFor(demon)}`;
    const known = (ctx.state.kingKnownDemons as readonly string[] | undefined) ?? [];
    if (known.includes(key)) continue;
    await ctx.action.run('revealKing', async () => {
      await ctx.informAbilityPlayer(playerRef(demon), { type: 'kingKnown', player: informationRef(ctx.self) });
      await ctx.update(draft => { draft.state.kingKnownDemons = [...known, key]; });
      ctx.action.resolve({ outcome: 'effective', targetSeat: demon.seat });
    });
  }
}

async function learnAliveRole(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  const alive = ctx.players.filter(player => player.alive);
  if (ctx.players.length - alive.length < alive.length && ctx.interactions.informationPrerequisite('aliveCharacter') !== true) return;
  await ctx.action.run('information', async () => {
    const all: GameInformation[] = [...new Set([...ctx.scriptRoles.map(role => role.id), ...alive.map(player => player.role)])]
      .map(role => ({ type: 'kingRole', role }));
    const registration = await ctx.registration.prepare(alive.map(player => ({ player, reading: 'role', purpose: 'selectedRole' })));
    const baseline = registration.queries.map(query => ({ queryId: query.id, identity: query.actual }));
    const truthful = (choices: readonly RegistrationPlanChoice[]): GameInformation[] => [...new Set(choices.map(choice => choice.identity.role))].map(role => ({ type: 'kingRole', role }));
    const outcomes: InformationOutcome[] = [];
    const add = (choices: readonly RegistrationPlanChoice[], message?: GameInformation) => {
      const truth = truthful(choices);
      outcomes.push({ choices, truthful: truth, reference: truth[0]!, ...(message ? { messages: [message] } : {}) });
    };
    if (impaired(ctx) && !forcedFalseInformation(ctx)) add(baseline);
    else for (const message of all) {
      if (message.type !== 'kingRole') continue;
      if (forcedFalseInformation(ctx)) {
        // Absence requires every living player to register as another character.
        const identities = registration.queries.map(query => query.candidates.find(identity => identity.role !== message.role));
        if (identities.every(identity => !!identity)) add(baseline.map((choice, index) => ({ ...choice, identity: identities[index]! })), message);
      } else {
        // Presence needs one witness; unrelated living players keep their identities.
        for (const query of registration.queries) {
          const identity = query.candidates.find(identity => identity.role === message.role);
          if (identity) add(baseline.map(choice => choice.queryId === query.id ? { ...choice, identity } : choice), message);
        }
      }
    }
    await deliverInformationPlan(ctx, registration, { prompt: '国王：选择一名存活玩家的角色', messages: all, outcomes,
      actual: truthful(baseline)[0]!, consideredSeats: alive.map(player => player.seat) });
  });
}

async function act(ctx: NightContext): Promise<void> {
  await notifyDemons(ctx);
  await learnAliveRole(ctx);
}

async function clear(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { delete draft.state.kingKnownDemons; });
}

export const king = defineCharacter('king', '国王', {
  team: 'townsfolk', firstNightOrder: 32, order: 286,
  hooks: {
    onFirstNight: notifyDemons,
    onNight: act,
    // The first-night slot only reveals the King to the Demon. Learning still happens late.
    onNightSchedule: view => view.nightNumber === 1 ? [{ order: 286, action: learnAliveRole }]
      : [{order:32,action:notifyDemons}],
    onRoleChanged: notifyDemons,
    onStatusChanged: notifyDemons,
    onAbilityLost: clear,
    onRevived: async ctx => { await clear(ctx); await notifyDemons(ctx); },
  },
});
