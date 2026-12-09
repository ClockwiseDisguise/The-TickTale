import type { EffectId, NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';

interface XaanRecord { readonly night: number; readonly targets: readonly { readonly seat: number; readonly effectId: EffectId }[] }
const record = (ctx: PluginContext) => ctx.state.xaan as XaanRecord | undefined;
async function clear(ctx: PluginContext): Promise<void> {
  const previous = record(ctx);
  if (!previous) return;
  await ctx.update(draft => { for (const target of previous.targets) draft.effects.end(target.effectId); delete draft.state.xaan; });
}

async function refresh(ctx: PluginContext): Promise<void> {
  const previous = record(ctx);
  if (!previous || !ctx.ability.active || ctx.ability.mode === 'simulated') return;
  const targets = ctx.players.filter(player => player.team === 'townsfolk').map(player => player.seat);
  const disabled = impaired(ctx);
  const changed = previous.targets.some(target => !targets.includes(target.seat))
    || targets.some(seat => !previous.targets.some(target => target.seat === seat && ctx.effects.get(target.effectId)?.state !== 'ended'))
    || previous.targets.some(target => {
      const effect = ctx.effects.get(target.effectId);
      return effect && effect.state !== 'ended' && effect.suspensions.some(reason => reason.by === ctx.ability.instanceId && reason.reason === 'source-impaired') !== disabled;
    });
  if (!changed) return;
  await ctx.update(draft => {
    for (const target of previous.targets) if (!targets.includes(target.seat)) draft.effects.end(target.effectId);
    const next = targets.map(seat => {
      const existing = previous.targets.find(target => target.seat === seat && draft.effects.get(target.effectId)?.state !== 'ended');
      const target = existing ?? { seat, effectId: draft.effects.create({ target: seat, kind: 'poisoned', key: 'xaan-townsfolk' }) };
      if (disabled) draft.effects.suspend(target.effectId, { reason: 'source-impaired' });
      else draft.effects.resume(target.effectId, { reason: 'source-impaired' });
      return target;
    });
    draft.state.xaan = { night: previous.night, targets: next } satisfies XaanRecord;
  });
}

async function poison(ctx: NightContext): Promise<void> {
  if (ctx.setup.initialOutsiderCount !== ctx.nightNumber || !ctx.ability.active || ctx.ability.mode === 'simulated') return;
  await ctx.action.run('poison-townsfolk', async () => {
    await confirmAction(ctx, { action: 'poison', targets: ctx.players.filter(player => player.team === 'townsfolk').map(player => player.seat), impaired: impaired(ctx) });
    if (!ctx.ability.active) return;
    await ctx.update(draft => { draft.state.xaan ??= { night: ctx.nightNumber, targets: [] } satisfies XaanRecord; });
    await refresh(ctx);
    ctx.action.resolve({ outcome: impaired(ctx) ? 'ineffective' : 'effective' });
  });
}

export const xaan = defineCharacter('xaan', '限', {
  team: 'minion', firstNightOrder: 56, order: 56, setup: characterSetupModifiers.xaan,
  hooks: {
    onFirstNight: poison, onNight: poison,
    onDusk: clear, onAbilityLost: clear,
    onStatusChanged: async (ctx, event) => { if (event.player.seat === ctx.self.seat) await refresh(ctx); },
    onRoleChanged: refresh,
  },
});
