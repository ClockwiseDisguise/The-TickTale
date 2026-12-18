import type { ExecutionEvent, PluginContext, PluginState } from '@ticktale/core';
import { booleanRuling } from '../../ability/storyteller-questions.js';
import { informationSchema } from '../../validation/fake-info.js';

interface JugglerRecord { firstDay: number; guesses: number; correct: number; learned: boolean }
const executionKey = (seat: number) => `interaction.cannibal.executedJuggler.${seat}`;

/** Freeze the result before death reactions can replace the Juggler or a guessed character. */
export async function rememberExecutedJuggler(ctx: PluginContext, current?: JugglerRecord): Promise<void> {
  if (ctx.ability.mode !== 'actual' || ctx.self.role !== 'juggler' || ctx.ability.instanceId !== ctx.abilityInstanceIdFor(ctx.self)) return;
  // Missing state is not a verified zero. Older games may still contain public guesses.
  if (!current) return;
  const day = ctx.clock.dayNumber;
  const valid = current.firstDay === day && !current.learned && current.guesses > 0;
  await ctx.gameFlags.set(executionKey(ctx.self.seat), { day, guesses: valid ? current.guesses : 0, correct: valid ? current.correct : 0 });
}

/** Cannibal food may carry public historical facts, rather than a fresh first-day window. */
export async function cannibalInheritedState(ctx: PluginContext, event: ExecutionEvent, role: string, simulatedFood = false): Promise<PluginState> {
  if (role === 'princess' && event.nominator?.seat === ctx.self.seat) {
    const princess = { firstDay: ctx.clock.dayNumber, nominees: [event.player.seat], executed: true };
    await ctx.gameFlags.set(`interaction.cannibal.princess.${ctx.self.seat}`, princess);
    return { princess };
  }
  if (role === 'juggler' && !simulatedFood && event.died && event.deceasedIdentity?.role === 'juggler' && ctx.self.alive) {
    const firstDay = ctx.clock.dayNumber;
    const saved = ctx.gameFlags.get(executionKey(event.player.seat)) as { day: number; guesses: number; correct: number } | undefined;
    const inherited = (guesses = 0, correct = 0) => ({ juggler: { firstDay, guesses, correct, learned: guesses === 0 } });
    if (saved?.day === firstDay) return inherited(saved.guesses, saved.correct);
    // Older games may only have the declarations. Do not re-register targets using their current roles.
    const claims = ctx.history.claims.filter(c => c.seat === event.player.seat && c.day === firstDay && c.phase === 'day'
      && c.claim.type === 'roleGuess' && (!c.claim.ability || c.claim.ability === 'juggler'));
    const guesses = claims.flatMap(c => c.claim.type === 'roleGuess' ? [...c.claim.guesses] : []).slice(0, 5);
    if (!guesses.length) return inherited();
    const eligible = await ctx.storyteller.decide(booleanRuling(
      `食人族继承杂耍艺人的能力，${event.player.seat}号在自己的首个白天作出了有效猜测吗？`, '猜测有效', '未有效猜测'));
    if (!eligible) return inherited();
    const form = { type: 'information', shape: 'number', field: 'count', min: 0, max: guesses.length, targets: guesses.map(g => g.target.seat),
      editable: true, value: { type: 'jugglerCount', count: 0 } } as const;
    const result = await ctx.storyteller.decide({ type: 'freeform', prompt: `按猜测时的身份判断，${event.player.seat}号猜对了几次？`,
      form, schema: informationSchema(form), reference: { reason: 'inheritedJuggler', sourceSeat: event.player.seat,
        guesses: guesses.map(g => ({ target: g.target.seat, role: g.role })) } });
    if (result.type !== 'jugglerCount') throw new Error('请核定杂耍艺人猜对的次数');
    return inherited(guesses.length, result.count);
  }
  return {};
}
