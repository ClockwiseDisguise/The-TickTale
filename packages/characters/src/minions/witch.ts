import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { countLivingPlayers } from '../ability/living-players.js';
import { sourceActive } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';

interface WitchRecord { readonly target: number }
const record = (ctx: PluginContext) => ctx.state.witch as WitchRecord | undefined;
async function clear(ctx: PluginContext): Promise<void> { if (record(ctx)) await ctx.update(draft => { delete draft.state.witch; }); }

async function curse(ctx: NightContext): Promise<void> {
  if (!sourceActive(ctx) || countLivingPlayers(ctx) <= 3) { await clear(ctx); return; }
  await ctx.action.run('curse', async () => {
    const target = await ctx.choose.player({ prompt: '女巫：选择一名玩家，如果他明天白天发起提名，他死亡', candidates: ctx.players.map(playerRef) });
    await confirmAction(ctx, { action: 'curse', targets: [target.seat], impaired: impaired(ctx) }, { confirmationPolicy: 'routine' });
    if (!sourceActive(ctx) || impaired(ctx) || countLivingPlayers(ctx) <= 3) { ctx.action.resolve({ outcome: 'ineffective', targetSeat: target.seat }); return; }
    await ctx.update(draft => { draft.state.witch = { target: target.seat } satisfies WitchRecord; });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

export const witch = defineCharacter('witch', '女巫', {
  team: 'minion', firstNightOrder: 100, order: 100,
  hooks: {
    onFirstNight: curse, onNight: curse,
    onDusk: clear, onAbilityLost: clear,
    onOtherDeath: async ctx => { if (countLivingPlayers(ctx) <= 3) await clear(ctx); },
    onNomination: async (ctx, event) => {
      if (!sourceActive(ctx) || impaired(ctx) || countLivingPlayers(ctx) <= 3 || record(ctx)?.target !== event.nominator.seat) return;
      await ctx.action.run('curse-death', async () => {
        const result = await ctx.kill(event.nominator);
        ctx.action.resolve({ outcome: result.actuallyDied.length ? 'effective' : 'noChange', targetSeat: event.nominator.seat });
      });
    },
  },
});
