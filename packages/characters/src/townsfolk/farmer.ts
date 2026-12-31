import type { PlayerRef, PluginContext } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { roleChangePlayers } from '../ability/role-mutation.js';

async function succeed(ctx: PluginContext): Promise<void> {
  // onDeath 的真实上下文已是死亡状态，不能用 ability.active 否定死亡能力。
  if (impaired(ctx)) return;
  await ctx.action.run('succession', async () => {
    const candidates: PlayerRef[] = [];
    for (const player of roleChangePlayers(ctx)) {
      if (player.alive && player.seat !== ctx.self.seat && player.role !== 'farmer'
        && (await ctx.registration.identity(player, 'alignment', 'selectedRole')).alignment === 'good') candidates.push(playerRef(player));
    }
    if (!candidates.length) { ctx.action.resolve({ outcome: 'noChange' }); return; }
    const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '农夫：选择一名存活的善良玩家变成农夫', candidates, count: { min: 1, max: 1 } });
    if (!target) throw new Error('农夫：必须选择一名继任者');
    const identity = await ctx.changeRole(target, 'farmer');
    const current = ctx.players.find(player => player.seat === target.seat)!;
    await ctx.informPlayer(playerRef(current), { type: 'identity', ...(identity ?? { role: current.role, alignment: current.alignment }) });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

export const farmer = defineCharacter('farmer', '农夫', { team: 'townsfolk', order: 240, hooks: { onDeath: async (ctx, event) => {if (event.phase === 'night') await succeed(ctx);},
  onAbilityTriggered: async (ctx, event) => {if (event.kind === 'nightBenefit' && (ctx.self.actualAlive ?? ctx.self.alive)) await succeed(ctx);},
} });
