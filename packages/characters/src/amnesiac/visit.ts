import { publicRoleDescription } from '@ticktale/content/roles';
import type { CharacterDayAbilities, CharacterHooks, DayPrivateVisitRequest, GameInformation } from '@ticktale/core';
import { actualDayUse, knowledgeWindow, privateVisitStages } from '../ability/day-knowledge.js';
import { decideSubjectiveInformation, deliverSubjectiveInformation } from '../ability/subjective-information.js';

function guess(request: DayPrivateVisitRequest): string {
  if (typeof request.question !== 'string' || !request.question.trim() || request.question.length > 4096) {
    throw new Error('失忆者：请填写不超过4096字的能力猜测');
  }
  return request.question.trim();
}

export const amnesiacVisits: CharacterDayAbilities = {
  visits: [{ id: 'amnesiac', matches: request => request.type === 'amnesiac', stages: privateVisitStages, validate: guess }],
  actual: (ctx, id) => id === 'amnesiac' ? actualDayUse(ctx, ctx.state.amnesiacDay === ctx.clock.dayNumber ? 0 : 1) : undefined,
  project(view) {
    const { since, epoch } = knowledgeWindow(view);
    const usedToday = since.some(({ day, event }) => day === view.day && event.type === 'information.received'
      && event.recipientSeat === view.seat && event.actualMessage.type === 'amnesiacFeedback');
    return { abilities: [{ role: 'amnesiac', epoch, remaining: usedToday ? 0 : 1, usedToday }] };
  },
};

export const amnesiacVisit: NonNullable<CharacterHooks['onPrivateVisit']> = async (ctx, event) => {
  if (event.player.seat !== ctx.self.seat || event.request.type !== 'amnesiac' || ctx.clock.phase !== 'day'
    || !ctx.self.alive || !ctx.ability.active || ctx.state.amnesiacDay === ctx.clock.dayNumber) return;
  const question = guess(event.request);
  return ctx.action.run('information', async () => {
    // Only the storyteller's reference carries the assigned ability. The answer
    // must exactly match a candidate built from the player's own words.
    const assigned = ctx.state.amnesiac;
    const role = assigned && typeof assigned === 'object' && 'role' in assigned && typeof assigned.role === 'string'
      ? assigned.role : undefined;
    const ability = role ? publicRoleDescription(role) : undefined;
    const references: GameInformation[] = (['cold', 'warm', 'hot', 'correct'] as const)
      .map(feedback => ({ type: 'amnesiacFeedback', question, feedback }));
    const answer = await decideSubjectiveInformation(ctx, {
      label: '失忆者', references,
      prompt: '请判断失忆者的猜测与实际能力有多接近。冰冷表示相去甚远，温暖表示方向部分正确，火热表示非常接近，猜中表示准确猜出。只给出反馈，不揭示实际能力。',
      ...(role ? { referenceContext: { amnesiacRole: role, amnesiacAbility: ability?.text ?? '' } } : {}),
    });
    if (!ctx.ability.active || !ctx.self.alive) return;
    await ctx.update(draft => { draft.state.amnesiacDay = ctx.clock.dayNumber; });
    await deliverSubjectiveInformation(ctx, answer);
  });
};
