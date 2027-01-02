import type { EffectId, NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired } from '../ability/ability.js';
import { neighbours } from '../ability/huadeng-circle.js';
import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';

interface XaanRecord {
  readonly night: number;
  readonly deferred?: boolean;
  readonly targets: readonly { readonly seat: number; readonly effectId: EffectId }[];
}
const record = (ctx: PluginContext) => ctx.state.xaan as XaanRecord | undefined;
async function clear(ctx: PluginContext): Promise<void> {
  const previous = record(ctx);
  if (!previous) return;
  await ctx.update(draft => { for (const target of previous.targets) draft.effects.end(target.effectId); delete draft.state.xaan; });
}

async function refresh(ctx: PluginContext, dawn = false): Promise<void> {
  const previous = record(ctx);
  if (!previous || ctx.ability.mode === 'simulated') return;
  const townsfolk = ctx.players.filter(player => player.team === 'townsfolk');
  const disabled = !ctx.ability.active || impaired(ctx);
  // 炼金术士也是镇民。自毒保持到效果结束，否则能力恢复后会立即再次自毒。
  const suspend = (seat: number) => disabled && seat !== ctx.self.seat
    && (ctx.ability.active || !ctx.ability.retentionSources?.includes(seat));
  const retained = previous.targets.filter(target => townsfolk.some(p => p.seat === target.seat)
    && ctx.effects.get(target.effectId)?.state !== 'ended');
  const added = townsfolk.filter(p => !retained.some(target => target.seat === p.seat));
  // 已生效的毒不追溯。和尚阻止整批新影响，延至黎明再检查当时的镇民。
  let deferred = !!previous.deferred && !dawn;
  if (!deferred && !disabled && added.length) {
    deferred = !!await ctx.interceptInfluence?.(added);
    if (!ctx.ability.active) return;
  }
  const targets = disabled || deferred ? retained.map(t => t.seat) : townsfolk.map(p => p.seat);
  const changed = deferred !== !!previous.deferred || retained.length !== previous.targets.length
    || targets.length !== retained.length
    || previous.targets.some(target => {
      const effect = ctx.effects.get(target.effectId);
      return effect && effect.state !== 'ended' && effect.suspensions.some(reason => reason.by === ctx.ability.instanceId && reason.reason === 'source-impaired') !== suspend(target.seat);
    });
  if (!changed) return;
  await ctx.update(draft => {
    for (const target of previous.targets) if (!targets.includes(target.seat)) draft.effects.end(target.effectId);
    const next = targets.map(seat => {
      const existing = previous.targets.find(target => target.seat === seat && draft.effects.get(target.effectId)?.state !== 'ended');
      const target = existing ?? { seat, effectId: draft.effects.create({ target: seat, kind: 'poisoned', key: 'xaan-townsfolk' }) };
      if (suspend(seat)) draft.effects.suspend(target.effectId, { reason: 'source-impaired' });
      else draft.effects.resume(target.effectId, { reason: 'source-impaired' });
      return target;
    });
    draft.state.xaan = { night: previous.night, targets: next, deferred } satisfies XaanRecord;
  });
}

async function poison(ctx: NightContext): Promise<void> {
  if (ctx.setup.initialOutsiderCount !== ctx.nightNumber || !ctx.ability.active || ctx.ability.mode === 'simulated') return;
  await ctx.action.run('poison-townsfolk', async () => {
    const targets = ctx.players.filter(player => player.team === 'townsfolk').map(player => player.seat);
    // 预览只提示可能参与判定的能力，不能提前消耗拦截或触发换角。
    const evil = ctx.self.alignment === 'evil' && !impaired(ctx);
    const checkHeshang = evil && ctx.abilityProviders('heshang').some(p => p.alive && ctx.abilityIsEffective(p, 'heshang')
      && neighbours(ctx, p.seat).some(neighbour => targets.includes(neighbour.seat)));
    const checkWudaozhe = evil && ctx.abilityProviders('wudaozhe').some(p => p.alive && targets.includes(p.seat)
      && ctx.abilityIsEffective(p, 'wudaozhe'));
    await confirmAction(ctx, { action: 'poison', targets, impaired: impaired(ctx),
      ...(checkHeshang ? { checkHeshang } : {}), ...(checkWudaozhe ? { checkWudaozhe } : {}) });
    if (!ctx.ability.active) return;
    await ctx.update(draft => { draft.state.xaan ??= { night: ctx.nightNumber, targets: [] } satisfies XaanRecord; });
    await refresh(ctx);
    ctx.action.resolve({ outcome: record(ctx)?.deferred ? 'scheduled' : impaired(ctx) ? 'ineffective' : 'effective' });
  });
}

export const xaan = defineCharacter('xaan', '限', {
  team: 'minion', firstNightOrder: 56, order: 56, setup: characterSetupModifiers.xaan,
  hooks: {
    onFirstNight: poison, onNight: poison,
    onDusk: clear, onAbilityLost: clear,
    onStatusChanged: async (ctx, event) => {
      if (event.player.seat === ctx.self.seat || ctx.ability.retentionSources?.includes(event.player.seat)) await refresh(ctx);
    },
    onRoleChanged: async (ctx, { before, after }) => {
      // 悟道者先变成另一名镇民，仍在本批目标内，不能递归发动。
      if (ctx.character(before)?.team !== ctx.character(after)?.team) await refresh(ctx);
    },
    onDawn: async ctx => {
      if (record(ctx)?.deferred) await refresh(ctx, true);
    },
  },
});
