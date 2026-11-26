import type { Phase, PlayerRef, PluginContext, RoleId } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { defineCharacter } from '../define-character.js';

interface GoonRecord extends BmrMaladyRecord { readonly nightNumber: number }
interface ChoiceEvent {
  readonly chooser: PlayerRef;
  readonly role: RoleId;
  readonly mode: 'actual' | 'simulated';
  readonly targets: readonly PlayerRef[];
  readonly nightNumber: number;
  readonly phase: Phase;
}

const record = (ctx: PluginContext) => ctx.state.goon as GoonRecord | undefined;

async function chosen(ctx: PluginContext, event: ChoiceEvent): Promise<void> {
  if (event.phase !== 'night' || event.mode !== 'actual' || !ctx.self.alive || impaired(ctx)) return;
  if (record(ctx)?.nightNumber === event.nightNumber) return;
  const chooser = ctx.players.find(player => player.seat === event.chooser.seat);
  if (!chooser) return;
  await ctx.action.run('chosen', async () => {
    await ctx.update(draft => {
      const previous = draft.state.goon as GoonRecord | undefined;
      if (previous) draft.effects.end(previous.effectId);
      const effectId = draft.effects.create({ target: chooser.seat, kind: 'drunk', key: 'goon-drunk' });
      draft.state.goon = { target: chooser.seat, effectId, nightNumber: event.nightNumber } satisfies GoonRecord;
    });
    if (ctx.self.alignment !== chooser.alignment && !(chooser.alignment==='good'&&ctx.gameFlags.get(`pithag.evilGoon.${ctx.self.seat}`)===true)) {
      await ctx.changeAlignment(playerRef(ctx.self), chooser.alignment);
      ctx.awakenSelf();
      await ctx.informPlayer(playerRef(ctx.self), { type: 'identity', role: ctx.self.role, alignment: chooser.alignment });
    }
    ctx.action.resolve({ outcome: 'effective', targetSeat: chooser.seat });
  });
}

/** 莽夫：只响应每夜首次真实自身能力选择；选择者已有醉毒仍会触发。 */
export const goon = defineCharacter('goon', '莽夫', {
  team: 'outsider',
  hooks: {
    onChosen: chosen,
    onDusk: ctx => clearBmrMalady(ctx, 'goon'),
    onAbilityLost: async (ctx,event) => {await clearBmrMalady(ctx,'goon');if(event.reason==='roleChange')await ctx.gameFlags.set(`pithag.evilGoon.${ctx.self.seat}`,false);},
    onStatusChanged: (ctx, event) => synchronizeBmrMalady(ctx, event, record(ctx)),
  },
});
