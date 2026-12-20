import type { NightContext, PlayerRef } from '@ticktale/core';
import { impaired } from './ability.js';

/** A death reaction can impair the actor or end the game before the next victim. */
export async function orderedAttacks(ctx: NightContext, targets: readonly PlayerRef[]) {
  for (const [index, target] of targets.entries()) {
    if (impaired(ctx) || !ctx.ability.active || !ctx.self.alive) {
      ctx.action.resolve({ outcome: 'ineffective', targetSeat: target.seat });
      break;
    }
    const result = await ctx.kill(target, { tags: ['demon-ability'] });
    ctx.action.resolve({ outcome: result.actuallyDied.some(p => p.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat });
    if (index + 1 < targets.length && await ctx.checkWin()) break;
  }
}
