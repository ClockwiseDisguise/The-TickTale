import type { GrimoireSeat, NightContext } from '@ticktale/core';
import { impaired } from './ability.js';

/** The host owns this temporary display; characters only request their declared capability. */
export async function viewGrimoire(ctx: NightContext): Promise<void> {
  if (!ctx.ability.active) return;
  await ctx.action.run('grimoire', async () => {
    const editable = impaired(ctx);
    // The room replaces seed rows with its authoritative projection, including perception and votes.
    const players: GrimoireSeat[] = ctx.players.map(player => ({ seat: player.seat, role: player.role,
      alignment: player.alignment, alive: player.alive, drunk: player.status.drunk, poisoned: player.status.poisoned,
      perceivedRole: null, deadVoteAvailable: true }));
    await ctx.storyteller.decide({ type: 'freeform', prompt: '向 ' + ctx.self.seat + ' 号展示魔典',
      form: { type: 'grimoire', editable, players, roles: ctx.scriptRoles.map(role => role.id), perceivedRoles: [] },
      schema: { parse: value => value },
    });
    ctx.action.resolve({ outcome: editable ? 'ineffective' : 'effective' });
  });
}
