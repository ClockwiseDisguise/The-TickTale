import type { DeathEvent, EffectId, PluginContext, StatusChangedEvent } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface MinstrelRecord {
  readonly effects: readonly EffectId[];
  readonly expiresDay: number;
}

function record(ctx: PluginContext): MinstrelRecord | undefined {
  return ctx.state.minstrel as MinstrelRecord | undefined;
}

async function release(ctx: PluginContext): Promise<void> {
  if (!record(ctx)) return;
  await ctx.update(draft => {
    const current = draft.state.minstrel as MinstrelRecord;
    for (const id of current.effects) draft.effects.end(id);
    delete draft.state.minstrel;
  });
}

async function executionDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  if (event.phase !== 'day' || !event.tags.includes('execution') || !ctx.self.alive || impaired(ctx)) return;
  const identity = await ctx.registration.identity(event.player, 'role', 'executedRole');
  if (identity.team !== 'minion' || impaired(ctx) || !ctx.self.alive) return;
  await ctx.action.run('drunkenness', async () => {
    await ctx.update(draft => {
      const previous = draft.state.minstrel as MinstrelRecord | undefined;
      for (const id of previous?.effects ?? []) draft.effects.end(id);
      const effects = ctx.players.filter(player => player.seat !== ctx.self.seat && player.team !== 'traveler')
        .map(player => draft.effects.create({ target: player.seat, kind: 'drunk', key: 'minstrel-drunk' }));
      draft.state.minstrel = { effects, expiresDay: ctx.clock.dayNumber + 1 } satisfies MinstrelRecord;
    });
    ctx.action.resolve({ outcome: 'effective' });
  });
}

async function synchronize(ctx: PluginContext, event: StatusChangedEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || !record(ctx)) return;
  await ctx.update(draft => {
    const current = draft.state.minstrel as MinstrelRecord | undefined;
    for (const id of current?.effects ?? []) {
      if (impaired(ctx)) draft.effects.suspend(id, { reason: 'source-impaired' });
      else draft.effects.resume(id, { reason: 'source-impaired' });
    }
  });
}

/** 吟游诗人：爪牙处决死亡使自己和旅行者以外的所有玩家醉到明天黄昏。 */
export const minstrel = defineCharacter('minstrel', '吟游诗人', {
  team: 'townsfolk',
  hooks: {
    onOtherDeath: executionDeath,
    onDusk: async ctx => { if (record(ctx) && ctx.clock.dayNumber >= record(ctx)!.expiresDay) await release(ctx); },
    onStatusChanged: synchronize,
    onAbilityLost: release,
  },
});
