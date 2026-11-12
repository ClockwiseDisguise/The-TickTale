import type { PlayerRef } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { canInheritDemon } from '../minions/scarlet-woman.js';
import { troubleBrewingCatalogue } from '../trouble-brewing-catalogue.js';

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
    onFirstNight: async (ctx) => {
      const minions: PlayerRef[] = [];
      const inPlay = new Set<string>();
      for (const player of ctx.players) {
        const truth = await ctx.query.truePerceive(player);
        inPlay.add(truth.role);
        if (truth.team === 'minion') minions.push(player);
      }
      const demon = { seat: ctx.self.seat, alive: ctx.self.alive };
      for (const audience of ['minions', 'demon'] as const) {
        if (audience === 'minions' && !minions.length) continue;
        await ctx.storyteller.decide({
          type: 'freeform',
          prompt: audience === 'minions' ? '向爪牙展示恶魔与其他爪牙' : '向恶魔展示爪牙',
          form: { type: 'recognition', audience, demon, minions },
          schema: { parse(answer: unknown) {
            if (answer !== true) throw new Error('confirm recognition before sending');
            return true;
          } },
        });
        for (const recipient of audience === 'minions' ? minions : [demon]) {
          await ctx.tell(recipient, { type: 'evilRecognition', demon, minions });
        }
      }
      const roles = troubleBrewingCatalogue.filter(role =>
        (role.team === 'townsfolk' || role.team === 'outsider') && !inPlay.has(role.id));
      const bluffs = await ctx.storyteller.decide({
        type: 'freeform', prompt: '小恶魔首夜：选择三个不在场的善良角色作为伪装',
        form: { type: 'bluffs', roles, count: 3 },
        schema: {
          parse(answer: unknown): readonly string[] {
            if (!Array.isArray(answer) || answer.length !== 3 || new Set(answer).size !== 3 ||
                !answer.every(id => typeof id === 'string' && roles.some(role => role.id === id))) {
              throw new Error('choose three distinct non-in-play good bluff roles');
            }
            return [...answer];
          },
        },
      });
      await ctx.tell(demon, { type: 'demonBluffs', bluffs });
    },

    onNight: async (ctx) => {
      const target = await ctx.choose.player({
        prompt: '小恶魔：选择一名玩家，他死亡',
        candidates: ctx.players,
      });
      await ctx.kill(target);
    },

    onDeath: async (ctx, event) => {
      // 处决 / 说书人下刀 / 别的来源都不触发接任；只认自己用恶魔能力杀的自己。
      if (event.sourceSeat !== ctx.self.seat || !event.tags.includes('demon-ability')) {
        return;
      }

      // 候选按真实阵营取，不套登记：被当作爪牙的陌客不能接任，伪装成镇民的
      // 间谍可以。第一方插件可以读真相（Architecture.md §8）。
      const candidates: PlayerRef[] = [];
      let scarletWoman: PlayerRef | undefined;
      for (const player of ctx.players) {
        if (!player.alive) continue;
        const truth = await ctx.query.truePerceive(player);
        if (truth.team !== 'minion') continue;
        candidates.push(player);
        if (truth.role === 'scarlet-woman') {
          scarletWoman = player;
        }
      }
      if (candidates.length === 0) {
        return;
      }

      // 红唇女郎的技能有效时接任是确定的，不能把选择留给说书人：否则可能
      // 改挑别的爪牙，红唇女郎自己的死亡钩子随后再变出第二个恶魔。
      if (scarletWoman && (await canInheritDemon(ctx, scarletWoman, event.player))) {
        await ctx.changeRole(scarletWoman, 'imp');
        return;
      }

      const [successor] = await ctx.storyteller.decide({
        type: 'choosePlayer',
        prompt: '小恶魔自杀了：选择一名爪牙，他变成小恶魔',
        candidates,
        count: { min: 1, max: 1 },
      });
      if (successor) {
        await ctx.changeRole(successor, 'imp');
      }
    },
  },
});
