import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { adjacentTownsfolk, sourceActive } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';
import { scheduleDemonSetup } from './first-night.js';

interface RetainedRecord { readonly minion: number; readonly direction: 1 | -1; readonly poison?: BmrMaladyRecord }
const records = (ctx: PluginContext) => (ctx.state.vigormortis as readonly RetainedRecord[] | undefined) ?? [];

async function clear(ctx: PluginContext, sourceDied = false): Promise<void> {
  const previous = records(ctx);
  const preserved = sourceDied ? previous.filter(record => ctx.interactions.retention({ seat: record.minion, alive: false }).persistAfterSourceDeath) : [];
  await ctx.update(draft => {
    for (const record of previous) if (record.poison) draft.effects.end(record.poison.effectId);
    if (preserved.length) draft.state.vigormortis = preserved.map(record => ({ minion: record.minion, direction: record.direction } satisfies RetainedRecord));
    else delete draft.state.vigormortis;
  });
  for (const record of previous) if (!preserved.includes(record)) await ctx.releaseRetainedAbility({ seat: record.minion, alive: false });
}

async function refresh(ctx: PluginContext): Promise<void> {
  const previous = records(ctx);
  const retained = previous.filter(record => ctx.players.find(player => player.seat === record.minion)?.team === 'minion');
  await ctx.update(draft => {
    for (const record of previous) if (!retained.includes(record) && record.poison) draft.effects.end(record.poison.effectId);
    draft.state.vigormortis = retained.map(record => {
      // 相克让已死主谋继续行动，不让已死亡骨魔继续向邻近镇民施毒。
      if (!sourceActive(ctx)) {
        if (record.poison) draft.effects.end(record.poison.effectId);
        return { minion: record.minion, direction: record.direction } satisfies RetainedRecord;
      }
      const target = adjacentTownsfolk(ctx, record.minion, record.direction);
      if (target?.seat === record.poison?.target && record.poison && draft.effects.get(record.poison.effectId)?.state !== 'ended') return record;
      if (record.poison) draft.effects.end(record.poison.effectId);
      if (!target) return { minion: record.minion, direction: record.direction } satisfies RetainedRecord;
      const effectId = draft.effects.create({ target, kind: 'poisoned', key: `vigormortis-${record.minion}` });
      if (impaired(ctx)) draft.effects.suspend(effectId, { reason: 'source-impaired' });
      return { minion: record.minion, direction: record.direction, poison: { target: target.seat, effectId } } satisfies RetainedRecord;
    });
  });
  for (const record of previous) if (!retained.includes(record)) await ctx.releaseRetainedAbility({ seat: record.minion, alive: false });
}

async function attack(ctx: NightContext): Promise<void> {
  if (!sourceActive(ctx)) return;
  await ctx.action.run('kill', async () => {
    const target = await ctx.choose.player({ prompt: '亡骨魔：选择一名玩家，他死亡；被你杀死的爪牙保留能力', candidates: ctx.players.map(playerRef) });
    ctx.attack.record({ kind: 'attack', targets: [target.seat] });
    await confirmAction(ctx, { action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target, { tags: ['demon-ability'] }), outcome: 'passive-protection-only' }, { confirmationPolicy: 'routine' });
    if (!sourceActive(ctx) || impaired(ctx)) { ctx.action.resolve({ outcome: 'ineffective', targetSeat: target.seat }); return; }
    const minion = ctx.players.find(player => player.seat === target.seat);
    const canRetain = minion?.alive && minion.team === 'minion';
    if (canRetain) await ctx.retainAbility(target, ['minion'], ctx.interactions.retention(target));
    const result = await ctx.kill(target, { tags: ['demon-ability'] });
    const died = result.actuallyDied.some(player => player.seat === target.seat);
    if (canRetain && !died) await ctx.releaseRetainedAbility(target);
    if (canRetain && died && sourceActive(ctx) && !records(ctx).some(record => record.minion === target.seat)) {
      const clockwise = adjacentTownsfolk(ctx, target.seat, 1);
      const counterclockwise = adjacentTownsfolk(ctx, target.seat, -1);
      const candidates = [clockwise, counterclockwise].filter((value): value is NonNullable<typeof value> => value !== undefined).filter((value, index, all) => all.findIndex(other => other.seat === value.seat) === index);
      const [poisoned] = candidates.length ? await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '亡骨魔：选择被杀爪牙两侧邻近的镇民之一中毒', candidates, count: { min: 1, max: 1 } }) : [];
      if (sourceActive(ctx)) {
        await ctx.update(draft => {
          const direction = poisoned?.seat === counterclockwise?.seat && poisoned?.seat !== clockwise?.seat ? -1 : 1;
          const poison = poisoned ? { target: poisoned.seat, effectId: draft.effects.create({ target: poisoned, kind: 'poisoned', key: `vigormortis-${target.seat}` }) } satisfies BmrMaladyRecord : undefined;
          if (poison && impaired(ctx)) draft.effects.suspend(poison.effectId, { reason: 'source-impaired' });
          draft.state.vigormortis = [...records(ctx), { minion: target.seat, direction, ...(poison ? { poison } : {}) } satisfies RetainedRecord];
        });
      }
    }
    ctx.action.resolve({ outcome: died ? 'effective' : 'noChange', targetSeat: target.seat });
  });
}

export const vigormortis = defineCharacter('vigormortis', '亡骨魔', {
  team: 'demon', order: 170, setup: { outsiderDelta: -1 },
  hooks: {
    onNight: attack,
    onNightSchedule: scheduleDemonSetup,
    onAbilityLost: (ctx, event) => clear(ctx, event.reason === 'death'),
    onRoleChanged: refresh,
    onStatusChanged: async (ctx, event) => { for (const record of records(ctx)) if (record.poison) await synchronizeBmrMalady(ctx, event, record.poison); },
  },
});
