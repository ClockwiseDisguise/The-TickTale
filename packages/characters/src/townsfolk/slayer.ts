import type { PluginContext, PublicClaimEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired } from '../ability/ability.js';
import { actualDayUse, knowledgeWindow, publiclyAliveAt } from '../ability/day-knowledge.js';
const ABILITY = 'slayer';
function shotException(ctx: PluginContext, claim: PublicClaimEvent['claim']) {
  if (claim.type !== 'slayer' || impaired(ctx)) return;
  const target = ctx.players.find(player => player.seat === claim.target);
  if (!target?.alive || target.team === 'demon') return;
  return ctx.interactions.previewDeathQualification({ purpose: 'slayer', target });
}
function isSpent(ctx: PluginContext): boolean {
  return (ctx.state.usesRemaining?.[ABILITY] ?? 1) <= 0;
}
async function spend(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => {
    draft.state.usesRemaining = {
      ...draft.state.usesRemaining, [ABILITY]: 0
    };
  });
}
/**
* 只认本人发出的明确猎手声明；一局一次，无论目标是不是恶魔都消耗。目标按
* 登记结果判断 —— 被当成恶魔的陌客会挨枪，被当成好人的间谍不会。
*/
async function shootOnClaim(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat)
    return;
  if (event.claim.type !== 'slayer' || !ctx.self.alive)
    return;
  if (isSpent(ctx))
    return;
  const target = ctx.players.find(player => player.seat === (event.claim.type === 'slayer' ? event.claim.target : -1));
  const guess = target ? { target: { seat: target.seat, alive: target.alive } } : undefined;
  if (!guess)
    return;
  return ctx.action.run('shot', async () => {
    await spend(ctx);
    ctx.action.rule({
      type: 'rule.applied', rule: 'abilityConsumed'
    });
    if (impaired(ctx)) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: guess.target.seat
      });
      return;
    }
    // An independent qualification makes a registration choice immaterial.
    const qualified = target?.team !== 'demon' && ctx.interactions?.qualifiesDeath({ purpose: 'slayer', target: guess.target });
    if (qualified || (await ctx.registration.identity(guess.target, 'team', 'slayerShot')).team === 'demon') {
      const result = await ctx.kill(guess.target);
      ctx.action.resolve({
        outcome: result.actuallyDied.some(p => p.seat === guess.target.seat) ? 'effective' : 'noChange', targetSeat: guess.target.seat
      });
    }
    else {
      ctx.action.resolve({
        outcome: 'noChange', reason: 'notDemon', targetSeat: guess.target.seat
      });
    }
  });
}
/** 猎手：每局一次，白天公开选择一名玩家，如果他是恶魔，他死亡。 */
export const slayer = defineCharacter('slayer', '猎手', {
  team: 'townsfolk',
  dayAbilities: {
    declarations: [{ id: ABILITY, matches: claim => claim.type === 'slayer', allowDead: true,
      stages: ['chat', 'nominations', 'debate'], interrupts: ['debate', 'vote'], quota: { key: ABILITY, limit: 1 },
      validate: (claim, exists) => { if (claim.type !== 'slayer' || !exists(claim.target) || !/^[A-Za-z0-9_-]{1,100}$/.test(claim.intentId)) throw new Error('invalid Slayer declaration'); },
      confirm: async (ctx, claim, status) => { if (claim.type === 'slayer') await confirmAction(ctx,
        { ability: ABILITY, actor: ctx.self.seat, role: ctx.self.role, alive: ctx.self.alive, remaining: status?.remaining ?? 0,
          drunk: ctx.self.status.drunk, poisoned: ctx.self.status.poisoned, target: claim.target }, '确认本次声明并公布结果'); },
      reviewEffect: shotException,
      registrationReview: (ctx, claim, status) => {
        if (claim.type !== 'slayer' || ctx.ability.role !== ABILITY || !status?.eligible || status.remaining <= 0 || impaired(ctx)) return;
        if (shotException(ctx, claim)) return;
        const target = ctx.players.find(player => player.seat === claim.target);
        return target && ctx.preview.identityMayRegister(target) && !target.status.drunk && !target.status.poisoned
          ? {reads: [{player:target, reading:'team', purpose:'slayerShot'}], actionKey:'shot', spend:{ability:ABILITY, remaining:0}} : undefined;
      },
      presentation: claim => claim.type === 'slayer' ? { ability: ABILITY, target: claim.target, intentId: claim.intentId } : undefined,
      resultText: (claim, died) => claim.type === 'slayer' && died ? `座位 ${claim.target} 死亡` : '没有发生任何事', logResolution: true }],
    actual: (ctx, id) => id === ABILITY ? actualDayUse(ctx, ctx.state.usesRemaining?.[ABILITY] ?? 1) : undefined,
    project: view => { const { since, entries } = knowledgeWindow(view); const used = since.some(entry => entry.event.type === 'public.claim'
      && entry.event.seat === view.seat && entry.event.claim.type === 'slayer' && publiclyAliveAt(entries, view.seat, entry));
      return { abilities: [], remaining: used ? 0 : 1 }; },
  },
  hooks: {
    onPublicClaim: shootOnClaim,
  },
});
