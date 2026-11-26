import type { NightContext, PluginContext, PublicClaimEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { learnInformation } from '../ability/ability.js';

interface JugglerRecord { firstDay: number; guesses: number; correct: number; learned: boolean }
const record = (ctx: PluginContext) => ctx.state.juggler as JugglerRecord | undefined;
async function initialize(ctx: PluginContext, firstDay: number): Promise<void> {
  if (record(ctx)) return;
  await ctx.update(draft => { draft.state.juggler = { firstDay, guesses: 0, correct: 0, learned: false } satisfies JugglerRecord; });
}
async function guess(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.claim.type !== 'roleGuess' || ctx.clock.phase !== 'day' || !ctx.self.alive || ctx.ability.active === false) return;
  await initialize(ctx, ctx.clock.dayNumber);
  const current = record(ctx)!;
  if (current.firstDay !== ctx.clock.dayNumber || current.learned || current.guesses >= 5) return;
  const guesses = event.claim.guesses.slice(0, 5 - current.guesses);
  let correct = current.correct;
  // Guesses are evaluated when spoken. Daytime drunkenness does not erase the eventual truthful count.
  for (const guess of guesses) {
    if ((await ctx.registration.identity(guess.target, 'role', 'selectedRole')).role === guess.role) correct++;
  }
  await ctx.update(draft => { draft.state.juggler = { ...current, guesses: current.guesses + guesses.length, correct } satisfies JugglerRecord; });
}
async function learn(ctx: NightContext): Promise<void> {
  if (!record(ctx)) { await initialize(ctx, ctx.clock.dayNumber + 1); return; }
  const current = record(ctx)!;
  if (current.learned || current.firstDay !== ctx.clock.dayNumber) return;
  return ctx.action.run('information', async () => {
    await learnInformation(ctx, { type: 'jugglerCount', count: current.correct });
    await ctx.update(draft => { draft.state.juggler = { ...current, learned: true }; });
  });
}
export const juggler = defineCharacter('juggler', '杂耍艺人', { team: 'townsfolk', order: 268, hooks: {
  onDawn: ctx => initialize(ctx, ctx.clock.dayNumber), onPublicClaim: guess, onNight: learn,
  onRevived: async ctx => { await ctx.update(draft => { delete draft.state.juggler; }); },
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.juggler; }); },
} });
