import type { EffectId, PluginContext } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { defineCharacter } from '../define-character.js';

const record = (ctx: PluginContext) => ctx.state.sweetheart as BmrMaladyRecord | undefined;

export const sweetheart = defineCharacter('sweetheart', '心上人', {
  team: 'outsider', order: 228, actsWhileDead: true,
  hooks: {
    onDeath: async ctx => {
      if (impaired(ctx)) return;
      await ctx.action.run('drunk', async () => {
        const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '心上人死亡：选择一名玩家，他在余下游戏中醉酒', candidates: ctx.players.map(playerRef), count: { min: 1, max: 1 } });
        if (!target || impaired(ctx)) return;
        await ctx.update(draft => {
          const previous = draft.state.sweetheart as BmrMaladyRecord | undefined;
          if (previous) draft.effects.end(previous.effectId);
          const effectId: EffectId = draft.effects.create({ target, kind: 'drunk', key: 'sweetheart-drunk' });
          draft.state.sweetheart = { target: target.seat, effectId } satisfies BmrMaladyRecord;
        });
        ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
      });
    },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await clearBmrMalady(ctx, 'sweetheart'); },
    onStatusChanged: (ctx, event) => synchronizeBmrMalady(ctx, event, record(ctx)),
  },
});
