import { defineCharacter } from '../define-character.js';
import { impaired, confirmAction, playerRef } from '../ability/ability.js';
import { orderedAttacks } from '../ability/ordered-attacks.js';

export const taotie = defineCharacter('taotie', '饕餮', {
  team: 'demon', order: 190, setup: { outsiderDelta: 1 },
  hooks: {
    onNight: ctx => ctx.action.run('kill', async () => {
      const candidates = ctx.players.map(playerRef);
      const chosen = await ctx.choose.players({ candidates, count: candidates.length, minCount: 0,
        prompt: '饕餮：按攻击顺序选择任意数量的非旅行者，或一名旅行者，也可不选' });
      const targets = chosen.map(p => p.seat);
      const teams = [];
      for (const p of chosen) teams.push((await ctx.registration.identity(p, 'team', 'selectedRole')).team);
      const valid = new Set(teams).size === teams.length && (teams.length === 1 || !teams.includes('traveler'));
      ctx.attack.record({ kind: 'attack', targets });
      await confirmAction(ctx, { action: 'kill', targets, teams, valid, impaired: impaired(ctx) });
      if (!chosen.length || !valid) {
        ctx.action.resolve({ outcome: !chosen.length ? 'passed' : 'noChange' });
        return;
      }
      await orderedAttacks(ctx, chosen);
    }),
  },
});
