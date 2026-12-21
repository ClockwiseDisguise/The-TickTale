import type { DeathEvent, NightContext, PluginContext, PublicClaimEvent } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { deathDeclarationStages } from '../ability/day-knowledge.js';

interface MoonchildRecord {
  /** 选择窗口已开放（白天死亡当场开放，夜间死亡留到死后的第一个黎明）。 */
  readonly offered?: true;
  /** 选择已落定；`targetSeat` 只在目标善良时记录。 */
  readonly resolved?: true;
  readonly targetSeat?: number;
}

function moonchildRecord(ctx: PluginContext): MoonchildRecord | undefined {
  return ctx.state.moonchild as MoonchildRecord | undefined;
}

async function writeRecord(ctx: PluginContext, record: MoonchildRecord | undefined): Promise<void> {
  await ctx.update(draft => {
    if (record) draft.state.moonchild = record;
    else delete draft.state.moonchild;
  });
}

async function deathKill(ctx: PluginContext, targetSeat: number): Promise<void> {
  const target = ctx.players.find(player => player.seat === targetSeat);
  if (!target?.alive) {
    ctx.action.resolve({
      outcome: 'noChange', targetSeat
    });
    return;
  }
  const result = await ctx.kill(target);
  ctx.action.resolve({
    outcome: result.actuallyDied.some(player => player.seat === targetSeat) ? 'effective' : 'noChange',
    targetSeat,
  });
}

/** 只开放入口，不等待答案：玩家在白天通过公开声明页公开选择。 */
async function openChoice(ctx: PluginContext): Promise<void> {
  const record = moonchildRecord(ctx);
  if (!record || record.offered || record.resolved) return;
  await writeRecord(ctx, { offered: true });
}

/** 本人声明与说书人代选按同一次阵营登记决定是否安排当晚死亡。 */
async function resolveChoice(ctx: PluginContext, seat: number): Promise<'scheduled' | 'noChange' | undefined> {
  const record = moonchildRecord(ctx);
  if (!record?.offered || record.resolved) return;
  const target = ctx.players.find(player => player.seat === seat);
  if (!target?.alive) return;
  const good = (await ctx.registration.identity(target, 'alignment')).alignment === 'good';
  const current = moonchildRecord(ctx);
  if (!current?.offered || current.resolved) return;
  await writeRecord(ctx, {
    offered: true,
    resolved: true,
    ...(good ? { targetSeat: target.seat } : {}),
  });
  return good ? 'scheduled' : 'noChange';
}

async function chooseOnClaim(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.claim.type !== 'moonchild') return;
  await resolveChoice(ctx, event.claim.target);
}

/**
 * 死亡时只记账；白天死亡当场开放选择，夜间死亡留到死后的第一个黎明。
 */
async function recordDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  await writeRecord(ctx, undefined);
  if (impaired(ctx)) return;
  await writeRecord(ctx, {});
  if (event.phase === 'day') await openChoice(ctx);
}

/** 夜间死亡后的第一个黎明：把待选择打开。 */
async function offerOnDawn(ctx: PluginContext): Promise<void> {
  const record = moonchildRecord(ctx);
  if (!record || record.offered || record.resolved) return;
  await openChoice(ctx);
}

/** 黄昏仍无有效声明时只让说书人代选，不补发玩家的公开声明。 */
async function chooseAtDusk(ctx: PluginContext): Promise<void> {
  const record = moonchildRecord(ctx);
  if (!record?.offered || record.resolved) return;
  const candidates = ctx.players.filter(player => player.alive).map(playerRef);
  if (!candidates.length) return writeRecord(ctx, undefined);
  return ctx.action.run('proxyChoice', async () => {
    const [target] = await ctx.storyteller.decide({
      type: 'choosePlayer',
      prompt: '月之子今天未完成公开选择，请代选一名存活玩家。若目标视为善良，今晚将结算其死亡。',
      candidates, count: { min: 1, max: 1 },
    });
    if (!target) return;
    const outcome = await resolveChoice(ctx, target.seat);
    if (outcome) ctx.action.resolve({ outcome, targetSeat: target.seat });
  });
}

/** 选择落定后的夜晚 218 时段结算；没有待结算的刀时保持空唤醒。 */
async function killPending(ctx: NightContext): Promise<void> {
  const record = moonchildRecord(ctx);
  if (!record?.resolved) return;
  const targetSeat = record.targetSeat;
  if (targetSeat === undefined || !ctx.players.some(player => player.seat === targetSeat && player.alive)) { await writeRecord(ctx, undefined); return; }
  return ctx.action.run('deathKill', async () => {
    await confirmAction(ctx, {action: 'kill', targets: [targetSeat], ...await ctx.preview.death({seat:targetSeat,alive:true})});
    if (moonchildRecord(ctx)?.targetSeat !== targetSeat) return;
    await writeRecord(ctx, undefined);
    await deathKill(ctx, targetSeat);
  });
}

/** 月之子：当你得知自己死亡时，公开选择一名存活玩家；夜间死亡则留到死后的第一个白天。 */
export const moonchild = defineCharacter('moonchild', '月之子', {
  team: 'outsider',
  order: 218,
  actsWhileDead: true,
  dayAbilities: {
    declarations: [{ id: 'moonchild', matches: claim => claim.type === 'moonchild', allowDead: true,
      stages: deathDeclarationStages, quota: { key: 'moonchild', limit: 1 },
      validate: (claim, exists) => { if (claim.type !== 'moonchild' || !exists(claim.target) || !/^[A-Za-z0-9_-]{1,100}$/.test(claim.intentId)) throw new Error('invalid Moonchild declaration'); },
      registrationReview: (ctx, claim, status) => {
        if (ctx.ability.role !== 'moonchild' || !status?.eligible || claim.type !== 'moonchild') return;
        const target = ctx.players.find(player => player.seat === claim.target && player.alive);
        return target && ctx.preview.identityMayRegister(target) && !target.status.drunk && !target.status.poisoned
          ? {reads:[{player:target, reading:'alignment'}]} : undefined;
      },
      presentation: claim => claim.type === 'moonchild' ? { ability: 'moonchild', target: claim.target, intentId: claim.intentId } : undefined,
      resultText: claim => claim.type === 'moonchild' ? `已公开选择座位 ${claim.target}` : '' }],
    actual: (ctx, id) => { if (id !== 'moonchild') return; const current = moonchildRecord(ctx);
      const remaining = current?.resolved ? 0 : 1; return { remaining, eligible: !!current?.offered && !current.resolved }; },
  },
  hooks: {
    onDeath: recordDeath,
    onDeathRevealed: recordDeath,
    onDawn: offerOnDawn,
    onDusk: chooseAtDusk,
    onNight: killPending,
    onPublicClaim: chooseOnClaim,
    onAbilityLost: async (ctx, event) => {
      // 死亡不清掉待结算的刀；只有换角色才让旧能力失效。
      if (event.reason !== 'roleChange')
        return;
      if (!moonchildRecord(ctx))
        return;
      await writeRecord(ctx, undefined);
    },
  },
});
