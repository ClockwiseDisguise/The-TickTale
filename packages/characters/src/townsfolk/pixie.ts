import type { GameInformation, PluginContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { forcedFalseInformation, impaired } from '../ability/ability.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { planInformation } from '../ability/information-plan.js';
import { booleanRuling } from '../ability/storyteller-questions.js';

interface PixieRecord { seat: number; role: string; mad?: boolean; gained?: boolean }
const record = (ctx: PluginContext) => ctx.state.pixie as PixieRecord | undefined;

async function judge(ctx: PluginContext, evidence: string): Promise<boolean> {
  const { role } = record(ctx)!;
  return ctx.storyteller.decide(booleanRuling(
    `${ctx.self.seat}号努力让大家相信自己是${characterName(role) ?? '被告知的镇民'}了吗？`, '符合', '不符合', { evidence, role }));
}

export const pixie = defineCharacter('pixie', '小精灵', {
  team: 'townsfolk', firstNightOrder: 122,
  hooks: {
    onFirstNight: async ctx => {
      if (record(ctx)) return;
      const candidates = ctx.players.filter(p => p.seat !== ctx.self.seat && p.team === 'townsfolk').sort((a, b) => a.seat - b.seat);
      if (!candidates.length) return;
      await ctx.action.run('information', async () => {
        const inPlay = [...new Set(candidates.map(player => player.role))];
        // Vortox falsifies presence in the whole town, including the Pixie's own role.
        const truthfulRoles = forcedFalseInformation(ctx) ? [...new Set(ctx.players.filter(player => player.team === 'townsfolk').map(player => player.role))] : inPlay;
        const roles = [...new Set([...ctx.scriptRoles.filter(role => role.team === 'townsfolk').map(role => role.id), ...truthfulRoles])];
        const message = await planInformation(ctx, { prompt: '请选择一个要告诉小精灵的镇民角色。', reads: [],
          messages: roles.map(role => ({ type: 'roleInPlay', role })),
          evaluate: () => truthfulRoles.map(role => ({ type: 'roleInPlay', role }) satisfies GameInformation),
          consideredSeats: candidates.map(player => player.seat) });
        if (message.type !== 'roleInPlay') throw new Error('Pixie information must name a Townsfolk role');
        const role = message.role;
        // A role-only choice still marks one real Townsfolk. An out-of-play role told
        // under impairment/Vortox keeps that mark, so recovery can grant the told ability.
        const target = candidates.find(player => player.role === role) ?? candidates[0]!;
        await ctx.update(d => { d.state.pixie = { seat: target.seat, role } satisfies PixieRecord; });
      });
    },
    onMadness: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || !record(ctx) || record(ctx)?.gained) return;
      const mad = await judge(ctx, event.evidence);
      await ctx.update(d => { (d.state.pixie as PixieRecord).mad = mad; });
    },
    onOtherDeath: async (ctx, event) => {
      const r = record(ctx);
      if (!r || r.gained || r.seat !== event.player.seat || !ctx.self.alive || impaired(ctx)) return;
      const mad = r.mad ?? await judge(ctx, '所标记玩家已死亡，请根据此前实际发言裁定');
      if (!mad || impaired(ctx)) return;
      await ctx.update(d => { (d.state.pixie as PixieRecord).gained = true; });
      await ctx.grantAbility!({ role: r.role, impairmentMode: 'owner', hiddenFromOwner: true,
        persistAfterGranterDeath: true, persistAfterOwnerDeath: continuesAfterDeath(r.role) });
    },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.pixie; }); },
  },
});
