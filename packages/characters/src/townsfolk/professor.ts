import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

/** 只唤醒有公开死者可选的教授；当夜已复活者和未公布死者都不进入候选。 */
export const professor = defineCharacter('professor', '教授', {
  team: 'townsfolk', order: 244,
  hooks: {
    onNight: async ctx => {
      if (!ctx.self.alive || (ctx.state.usesRemaining?.professor ?? 1) <= 0) return;
      const publicAlive = new Set(ctx.publiclyAlive);
      const candidates = ctx.players.filter(player => !publicAlive.has(player.seat) && !player.alive).map(playerRef);
      if (!candidates.length) return;
      return ctx.action.run('resurrect', async () => {
        const target = await ctx.choose.player({
          prompt: '教授：选择一名公开死亡的玩家，如果他被视为镇民则复活，或留空保留本局唯一一次能力',
          candidates, optional: true,
        });
        if (!target) {
          await confirmAction(ctx, { action: 'resurrect', outcome: 'passed', targets: [] });
          ctx.action.resolve({ outcome: 'passed' });
          return;
        }
        await confirmAction(ctx, { action: 'resurrect', targets: [target.seat], impaired: impaired(ctx) });
        await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, professor: 0 }; });
        ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
        if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
          ctx.action.resolve({ outcome: 'ineffective', reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired', targetSeat: target.seat });
          return;
        }
        const identity = await ctx.registration.identity(target, 'team', 'selectedRole');
        // 登记本身可等待说书人，执行前仍须现读来源和目标。
        if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
          ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
          return;
        }
        const current = ctx.players.find(player => player.seat === target.seat);
        if (identity.team !== 'townsfolk' || !current || current.alive || ctx.publiclyAlive.includes(target.seat)) {
          ctx.action.resolve({ outcome: 'noChange', reason: identity.team !== 'townsfolk' ? 'notTownsfolk' : 'notDead', targetSeat: target.seat });
          return;
        }
        const wasAlive = current.actualAlive ?? current.alive;
        await ctx.revive(target);
        const after = ctx.players.find(player => player.seat === target.seat)!;
        ctx.action.resolve({ outcome: !wasAlive && (after.actualAlive ?? after.alive) ? 'effective' : 'noChange', targetSeat: target.seat });
      });
    },
  },
});
