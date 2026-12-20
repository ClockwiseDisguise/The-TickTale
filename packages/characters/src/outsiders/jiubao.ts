import type { PluginContext } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { chooseBmrDrunk, clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { defineCharacter } from '../define-character.js';

const record = (ctx: PluginContext) => ctx.state.jiubao as BmrMaladyRecord | undefined;
async function refresh(ctx: PluginContext) {
  if (ctx.ability.mode !== 'actual' || !ctx.ability.active || (!ctx.self.alive && !ctx.state.jiubaoExecuted)) return;
  const circle = [...ctx.players].sort((a,b) => a.seat - b.seat);
  const i = circle.findIndex(p => p.seat === ctx.self.seat);
  const good = [...circle.slice(i+1), ...circle.slice(0,i)]
    .filter(p => p.alignment === 'good' && p.team !== 'traveler' && p.team !== 'fabled');
  const candidates = good.length < 2 ? good : [good[0]!, good.at(-1)!];
  const previous = record(ctx);
  if (previous && candidates.some(p => p.seat === previous.target)) return;
  if (!candidates.length) return clearBmrMalady(ctx,'jiubao');
  const target = candidates.length === 1 ? candidates[0]! : await chooseBmrDrunk(ctx, candidates, '酒保：两侧最近的善良玩家中，谁醉酒？');
  await ctx.update(d => {
    if (previous) d.effects.end(previous.effectId);
    const effectId = d.effects.create({ target, kind: 'drunk', key: 'jiubao-neighbor' });
    if (impaired(ctx)) d.effects.suspend(effectId, { reason: 'source-impaired' });
    d.state.jiubao = { target: target.seat, effectId };
  });
}

export const jiubao = defineCharacter('jiubao', '酒保', {
  team: 'outsider', actsWhileDead: true,
  hooks: {
    onSetup: refresh, onRoleChanged: refresh, onAlignmentChanged: refresh,
    onStatusChanged: (ctx, e) => synchronizeBmrMalady(ctx, e, record(ctx)),
    onDeath: async (ctx, e) => { await ctx.update(d => { d.state.jiubaoExecuted = e.tags.includes('execution'); }); },
    onRevived: async ctx => {
      await ctx.update(d => { delete d.state.jiubaoExecuted; });
      await refresh(ctx);
    },
    onAbilityLost: async (ctx, e) => {
      if (e.reason === 'death' && ctx.state.jiubaoExecuted) return;
      await clearBmrMalady(ctx, 'jiubao');
      await ctx.update(d => { delete d.state.jiubaoExecuted; });
    },
  },
});
