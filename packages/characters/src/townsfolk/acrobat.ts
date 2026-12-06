import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface AcrobatRecord { readonly target: number; readonly night: number }
const record = (ctx: PluginContext) => ctx.state.acrobat as AcrobatRecord | undefined;
async function clear(ctx: PluginContext): Promise<void> {
  if (record(ctx)) await ctx.update(draft => { delete draft.state.acrobat; });
}

async function observe(ctx: PluginContext): Promise<void> {
  const selected = record(ctx);
  if (!selected || ctx.clock.phase !== 'night' || selected.night !== ctx.clock.nightNumber
    || !ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
  const target = ctx.players.find(player => player.seat === selected.target);
  if (!target) return;
  const status = await ctx.registration.status(target);
  if ((!status.drunk && !status.poisoned) || impaired(ctx) || !ctx.ability.active) return;
  await ctx.action.run('malady-death', async () => {
    // 消费本夜观察，防止死亡链或保护裁决引发重复提交。
    await clear(ctx);
    const result = await ctx.kill(playerRef(ctx.self));
    ctx.action.resolve({ outcome: result.actuallyDied.some(player => player.seat === ctx.self.seat) ? 'effective' : 'noChange', targetSeat: selected.target });
  });
}

async function choose(ctx: NightContext): Promise<void> {
  await ctx.action.run('observe', async () => {
    const target = await ctx.choose.player({ prompt: '杂技演员：选择一名玩家；他今晚醉酒或中毒时，你死亡', candidates: ctx.players.map(playerRef) });
    await confirmAction(ctx, { action: 'observe', targets: [target.seat], impaired: impaired(ctx) }, { confirmationPolicy: 'routine' });
    // 选择仍然被保存；莽夫可在选择发生时先使杂技演员醉酒。
    await ctx.update(draft => { draft.state.acrobat = { target: target.seat, night: ctx.nightNumber } satisfies AcrobatRecord; });
    ctx.action.resolve({ outcome: impaired(ctx) ? 'ineffective' : 'scheduled', targetSeat: target.seat });
  });
  await observe(ctx);
}

export const acrobat = defineCharacter('acrobat', '杂技演员', {
  team: 'townsfolk', order: 82,
  hooks: {
    onNight: choose,
    onStatusChanged: async (ctx, event) => {
      if (event.player.seat === record(ctx)?.target || event.player.seat === ctx.self.seat) await observe(ctx);
    },
    onRoleChanged: async (ctx, event) => { if (event.player.seat === record(ctx)?.target) await observe(ctx); },
    onDawn: clear, onDusk: clear, onAbilityLost: clear,
  },
});
