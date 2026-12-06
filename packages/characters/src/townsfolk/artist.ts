import type { CharacterPlugin, GameInformation, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { forcedFalseInformation } from '../ability/ability.js';
import { decideSubjectiveInformation, deliverSubjectiveInformation } from '../ability/subjective-information.js';
import { actualDayUse, knowledgeWindow, privateVisitStages } from '../ability/day-knowledge.js';
type PrivateVisitEvent = Parameters<NonNullable<CharacterPlugin['hooks']['onPrivateVisit']>>[1];

async function visit(ctx: PluginContext, event: PrivateVisitEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.request.type !== 'artist' || ctx.clock.phase !== 'day' || !ctx.self.alive || ctx.ability.active === false || (ctx.state.usesRemaining?.artist ?? 1) <= 0) return;
  const question = typeof event.request.question === 'string' ? event.request.question.trim() : '';
  if (!question || question.length > 4096) throw new Error('艺术家：请提出一个不超过4096字的是非问题');
  return ctx.action.run('information', async () => {
    const references: GameInformation[] = (['yes', 'no', 'unknown'] as const).map(answer => ({ type: 'artistAnswer', question, answer }));
    const answer = await decideSubjectiveInformation(ctx, { label: '艺术家',
      prompt: '艺术家：请裁定本次问题的真实答案，并选择实际告知；无法确定参考时选择“我不知道”', references,
      ...(forcedFalseInformation(ctx) ? { messages: references.filter(message => message.type === 'artistAnswer' && message.answer !== 'unknown') } : {}) });
    if (ctx.ability.active === false || !ctx.self.alive) return;
    await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, artist: 0 }; });
    ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
    await deliverSubjectiveInformation(ctx, answer);
  });
}
export const artist = defineCharacter('artist', '艺术家', { team: 'townsfolk', dayAbilities: {
  visits: [{ id: 'artist', matches: request => request.type === 'artist', stages: privateVisitStages,
    validate: request => { if (typeof request.question !== 'string' || !request.question.trim() || request.question.length > 4096) throw new Error('艺术家：请提出一个不超过4096字的是非问题'); } }],
  actual: (ctx, id) => id === 'artist' ? actualDayUse(ctx, ctx.state.usesRemaining?.artist ?? 1) : undefined,
  project: view => { const { since, epoch } = knowledgeWindow(view); return { abilities: [{ role: 'artist', epoch,
    remaining: since.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'artistAnswer') ? 0 : 1 }] }; },
}, hooks: { onPrivateVisit: visit } });
