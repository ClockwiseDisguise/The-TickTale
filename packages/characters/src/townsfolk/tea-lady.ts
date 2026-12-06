import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { livingNeighbors } from './empath.js';

/** 茶艺师：两名存活邻座均被登记为善良时，保护他们免于死亡。 */
export const teaLady = defineCharacter('tealady', '茶艺师', {
  team: 'townsfolk',
  hooks: {
    passive: {
      deathPreview: (ctx, intent) => {
        if (!ctx.self.alive || impaired(ctx)) return false;
        const neighbors = livingNeighbors(ctx.players, ctx.self.seat);
        if (neighbors.length !== 2 || !neighbors.some(player => player.seat === intent.target.seat)) return false;
        if (neighbors.some(neighbor => ctx.preview.identityMayRegister(neighbor))) return 'needsRuling';
        return neighbors.every(neighbor => ctx.players.find(player => player.seat === neighbor.seat)?.alignment === 'good');
      },
      deathImmunity: async (ctx, intent) => {
        if (!ctx.self.alive || impaired(ctx)) return false;
        const neighbors = livingNeighbors(ctx.players, ctx.self.seat);
        if (neighbors.length !== 2 || !neighbors.some(player => player.seat === intent.target.seat)) return false;
        for (const neighbor of neighbors) {
          const registered = await ctx.registration.identity(neighbor, 'alignment');
          if (registered.alignment !== 'good') return false;
        }
        return true;
      },
    },
  },
});
