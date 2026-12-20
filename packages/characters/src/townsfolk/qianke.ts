import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';

async function pair(ctx: NightContext) {
  const candidates = ctx.players.filter(p => p.alive).map(playerRef);
  if (candidates.length < 2) return;
  await ctx.action.run('pair', async () => {
    const chosen = await ctx.choose.players({ candidates, count: 2, prompt: '掮客：选择两名存活玩家，若同阵营，今晚指向其中一人的选择会转给另一人' });
    const seats = chosen.map(p => p.seat);
    const together = new Set(ctx.players.filter(p => seats.includes(p.seat)).map(p => p.alignment)).size === 1;
    await confirmAction(ctx, { action: 'pair', targets: seats, together, impaired: impaired(ctx) });
    const active = together && !impaired(ctx) && ctx.ability.active;
    await ctx.update(d => {
      if (active) d.state.pair = { night: ctx.nightNumber, seats };
      else delete d.state.pair;
    });
    ctx.action.resolve({ outcome: active ? 'effective' : impaired(ctx) ? 'ineffective' : 'noChange' });
  });
}

export const qianke = defineCharacter('qianke', '掮客', {
  team: 'townsfolk', firstNightOrder: 40, order: 40,
  hooks: {
    onFirstNight: pair, onNight: pair,
    onRedirectChoice: (ctx, {target}) => {
      const pair = ctx.state.pair as {night:number;seats:number[]} | undefined;
      if (!ctx.self.alive || !pair || pair.night !== ctx.clock.nightNumber || !pair.seats.includes(target.seat)) return;
      const partners = ctx.players.filter(p => pair.seats.includes(p.seat));
      if (partners.length === 2 && partners[0]!.alignment === partners[1]!.alignment)
        return { candidates: partners.filter(p => p.seat !== target.seat) };
    },
    onAlignmentChanged: async (ctx, event) => {
      const pair = ctx.state.pair as {night:number;seats:number[]} | undefined;
      if (!pair || pair.night !== ctx.clock.nightNumber || !pair.seats.includes(event.player.seat)) return;
      const partners = ctx.players.filter(p => pair.seats.includes(p.seat));
      if (partners[0]?.alignment !== partners[1]?.alignment)
        await ctx.update(d => { delete d.state.pair; });
    },
    onAbilityLost: async ctx => { await ctx.update(d => { delete d.state.pair; }); },
  },
});
