import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { canInheritDemon } from '../minions/scarlet-woman.js';

const penaltyKey = (instance: string) => `deathruler.penalty.${instance}`;
const penalty = (ctx: PluginContext) => Number(ctx.gameFlags.get(penaltyKey(ctx.ability.instanceId)) ?? 0);

async function attack(ctx: NightContext) {
  const executionDeath = ctx.history.deaths.some(death =>
    death.phase === 'day' && death.day === ctx.clock.dayNumber && death.tags.includes('execution'));
  const count = Math.max(0, (executionDeath ? 1 : 2) - penalty(ctx));
  if (!count) return;
  await ctx.action.run('kill', async () => {
    const candidates = ctx.players.map(playerRef);
    const chosen = executionDeath
      ? [await ctx.choose.player({ candidates, prompt: '死神：今天有人因处决死亡，选择一名玩家，他死亡' })]
      : await ctx.choose.players({ candidates, count, minCount: 0,
          prompt: `死神：今天无人因处决死亡，选择至多 ${count} 名玩家，他们同时死亡，也可不选` });
    const targets = chosen.map(p => p.seat);
    ctx.attack.record({ kind: 'attack', targets });
    await confirmAction(ctx, { action: 'kill', targets, impaired: impaired(ctx) });
    if (!targets.length) return ctx.action.resolve({ outcome: 'passed' });
    if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== ctx.ability.role) {
      return ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired' });
    }
    const died = chosen.length === 1
      ? (await ctx.kill(chosen[0]!)).actuallyDied.length > 0
      : await ctx.killTogether(chosen);
    ctx.action.resolve({ outcome: died ? 'effective' : 'noChange' });
  });
}

export const deathRuler = defineCharacter('deathruler', '死神', {
  team: 'demon', order: 155,
  hooks: {
    onNight: attack,
    onDeath: async (ctx, event) => {
      if (impaired(ctx)) return;
      const candidates = ctx.players.filter(p => (p.actualAlive ?? p.alive) && p.team === 'minion');
      if (!candidates.length) return;
      const forced = candidates.find(p => p.role === 'scarlet-woman' && canInheritDemon(ctx, p, event.player));
      const successor = forced ?? (await ctx.storyteller.decide({
        type: 'choosePlayer', choiceContext: '选择恶魔接任者', prompt: '请选择一名存活爪牙接任死神。',
        candidates: candidates.map(playerRef), count: { min: 1, max: 1 },
      }))[0];
      if (!successor) return;
      await ctx.action.run('succession', async () => {
        if (await ctx.interceptInfluence?.([successor], true)) return;
        const nextPenalty = penalty(ctx) + 1;
        await ctx.changeRole(successor, 'deathruler');
        await ctx.gameFlags.set(penaltyKey(ctx.abilityInstanceIdFor(successor)), nextPenalty);
        await ctx.informPlayer(successor, {
          type: 'identity', role: 'deathruler', alignment: candidates.find(p => p.seat === successor.seat)!.alignment,
        });
        ctx.action.resolve({ outcome: 'effective', targetSeat: successor.seat });
      });
    },
  },
});
