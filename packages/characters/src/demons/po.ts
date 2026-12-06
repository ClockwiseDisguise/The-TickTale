import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { scheduleDemonSetup } from './first-night.js';

interface PoRecord { readonly charged: boolean }
const record = (ctx: PluginContext) => ctx.state.po as PoRecord | undefined;
const currentSource = (ctx: PluginContext) => ctx.self.alive && (ctx.ability.mode === 'simulated' || ctx.self.role === ctx.ability.role);

async function clear(ctx: PluginContext): Promise<void> {
  if (!record(ctx)) return;
  await ctx.update(draft => { delete draft.state.po; });
}

/** 蓄力取决于上次主动选择，不取决于当时醉毒、是否杀死或中间是否被驱魔。 */
async function attack(ctx: NightContext): Promise<void> {
  if (!currentSource(ctx)) return;
  return ctx.action.run('kill', async () => {
    const attacks = record(ctx)?.charged ? 3 : 1;
    const chosen: number[] = [];
    let deaths = 0;
    for (let index = 0; index < attacks && currentSource(ctx); index++) {
      const options = {
        choiceOperation: 'kill' as const, choiceIndex: index + 1, choiceTotal: attacks,
        prompt: attacks === 3 ? `珀：蓄力后必须选择第 ${index + 1} 名不同玩家，他死亡` : '珀：选择一名玩家令他死亡，或留空蓄力以便下次攻击三人',
        candidates: ctx.players.filter(player => !chosen.includes(player.seat)).map(playerRef),
      };
      const target = attacks === 1
        ? await ctx.choose.player({ ...options, optional: true })
        : await ctx.choose.player(options);
      if (!target) {
        ctx.attack.record({ kind: 'charge', targets: [] });
        await confirmAction(ctx, { action: 'charge', targets: [], impaired: impaired(ctx) }, { confirmationPolicy: 'routine' });
        if (currentSource(ctx)) await ctx.update(draft => { draft.state.po = { charged: true } satisfies PoRecord; });
        ctx.action.resolve({ outcome: currentSource(ctx) ? 'scheduled' : 'ineffective' });
        return;
      }
      chosen.push(target.seat);
      ctx.attack.record({ kind: 'attack', targets: [target.seat] });
      await confirmAction(ctx, { action: 'kill', attackNumber: index + 1, attacks, targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target, { tags: ['demon-ability'] }), outcome: 'passive-protection-only' }, { confirmationPolicy: 'routine' });
      if (currentSource(ctx) && index === 0) await ctx.update(draft => { draft.state.po = { charged: false } satisfies PoRecord; });
      if (impaired(ctx) || !currentSource(ctx)) continue;
      const result = await ctx.kill(target, { tags: ['demon-ability'] });
      deaths += result.actuallyDied.length;
    }
    ctx.action.resolve({ outcome: deaths ? 'effective' : impaired(ctx) ? 'ineffective' : 'noChange', ...(impaired(ctx) ? { reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired' } : {}) });
  });
}

export const po = defineCharacter('po', '珀', {
  team: 'demon', order: 162,
  hooks: {
    onNight: attack,
    onNightSchedule: scheduleDemonSetup,
    onAbilityLost: clear,
  },
});
