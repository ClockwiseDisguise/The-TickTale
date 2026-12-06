import type { GameInformation, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, informationRef, playerRef } from '../ability/ability.js';
import { deliverExperimentalInformation } from '../ability/experimental-information.js';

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
  if (ctx.players.length - alive.length < alive.length) return;
  await ctx.action.run('information', async () => {
    const roles = new Set<string>();
    for (const player of alive) roles.add((await ctx.registration.identity(playerRef(player), 'role', 'selectedRole')).role);
    const truthful: GameInformation[] = [...roles].map(role => ({ type: 'kingRole', role }));
    const all: GameInformation[] = [...new Set([...ctx.scriptRoles.map(role => role.id), ...roles])]
      .map(role => ({ type: 'kingRole', role }));
    await deliverExperimentalInformation(ctx, { label: '国王', all, truthful, consideredSeats: alive.map(player => player.seat) });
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
