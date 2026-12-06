import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';
import { scheduleDemonSetup } from './first-night.js';

const JUMP_USED = 'fanggu.jumpUsed';

/** The global jump flag belongs to the game, so death and role changes never reset it. */
export const fangGu = defineCharacter('fanggu', '方古', {
  team: 'demon', order: 164,
  setup: characterSetupModifiers.fanggu,
  hooks: {
    onNightSchedule: scheduleDemonSetup,
    onNight: async ctx => {
      await ctx.action.run('kill', async () => {
        const target = await ctx.choose.player({ prompt: '方古：选择一名玩家，他死亡；本局首次杀死外来者时改为他变成邪恶方古且你代死', candidates: ctx.players.map(playerRef) });
        ctx.attack.record({ kind: 'attack', targets: [target.seat] });
        await confirmAction(ctx, { action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target, { tags: ['demon-ability'] }) }, { confirmationPolicy: 'routine' });
        if (impaired(ctx) || !ctx.self.alive || !ctx.ability.active) {
          ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
          return;
        }
        const outsider = ctx.gameFlags.get(JUMP_USED) !== true
          && (await ctx.registration.identity(target, 'role', 'selectedRole')).team === 'outsider';
        let jumped = false;
        const result = await ctx.kill(target, {
          tags: ['demon-ability'],
          ...(outsider ? { replaceLethal: async () => {
            await ctx.gameFlags.set(JUMP_USED, true);
            await ctx.changeAlignment(target, 'evil');
            await ctx.changeRole(target, 'fanggu');
            await ctx.informPlayer(target, { type: 'identity', role: 'fanggu', alignment: 'evil' });
            // The new Demon must exist before the old one dies: Scarlet Woman
            // cannot add a second successor to this replacement.
            jumped = true;
            await ctx.kill(ctx.self, { tags: ['demon-ability'] });
          } } : {}),
        });
        ctx.action.resolve({ outcome: jumped || result.actuallyDied.some(player => player.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat });
      });
    },
  },
});
