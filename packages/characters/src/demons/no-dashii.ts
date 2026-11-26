import type { PluginContext } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { adjacentTownsfolk, snvDemonKill, sourceActive } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';
import { learnDemonSetup } from './first-night.js';

const records = (ctx: PluginContext) => (ctx.state.noDashii as readonly BmrMaladyRecord[] | undefined) ?? [];
async function clear(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { for (const record of records(ctx)) draft.effects.end(record.effectId); delete draft.state.noDashii; });
}

/** 邻近按真实角色类型计算，死亡不使镇民脱离座次。 */
async function refresh(ctx: PluginContext): Promise<void> {
  if (ctx.ability.mode === 'simulated' || !sourceActive(ctx)) return;
  const targets = [...new Set(([adjacentTownsfolk(ctx, ctx.self.seat, 1), adjacentTownsfolk(ctx, ctx.self.seat, -1)]).flatMap(player => player ? [player.seat] : []))];
  const previous = records(ctx);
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
    onSetup: refresh,
    onRoleChanged: refresh,
    onNight: ctx => snvDemonKill(ctx, '诺 - 达鲺'),
    onNightSchedule: view => view.nightNumber === 1 ? [{ order: 14, action: learnDemonSetup }] : [],
    onAbilityLost: clear,
    onStatusChanged: async (ctx, event) => { for (const record of records(ctx)) await synchronizeBmrMalady(ctx, event, record); },
  },
});
