import type { GameInformation, NightContext, RegisteredIdentity } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef } from '../ability/ability.js';
import { deliverInformationPlan, registrationOutcomesByQuery } from '../ability/information-plan.js';
import { characterSetupModifiers } from '../setup-modifiers.js';

interface BalloonistRecord { readonly previousSeat: number }
async function learnPlayer(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('information', async () => {
    const previousSeat = (ctx.state.balloonist as BalloonistRecord | undefined)?.previousSeat;
    const previous = ctx.players.find(player => player.seat === previousSeat);
    // Separate purposes preserve the existing current-registration comparison rule.
    const registration = await ctx.registration.prepare([
      ...(previous ? [{ player: previous, reading: 'role' as const, purpose: 'balloonistPrevious' as const }] : []),
      ...(previous ? ctx.players.map(player => ({ player, reading: 'role' as const, purpose: 'balloonistCandidate' as const })) : []),
    ]);
    const messages: GameInformation[] = ctx.players.map(player => ({ type: 'balloonistPlayer', player: informationRef(player) }));
    const evaluate = (identities: ReadonlyMap<string, RegisteredIdentity>) => {
      if (!previous) return { truthful: messages, arbitrary: true };
      const marked = registration.queries.find(query => query.purpose === 'balloonistPrevious')!;
      const previousType = identities.get(marked.id)!.team;
      return messages.filter(message => {
        if (message.type !== 'balloonistPlayer') return false;
        const candidate = registration.queries.find(query => query.targetSeat === message.player.seat && query.purpose === 'balloonistCandidate')!;
        return identities.get(candidate.id)!.team !== previousType;
      });
    };
    const actualResult = evaluate(new Map(registration.queries.map(query => [query.id, query.actual])));
    const actual = Array.isArray(actualResult) ? actualResult[0] : actualResult.truthful[0];
    const message = await deliverInformationPlan(ctx, registration, { prompt: '气球驾驶员：选择本次要告知的玩家', messages,
      outcomes: await registrationOutcomesByQuery(ctx, registration, evaluate, messages[0], identity => identity.team), actual: actual ?? messages[0]!,
      consideredSeats: ctx.players.map(player => player.seat) });
    if (message.type !== 'balloonistPlayer') throw new Error('气球驾驶员：信息类型错误');
    await ctx.update(draft => { draft.state.balloonist = { previousSeat: message.player.seat } satisfies BalloonistRecord; });
  });
}
export const balloonist = defineCharacter('balloonist', '气球驾驶员', {
  team: 'townsfolk', firstNightOrder: 276, order: 276, setup: characterSetupModifiers.balloonist,
  hooks: { onFirstNight: learnPlayer, onNight: learnPlayer,
    onAbilityLost: async ctx => { await ctx.update(draft => { delete draft.state.balloonist; }); } },
});
