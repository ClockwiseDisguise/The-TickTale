import { confirmAction } from '../ability/ability.js';
import type { EffectId, NightContext, PluginContext, StatusChangedEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { scheduleDemonSetup } from './first-night.js';
interface Poisoning {
  readonly effectId: EffectId;
  readonly target: number;
  readonly dueNight: number;
  readonly originActionId: string;
  settling: boolean;
}
interface PukkaRecord {
  poisonings: Poisoning[];
}
function record(ctx: PluginContext): PukkaRecord | undefined {
  return ctx.state.pukka as PukkaRecord | undefined;
}
function impaired(ctx: PluginContext): boolean {
  return ctx.ability.mode === 'simulated' || ctx.self.status.drunk || ctx.self.status.poisoned;
}
/** 选择本身照常发生；只有成功施加的毒才成为将来要结算的记录。 */
async function chooseTarget(ctx: NightContext): Promise<void> {
  return ctx.action.run('poison', async () => {
    const target = await ctx.choose.player({
      prompt: '普卡：选择一名玩家，他中毒；之前中毒的玩家随后死亡并恢复健康',
      candidates: ctx.players,
    });
    ctx.attack.record({ kind: 'attack', targets: [target.seat] });
    await confirmAction(ctx, { action: 'poison', targets: [target.seat], impaired: impaired(ctx), ...ctx.preview.effect(target, 'poisoned') }, { confirmationPolicy: 'routine' });
    if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== 'pukka') {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat
      });
      return;
    }
    let createdEffect!: EffectId;
    await ctx.update(draft => {
      const current = (draft.state.pukka ??= {
        poisonings: []
      }) as PukkaRecord;
      const effectId = createdEffect = draft.effects.create({
        target: target.seat, kind: 'poisoned', key: 'pukka-poison',
      });
      if (draft.effects.get(effectId)?.state === 'active') current.poisonings.push({
        effectId, target: target.seat, dueNight: ctx.nightNumber + 1, settling: false, originActionId: ctx.action.id!,
      });
    });
    ctx.action.resolve({
      outcome: ctx.effects.get(createdEffect)?.state === 'ended' ? 'noChange' : 'scheduled', targetSeat: target.seat
    });
  });
}
/**
* 外部醉毒暂停已经建立的毒，恢复后继续同一个效果。
* 自毒留在自身，不能通过“暂停自己施加的毒”让自己自动健康并反复振荡；
* 自毒造成的能力失效仍暂停其他目标的毒和后续夜间结算。
*/
async function synchronizePoison(ctx: PluginContext, event: StatusChangedEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || !record(ctx))
    return;
  const suspended = impaired(ctx);
  await ctx.update(draft => {
    const current = draft.state.pukka as PukkaRecord | undefined;
    for (const poisoning of current?.poisonings ?? []) {
      if (poisoning.target === ctx.self.seat)
        continue;
      if (suspended) {
        draft.effects.suspend(poisoning.effectId, {
          reason: 'source-impaired'
        });
      }
      else {
        draft.effects.resume(poisoning.effectId, {
          reason: 'source-impaired'
        });
      }
    }
  });
}
async function removeRecord(ctx: PluginContext, effectId: EffectId, end: boolean): Promise<void> {
  await ctx.update(draft => {
    if (end)
      draft.effects.end(effectId);
    const current = draft.state.pukka as PukkaRecord | undefined;
    if (current)
      current.poisonings = current.poisonings.filter(item => item.effectId !== effectId);
  });
}
/** 与唤醒独立：驱魔跳过选择，不跳过旧毒的结算。 */
async function resolvePrevious(ctx: NightContext): Promise<void> {
  const due = (record(ctx)?.poisonings ?? [])
    .filter(item => !item.settling && item.dueNight <= ctx.nightNumber)
    .map(item => item.effectId);
  for (const effectId of due) {
    if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== 'pukka')
      return;
    const poisoning = record(ctx)?.poisonings.find(item => item.effectId === effectId);
    if (!poisoning || poisoning.settling)
      continue;
    const effect = ctx.effects.get(effectId);
    if (!effect || effect.state === 'ended') {
      await removeRecord(ctx, effectId, false);
      continue;
    }
    if (effect.state === 'suspended')
      continue;
    const target = ctx.players.find(player => player.seat === poisoning.target);
    if (!target) throw new Error(`普卡的旧目标座位 ${poisoning.target} 不存在`);

    await confirmAction(ctx, { action: 'settle-poison', targets: [target.seat], impaired: impaired(ctx),
      ...await ctx.preview.death(target, { tags: ['demon-ability'] }), outcome: 'passive-protection-only' }, { confirmationPolicy: 'routine' });
    if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== 'pukka') return;
    if (ctx.effects.get(effectId)?.state !== 'active'
      || !record(ctx)?.poisonings.some(item => item.effectId === effectId && !item.settling)) continue;
    await ctx.update(draft => {
      const current = (draft.state.pukka as PukkaRecord).poisonings
        .find(item => item.effectId === effectId);
      if (current)
        current.settling = true;
    });
    // 死亡触发与连锁完成时毒仍在；保护阻止死亡同样正常返回并结束旧毒。
    // 异常不是一次成功结算，不在 finally 中提前解毒。
    await ctx.action.run('settlePoison', async () => {
      const result = await ctx.kill(target, {
        tags: ['demon-ability'], originActionId: poisoning.originActionId
      });
      await removeRecord(ctx, effectId, true);
      ctx.action.resolve({
        outcome: result.actuallyDied.some(p => p.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat, originActionId: poisoning.originActionId
      });
    }, {
      parentActionId: poisoning.originActionId
    });
  }
}
async function endPoison(ctx: PluginContext): Promise<void> {
  if (!record(ctx))
    return;
  await ctx.update(draft => {
    const current = draft.state.pukka as PukkaRecord;
    const pending = current.poisonings;
    current.poisonings = [];
    for (const poisoning of pending)
      draft.effects.end(poisoning.effectId);
  });
}
export const pukka = defineCharacter('pukka', '普卡', {
  team: 'demon',
  firstNightOrder: 112,
  order: 158,
  hooks: {
    onNightSchedule: scheduleDemonSetup,
    onFirstNight: chooseTarget,
    onNight: chooseTarget,
    onNightResolve: resolvePrevious,
    onStatusChanged: synchronizePoison,
    onAbilityLost: endPoison,
  },
});
