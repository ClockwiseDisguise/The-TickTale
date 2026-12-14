import type { ExecutionEvent, PluginContext, PluginState } from '@ticktale/core';
import { booleanRuling } from '../../ability/storyteller-questions.js';

/** Cannibal food may carry public historical facts, rather than a fresh first-day window. */
export async function cannibalInheritedState(ctx: PluginContext, event: ExecutionEvent, role: string): Promise<PluginState> {
  if (role === 'princess' && event.nominator?.seat === ctx.self.seat) {
    const princess = { firstDay: ctx.clock.dayNumber, nominees: [event.player.seat], executed: true };
    await ctx.gameFlags.set(`interaction.cannibal.princess.${ctx.self.seat}`, princess);
    return { princess };
  }
  if (role === 'juggler') {
    const claims = ctx.history.claims.filter(c => c.seat === event.player.seat && c.day === ctx.clock.dayNumber && c.claim.type === 'roleGuess');
    const guesses = claims.flatMap(c => c.claim.type === 'roleGuess' ? [...c.claim.guesses] : []).slice(0, 5);
    if (!guesses.length) return {};
    const eligible = await ctx.storyteller.decide(booleanRuling(
      `食人族继承杂耍艺人的能力，${event.player.seat}号在自己的首个白天作出了有效猜测吗？`, '猜测有效', '未有效猜测'));
    if (!eligible) return {};
    const result = await ctx.storyteller.decide({ type: 'freeform', prompt: '食人族／杂耍艺人：核对原玩家首日实际猜测及当时登记，裁定正确数量',
      form: { type: 'information', shape: 'number', field: 'count', min: 0, max: guesses.length, targets: guesses.map(g => g.target.seat), editable: true, value: { type: 'jugglerCount', count: 0 } },
      reference: { guesses: guesses.map(g => ({ target: g.target.seat, role: g.role })) },
      schema: { parse(value: unknown) { const count = (value as {count?:unknown} | null)?.count;
        if (!Number.isSafeInteger(count) || typeof count !== 'number' || count < 0 || count > guesses.length) throw new Error('invalid inherited Juggler count');
        return { type: 'jugglerCount' as const, count }; } } });
    const correct = result.count;
    return { juggler: { firstDay: ctx.clock.dayNumber, guesses: guesses.length, correct, learned: false } };
  }
  return {};
}
