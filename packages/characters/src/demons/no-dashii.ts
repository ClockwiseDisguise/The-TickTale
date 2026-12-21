import type { PluginContext } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { adjacentTownsfolk, snvDemonKill, sourceActive } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';

const records = (ctx: PluginContext) => (ctx.state.noDashii as readonly BmrMaladyRecord[] | undefined) ?? [];
async function clear(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { for (const record of records(ctx)) draft.effects.end(record.effectId); delete draft.state.noDashii; });
}

/** 邻近按真实角色类型计算，死亡不使镇民脱离座次。 */
async function refresh(ctx: PluginContext, initial = false): Promise<void> {
  if (ctx.ability.mode === 'simulated' || !sourceActive(ctx)) return;
  const targets = [...new Set(([adjacentTownsfolk(ctx, ctx.self.seat, 1), adjacentTownsfolk(ctx, ctx.self.seat, -1)]).flatMap(player => player ? [player.seat] : []))];
  const previous = records(ctx);
  if (ctx.state.deferNeighbourPoison) return;
  const added = targets.filter(seat => !previous.some(r => r.target === seat));
  if (!initial && added.length && !impaired(ctx)
    && await ctx.interceptInfluence?.(ctx.players.filter(p => added.includes(p.seat)))) {
    await ctx.update(d => {
      for (const record of previous) if (!targets.includes(record.target)) d.effects.end(record.effectId);
      d.state.noDashii = previous.filter(record => targets.includes(record.target)).map(record => ({...record}));
      d.state.deferNeighbourPoison = true;
    });
    return;
  }
  await ctx.update(draft => {
    for (const record of previous) if (!targets.includes(record.target)) draft.effects.end(record.effectId);
    draft.state.noDashii = targets.map(target => {
      const existing = previous.find(record => record.target === target && draft.effects.get(record.effectId)?.state !== 'ended');
      if (existing) return existing;
      const effectId = draft.effects.create({ target, kind: 'poisoned', key: 'no-dashii-neighbor' });
      if (impaired(ctx)) draft.effects.suspend(effectId, { reason: 'source-impaired' });
      return { target, effectId } satisfies BmrMaladyRecord;
    });
  });
}

export const noDashii = defineCharacter('no-dashii', '诺 - 达鲺', {
  team: 'demon', order: 166,
  hooks: {
    onSetup: ctx => refresh(ctx, ctx.inPreSetup || ctx.clock.nightNumber <= 1 && !ctx.action.id),
    onRoleChanged: ctx => refresh(ctx),
    onNight: ctx => snvDemonKill(ctx, '诺 - 达鲺'),
    onDawn: async ctx => {
      if (!ctx.state.deferNeighbourPoison) return;
      await ctx.update(d => { delete d.state.deferNeighbourPoison; });
      await refresh(ctx);
    },
    onAbilityLost: async ctx => {
      await clear(ctx);
      if (ctx.state.deferNeighbourPoison) await ctx.update(d => { delete d.state.deferNeighbourPoison; });
    },
    onStatusChanged: async (ctx, event) => { for (const record of records(ctx)) await synchronizeBmrMalady(ctx, event, record); },
  },
});
