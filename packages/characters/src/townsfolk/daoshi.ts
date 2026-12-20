import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { clearBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';

export const daoshi = defineCharacter('daoshi', '道士', {
  team: 'townsfolk', order: 146, actsWhileDead: true,
  hooks: {
    onNight: async ctx => {
      if (!ctx.self.alive) return;
      await ctx.action.run('sacrifice', async () => {
        const target = await ctx.choose.player({ prompt: '道士：选择一名玩家，若为恶魔，你死亡后他会醉酒至黎明', candidates: ctx.players.map(playerRef) });
        const targetSeat = target.seat;
        await confirmAction(ctx, { action: 'sacrifice', targets: [targetSeat], impaired: impaired(ctx) });
        if (impaired(ctx) || !ctx.ability.active) {
          ctx.action.resolve({ outcome: 'ineffective', targetSeat });
          return;
        }
        const demon = ctx.demonHolder()?.seat === targetSeat || (await ctx.registration.identity(target, 'role')).team === 'demon';
        if (!demon || !(await ctx.kill(playerRef(ctx.self))).actuallyDied.some(p => p.seat === ctx.self.seat)) {
          ctx.action.resolve({ outcome: 'noChange', targetSeat });
          return;
        }
        await ctx.update(draft => {
          const effectId = draft.effects.create({ target, kind: 'drunk', key: 'daoshi-dawn' });
          draft.state.daoshi = { target: targetSeat, effectId } satisfies BmrMaladyRecord;
        });
        ctx.action.resolve({ outcome: 'effective', targetSeat });
      });
    },
    onDawn: ctx => clearBmrMalady(ctx, 'daoshi'),
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await clearBmrMalady(ctx, 'daoshi'); },
  },
});
