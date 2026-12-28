import { STORYTELLER_SEAT, type GrimoireSeat, type NightContext } from '@ticktale/core';
import { adjustableInformation, impaired, informationOverride } from './ability.js';

/** The host owns this temporary display; characters only request their declared capability. */
export async function viewGrimoire(ctx: NightContext): Promise<void> {
  if (ctx.self.seat === STORYTELLER_SEAT || !ctx.ability.active) return;
  // The room supplies perception and votes, and reapplies the projection at delivery.
  const players: GrimoireSeat[] = ctx.players.map(player => ({ seat: player.seat, role: player.role,
    alignment: player.alignment, alive: player.alive, drunk: player.status.drunk, poisoned: player.status.poisoned,
    perceivedRole: null, deadVoteAvailable: true }));
  const preview = ctx.interactions.projectGrimoire({ observer: ctx.self.seat, abilityRole: ctx.ability.role, players }, 'request');
  if (!preview) return;
  const hiddenTokenSeats = preview.filter(player => player.role === null).map(player => player.seat);
  await ctx.action.run('grimoire', async () => {
    ctx.awakenSelf();
    const editable = adjustableInformation(ctx);
    const override = informationOverride(ctx);
    await ctx.storyteller.decide({ type: 'freeform', prompt: '向 ' + ctx.self.seat + ' 号展示魔典',
      ...(hiddenTokenSeats.length || override ? { reference: { hiddenTokenSeats, ...override } } : {}),
      form: { type: 'grimoire', editable, players, roles: ctx.scriptRoles.map(role => role.id), perceivedRoles: [] },
      schema: { parse: value => value },
    });
    ctx.action.resolve({ outcome: impaired(ctx) ? 'ineffective' : 'effective' });
  });
}
