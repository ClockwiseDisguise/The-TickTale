import type { CharacterPlugin, GameInformation, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { forcedFalseInformation, impaired, learnInformation } from '../ability/ability.js';
import { validateFakeInfo } from '../validation/fake-info.js';
import { actualDayUse, knowledgeWindow, privateVisitStages } from '../ability/day-knowledge.js';
type PrivateVisitEvent = Parameters<NonNullable<CharacterPlugin['hooks']['onPrivateVisit']>>[1];

async function visit(ctx: PluginContext, event: PrivateVisitEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.request.type !== 'artist' || ctx.clock.phase !== 'day' || !ctx.self.alive || ctx.ability.active === false || (ctx.state.usesRemaining?.artist ?? 1) <= 0) return;
  const question = typeof event.request.question === 'string' ? event.request.question.trim() : '';
  if (!question || question.length > 4096) throw new Error('艺术家：请提出一个不超过4096字的是非问题');
  return ctx.action.run('information', async () => {
    const schema = { parse(value: unknown): Extract<GameInformation, { type: 'artistAnswer' }> {
      const answer = validateFakeInfo(value);
      if (answer.type !== 'artistAnswer' || answer.question !== question) throw new Error('艺术家：必须回答本次私下提出的问题');
      return answer;
    } };
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: '艺术家：裁定这个是非问题的真实答案；无法确定时选择“我不知道”',
      form: { type: 'artistInformation', question, answers: ['yes', 'no', 'unknown'] }, schema });
    const truth = schema.parse(answer);
    if (ctx.ability.active === false || !ctx.self.alive) return;
    await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, artist: 0 }; });
    ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
    if (forcedFalseInformation(ctx)) { await learnInformation(ctx, truth); return; }
    if (impaired(ctx)) {
      const actual = await ctx.storyteller.decide({ type: 'freeform', prompt: '艺术家醉酒或中毒：选择实际告知的答案（可保留真实答案）', form: { type: 'artistInformation', question, answers: ['yes', 'no', 'unknown'] }, schema, reference: { reason: 'malady', truth } });
      await ctx.inform(schema.parse(actual));
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', referenceMessage: truth });
      return;
    }
    await ctx.inform(truth); ctx.action.resolve({ outcome: 'effective', referenceMessage: truth });
  });
}
export const artist = defineCharacter('artist', '艺术家', { team: 'townsfolk', dayAbilities: {
  visits: [{ id: 'artist', matches: request => request.type === 'artist', stages: privateVisitStages,
    validate: request => { if (typeof request.question !== 'string' || !request.question.trim() || request.question.length > 4096) throw new Error('艺术家：请提出一个不超过4096字的是非问题'); } }],
  actual: (ctx, id) => id === 'artist' ? actualDayUse(ctx, ctx.state.usesRemaining?.artist ?? 1) : undefined,
  project: view => { const { since, epoch } = knowledgeWindow(view); return { abilities: [{ role: 'artist', epoch,
    remaining: since.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'artistAnswer') ? 0 : 1 }] }; },
}, hooks: { onPrivateVisit: visit } });
