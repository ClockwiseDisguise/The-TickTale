import { characterName, defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';

export const zhen = defineCharacter('zhen', '鸩', {
  team: 'townsfolk', order: 212,
  hooks: {
    onNight: async ctx => {
      if (!ctx.ability.active || ctx.state.usesRemaining?.zhen === 0) return;
      await ctx.action.run('poisonKill', async () => {
        const role = await ctx.choose.role({
          prompt: '鸩：选择一个镇民角色使其中毒并死亡，或留空保留本局唯一一次机会',
          candidates: ctx.scriptRoles.filter(r => r.team === 'townsfolk').map(r => ({ ...r, name: characterName(r.id) ?? r.id })),
          optional: true,
        });
        if (!role) {
          await confirmAction(ctx, { action: 'poisonKill', outcome: 'passed', targets: [] });
          ctx.action.resolve({ outcome: 'passed' });
          return;
        }
        const matches = ctx.players.filter(p => p.role === role.id);
        const target = matches.length < 2 ? matches[0] : (await ctx.storyteller.decide({
          type: 'choosePlayer', prompt: '鸩：指定一名同角色玩家承受这次效果',
          candidates: matches.map(playerRef), count: { min: 1, max: 1 },
        }))[0];
        if (matches.length < 2) await confirmAction(ctx, {
          action: 'poisonKill', role: role.id, targets: target ? [target.seat] : [], impaired: impaired(ctx),
        });
        await ctx.update(d => { d.state.usesRemaining = { ...d.state.usesRemaining, zhen: 0 }; });
        ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
        if (!target || impaired(ctx) || !ctx.ability.active) {
          ctx.action.resolve({ outcome: target ? 'ineffective' : 'noChange' });
          return;
        }
        const targetSeat = target.seat;
        // A named role is resolved directly. Log the explicit exception even without a player picker.
        ctx.interactions.preventsChoiceRedirect('role', role.id);
        if (!ctx.interactions.informationPrerequisite('zhen.noPoison.' + role.id)) {
          await ctx.update(d => { d.effects.create({ target, kind: 'poisoned', key: 'zhen' }); });
        }
        // Poisoning the actor normally disables the lethal half immediately.
        if (!impaired(ctx) && ctx.ability.active) await ctx.kill(playerRef(target));
        ctx.action.resolve({ outcome: 'effective', targetSeat });
      });
    },
    onAbilityLost: async (ctx, e) => {
      if (e.reason === 'roleChange') await ctx.update(d => { delete d.state.usesRemaining?.zhen; });
    },
  },
});
