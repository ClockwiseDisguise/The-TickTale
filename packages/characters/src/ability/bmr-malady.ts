import type { EffectId, PlayerRef, PluginContext, StatusChangedEvent } from '@ticktale/core';
import { impaired, playerRef } from './ability.js';

export interface BmrMaladyRecord {
  readonly target: number;
  readonly effectId: EffectId;
}

/** 只由说书人指定醉酒承担者，候选和答案都沿用宿主选人校验。 */
export async function chooseBmrDrunk(ctx: PluginContext, candidates: readonly PlayerRef[], prompt: string): Promise<PlayerRef> {
  const [target] = await ctx.storyteller.decide({
    type: 'choosePlayer', choiceContext: '指定醉酒者', prompt, candidates: candidates.map(playerRef), count: { min: 1, max: 1 },
  });
  if (!target) throw new Error('说书人必须指定一名醉酒玩家');
  return target;
}

/** 对外效果随来源醉毒暂停；自身醉酒作为锚，不能暂停后令自身自动恢复。 */
export async function synchronizeBmrMalady(ctx: PluginContext, event: StatusChangedEvent, record: BmrMaladyRecord | undefined): Promise<void> {
  if (!record || event.player.seat !== ctx.self.seat || record.target === ctx.self.seat) return;
  await setSuspended(ctx, record, impaired(ctx));
}

/** 自毒或毒到保留自己能力的来源时，不能因这份毒而反复暂停、恢复。 */
export async function synchronizeMinionPoison(ctx: PluginContext, record: BmrMaladyRecord | undefined): Promise<void> {
  if (!record) return;
  const lost = !ctx.ability.active && !ctx.ability.retentionSources?.includes(record.target);
  await setSuspended(ctx, record, lost || (record.target !== ctx.self.seat && impaired(ctx)));
}

async function setSuspended(ctx: PluginContext, record: BmrMaladyRecord, disabled: boolean): Promise<void> {
  const effect = ctx.effects.get(record.effectId);
  if (!effect || effect.state === 'ended') return;
  const suspended = effect.suspensions.some(reason => reason.by === ctx.ability.instanceId && reason.reason === 'source-impaired');
  if (disabled === suspended) return;
  await ctx.update(draft => {
    if (disabled) draft.effects.suspend(record.effectId, { reason: 'source-impaired' });
    else draft.effects.resume(record.effectId, { reason: 'source-impaired' });
  });
}

/** 到期或来源死亡、换角时只结束自己建立的那一个效果。 */
export async function clearBmrMalady(ctx: PluginContext, stateKey: string): Promise<void> {
  const record = ctx.state[stateKey] as BmrMaladyRecord | undefined;
  if (!record) return;
  await ctx.update(draft => {
    draft.effects.end(record.effectId);
    delete draft.state[stateKey];
  });
}
