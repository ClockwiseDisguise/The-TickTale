import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { chooseBmrDrunk, clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';

interface InnkeeperRecord extends BmrMaladyRecord {
  readonly protectedSeats: readonly number[];
}
const record = (ctx: PluginContext) => ctx.state.innkeeper as InnkeeperRecord | undefined;

async function clearProtection(ctx: PluginContext): Promise<void> {
  const previous = record(ctx)?.protectedSeats ?? [];
  if (!previous.length) return;
  await ctx.update(draft => {
    (draft.state.innkeeper as { protectedSeats: number[] }).protectedSeats = [];
  });
  for (const targetSeat of previous) ctx.action.state({ key: 'protection', targetSeat, state: 'ended' });
}

async function clear(ctx: PluginContext): Promise<void> {
  await clearProtection(ctx);
  await clearBmrMalady(ctx, 'innkeeper');
}

async function protect(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive) return;
  return ctx.action.run('protection', async () => {
    const chosen = await ctx.choose.players({
      prompt: '旅店老板：选择两名玩家，他们当晚不会死亡，其中一人醉酒到下个黄昏',
      candidates: ctx.players.map(playerRef), count: 2,
    });
    const target = await chooseBmrDrunk(ctx, chosen, `旅店老板选择保护${chosen.map(player => `${player.seat}号`).join('、')}，请指定其中一人醉酒：`);
    if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired' });
      return;
    }
    await clear(ctx);
    await ctx.update(draft => {
      const effectId = draft.effects.create({ target, kind: 'drunk', key: 'innkeeper-drunk' });
      draft.state.innkeeper = { target: target.seat, effectId, protectedSeats: chosen.map(player => player.seat) } satisfies InnkeeperRecord;
    });
    for (const player of chosen) ctx.action.state({ key: 'protection', targetSeat: player.seat, state: 'active' });
    await ctx.interactions.onTargetsChosen(chosen);
    ctx.action.resolve({ outcome: 'effective' });
  });
}

export const innkeeper = defineCharacter('innkeeper', '旅店老板', {
  team: 'townsfolk', order: 66,
  hooks: {
    onNight: protect, onDawn: clearProtection, onDusk: clear, onAbilityLost: clear,
    onStatusChanged: (ctx, event) => synchronizeBmrMalady(ctx, event, record(ctx)),
    passive: {
      deathPreview: (ctx, intent, phase) => phase === 'night' && ctx.self.alive && !impaired(ctx) && (record(ctx)?.protectedSeats.includes(intent.target.seat) ?? false),
      deathImmunity: (ctx, intent, phase) => phase === 'night' && ctx.self.alive && !impaired(ctx) && (record(ctx)?.protectedSeats.includes(intent.target.seat) ?? false),
    },
  },
});
