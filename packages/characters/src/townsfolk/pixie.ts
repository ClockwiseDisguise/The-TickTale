import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';

interface PixieRecord { seat: number; role: string; mad?: boolean; gained?: boolean }
const record = (ctx: PluginContext) => ctx.state.pixie as PixieRecord | undefined;

async function judge(ctx: PluginContext, evidence: string): Promise<boolean> {
  return ctx.storyteller.decide({ type: 'freeform', prompt: '小精灵：依据发言证据裁定其是否足够疯狂地表现为被告知的镇民',
    reference: { evidence, role: record(ctx)!.role }, schema: { parse: (v: unknown) => { if (typeof v !== 'boolean') throw new Error('Pixie madness ruling must be boolean'); return v; } } });
}

export const pixie = defineCharacter('pixie', '小精灵', {
  team: 'townsfolk', firstNightOrder: 122,
  hooks: {
    onFirstNight: async ctx => {
      if (record(ctx)) return;
      const candidates = ctx.players.filter(p => p.seat !== ctx.self.seat && p.team === 'townsfolk');
      if (!candidates.length) return;
      const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '小精灵：选择其开始得知的镇民玩家（只告知角色，不告知座位）', candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
      if (!target) return;
      const role = ctx.players.find(p => p.seat === target.seat)!.role;
      await ctx.update(d => { d.state.pixie = { seat: target.seat, role } satisfies PixieRecord; });
      await ctx.inform({ type: 'roleInPlay', role });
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
