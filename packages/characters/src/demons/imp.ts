import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import type { PlayerRef } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { canInheritDemon } from '../minions/scarlet-woman.js';
import { scheduleDemonSetup } from './first-night.js';
/**
* 小恶魔：每个夜晚（除首夜）选一名玩家，他死亡。
*
* 如果以这种方式（自己的恶魔能力）自杀，说书人从还活着的爪牙里挑一名，
* 他变成小恶魔。接任经 `ctx.changeRole` 走宿主的换角色入口：旧爪牙的能力
* 先失效，新小恶魔按自己的角色从下一晚起行动（Architecture.md §4）。
*/
export const imp = defineCharacter('imp', '小恶魔', {
  team: 'demon',
  firstNightOrder: 14,
  order: 154,
  hooks: {
    onNightSchedule: scheduleDemonSetup,
    onNight: async (ctx) => {
      return ctx.action.run('kill', async () => {
        const target = await ctx.choose.player({
          prompt: '小恶魔：选择一名玩家，他死亡',
          candidates: ctx.players.map(playerRef),
        });
        ctx.attack.record({ kind: 'attack', targets: [target.seat] });
    await confirmAction(ctx, { action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target), outcome: 'passive-protection-only' }, { confirmationPolicy: target.seat === ctx.self.seat ? 'required' : 'routine' });
        if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== ctx.ability.role) {
          ctx.action.resolve({
            outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat
          });
          return;
        }
        const result = await ctx.kill(target);
        ctx.action.resolve({
          outcome: result.actuallyDied.some(p => p.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat
        });
      });
    },
    onDeath: async (ctx, event) => {
      if (impaired(ctx))
        return;
      // 处决 / 说书人下刀 / 别的来源都不触发接任；只认自己用恶魔能力杀的自己。
      if (event.sourceSeat !== ctx.self.seat || !event.tags.includes('demon-ability')) {
        return;
      }
      // 候选按真实阵营取，不套登记：被当作爪牙的陌客不能接任，伪装成镇民的
      // 间谍可以。第一方插件可以读真相（Architecture.md §8）。
      const candidates: PlayerRef[] = [];
      let scarletWoman: PlayerRef | undefined;
      for (const player of ctx.players) {
        if (!player.alive)
          continue;
        const truth = player;
        if (truth.team !== 'minion')
          continue;
        candidates.push(playerRef(player));
        if (truth.role === 'scarlet-woman') {
          scarletWoman = playerRef(player);
        }
      }
      if (candidates.length === 0) {
        return;
      }
      // 红唇女郎的技能有效时接任是确定的，不能把选择留给说书人：否则可能
      // 改挑别的爪牙，红唇女郎自己的死亡钩子随后再变出第二个恶魔。
      if (scarletWoman && canInheritDemon(ctx, scarletWoman, event.player)) {
        await ctx.action.run('succession', async () => {
          await ctx.changeRole(scarletWoman!, 'imp');
          await ctx.informPlayer(scarletWoman!, {
            type: 'identity', role: 'imp', alignment: ctx.players.find(p => p.seat === scarletWoman!.seat)!.alignment
          });
          ctx.action.resolve({
            outcome: 'effective', targetSeat: scarletWoman!.seat
          });
        });
        return;
      }
      const [successor] = await ctx.storyteller.decide({
        type: 'choosePlayer',
        prompt: '小恶魔自杀了：选择一名爪牙，他变成小恶魔',
        candidates,
        count: {
          min: 1, max: 1
        },
      });
      if (successor) {
        await ctx.action.run('succession', async () => {
          await ctx.changeRole(successor, 'imp');
          await ctx.informPlayer(successor, {
            type: 'identity', role: 'imp', alignment: ctx.players.find(p => p.seat === successor.seat)!.alignment
          });
          ctx.action.resolve({
            outcome: 'effective', targetSeat: successor.seat
          });
        });
      }
    },
  },
});
