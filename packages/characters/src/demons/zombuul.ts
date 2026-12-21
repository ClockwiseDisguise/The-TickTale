import { withDeathRequest } from '../ability/xizi-request.js';
import type { DeathEvent, NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

async function surviveFirstDeath(ctx: PluginContext, _event: DeathEvent): Promise<void> {
  if (ctx.gameFlags.get('xizi.trueDeath') === ctx.self.seat) return;
  if (impaired(ctx) || ctx.self.role !== ctx.ability.role || (ctx.state.usesRemaining?.zombuul ?? 1) <= 0) return;
  return ctx.action.run('surviveFirstDeath', async () => {
    // 死亡已经发生，因此穿透也触发。宿主复活会重置限次能力，必须随后记为已用。
    await ctx.revive(playerRef(ctx.self));
    await ctx.update(draft => {
      draft.state.usesRemaining = { ...draft.state.usesRemaining, zombuul: 0 };
    });
    await ctx.appearDead();
    ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
    ctx.action.resolve({ outcome: 'effective', targetSeat: ctx.self.seat });
  });
}

async function killWhenNoDayDeath(ctx: NightContext): Promise<void> {
  // 回溯真实历史，即使刚换成僵怖也读取同一白天；首次假死也有死亡事件。
  if (ctx.history.deaths.some(death => death.phase === 'day' && death.day === ctx.clock.dayNumber)) {
    await ctx.action.run('pass', async () => {
      ctx.attack.record({ kind: 'pass', targets: [] });
      ctx.action.resolve({ outcome: 'passed' });
    });
    return;
  }
  return ctx.action.run('kill', async () => {
    const target = await ctx.choose.player({
      prompt: '僵怖：今天白天没有人死亡，选择一名玩家使其死亡',
      candidates: ctx.players.map(playerRef),
    });
    ctx.attack.record({ kind: 'attack', targets: [target.seat] });
    await confirmAction(ctx, {
      action: 'kill', targets: [target.seat], impaired: impaired(ctx),
      ...await ctx.preview.death(target, { tags: ['demon-ability'] }), outcome: 'passive-protection-only',
    });
    if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== ctx.ability.role) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    const result = await ctx.kill(target, { tags: ['demon-ability'] });
    ctx.action.resolve({ outcome: result.actuallyDied.some(player => player.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat });
  });
}

export const zombuul = defineCharacter('zombuul', '僵怖',withDeathRequest({
  team: 'demon',
  order: 156,
  hooks: {
    onAbilityTriggered: async (ctx, event) => {
      if (event.kind !== 'summonerDeadZombuul') return;
      await ctx.revive(ctx.self);
      await ctx.update(draft => { draft.state.usesRemaining = {...draft.state.usesRemaining, zombuul: 0}; });
      await ctx.appearDead();
    },
    onNight: killWhenNoDayDeath,
    onDeath: surviveFirstDeath,
  },
}));
