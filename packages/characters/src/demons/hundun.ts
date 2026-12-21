import type { PluginContext } from '@ticktale/core';
import { impaired, confirmAction, playerRef } from '../ability/ability.js';
import { adjacentTownsfolk } from '../ability/snv-conditions.js';
import { synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { defineCharacter } from '../define-character.js';

const records = (ctx: PluginContext) => ctx.state.hundun as readonly BmrMaladyRecord[] | undefined;
async function clear(ctx: PluginContext) {
  const rows = records(ctx);
  if (!rows) return;
  await ctx.update(d => {
    for (const row of rows) d.effects.end(row.effectId);
    delete d.state.hundun;
  });
}
async function refresh(ctx: PluginContext) {
  const prior = records(ctx);
  if (!prior || !ctx.ability.active) return;
  const targets = ctx.players.filter(p => p.alignment === 'good' && p.team !== 'traveler');
  await ctx.update(d => {
    for (const row of prior) if (!targets.some(p => p.seat === row.target)) d.effects.end(row.effectId);
    d.state.hundun = targets.map(p => {
      const old = prior.find(row => row.target === p.seat);
      if (old) return {...old};
      const effectId = d.effects.create({ target: p.seat, kind: 'poisoned', key: 'hundun' });
      if (impaired(ctx)) d.effects.suspend(effectId, { reason: 'source-impaired' });
      return { target: p.seat, effectId };
    });
  });
}

export const hundun = defineCharacter('hundun', '混沌', {
  team: 'demon', order: 186,
  hooks: {
    onNight: ctx => ctx.action.run('kill', async () => {
      const target = await ctx.choose.player({ prompt: '混沌：选择一名玩家，使其死亡', candidates: ctx.players.map(playerRef) });
      const adjacent = ([1, -1] as const).some(dir => adjacentTownsfolk(ctx, ctx.self.seat, dir)?.seat === target.seat);
      ctx.attack.record({ kind: 'attack', targets: [target.seat] });
      await confirmAction(ctx, { action: 'kill', targets: [target.seat], adjacent, impaired: impaired(ctx),
        ...await ctx.preview.death(target, { tags: ['demon-ability'] }) });
      if (impaired(ctx) || !ctx.ability.active) {
        ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
        return;
      }
      const result = await ctx.kill(target, { tags: ['demon-ability'] });
      const killed = result.actuallyDied.some(p => p.seat === target.seat);
      ctx.action.resolve({ outcome: killed ? 'effective' : 'noChange', targetSeat: target.seat });
      if (!killed || !adjacent || await ctx.checkWin() || !ctx.ability.active || impaired(ctx)) return;
      await ctx.update(d => { d.state.hundun = []; });
      await refresh(ctx);
    }),
    onAlignmentChanged: refresh, onRoleChanged: refresh,
    onStatusChanged: async (ctx, event) => {
      for (const row of records(ctx) ?? []) await synchronizeBmrMalady(ctx, event, row);
    },
    onDusk: clear, onAbilityLost: clear,
  },
});
