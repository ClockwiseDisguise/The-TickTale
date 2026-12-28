import type { NightContext, PluginContext, PublicClaimEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { adjustableInformation, forcedFalseInformation } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import { actualDayUse, knowledgeWindow, publicDeclarationStages } from '../ability/day-knowledge.js';
import { rememberExecutedJuggler } from '../interactions/cannibal/inheritance-policy.js';

interface JugglerRecord { firstDay: number; guesses: number; correct: number; learned: boolean }
const record = (ctx: PluginContext) => ctx.state.juggler as JugglerRecord | undefined;
async function initialize(ctx: PluginContext, firstDay: number): Promise<void> {
  if (record(ctx)) return;
  await ctx.update(draft => { draft.state.juggler = { firstDay, guesses: 0, correct: 0, learned: false } satisfies JugglerRecord; });
}
async function guess(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.claim.type !== 'roleGuess' || (event.claim.ability !== undefined && event.claim.ability !== 'juggler') || ctx.clock.phase !== 'day' || !ctx.self.alive || ctx.ability.active === false) return;
  await initialize(ctx, ctx.clock.dayNumber);
  const current = record(ctx)!;
  if (current.firstDay !== ctx.clock.dayNumber || current.learned || current.guesses >= 5) return;
  const guesses = event.claim.guesses.slice(0, 5 - current.guesses);
  let correct = current.correct;
  // Guesses are evaluated when spoken. Daytime drunkenness does not erase the eventual truthful count.
  for (const [index, guess] of guesses.entries()) {
    if ((await ctx.registration.identity(guess.target, 'role', 'selectedRole', { comparedRole: guess.role, queryId: `juggler:${current.firstDay}:${current.guesses + index}` })).role === guess.role) correct++;
  }
  await ctx.update(draft => { draft.state.juggler = { ...current, guesses: current.guesses + guesses.length, correct } satisfies JugglerRecord; });
}
async function learn(ctx: NightContext): Promise<void> {
  if (!record(ctx)) { await initialize(ctx, ctx.clock.dayNumber + 1); return; }
  const current = record(ctx)!;
  if (current.learned || current.firstDay !== ctx.clock.dayNumber) return;
  return ctx.action.run('information', async () => {
    const truth = { type: 'jugglerCount', count: current.correct } as const;
    const inherited = ctx.gameFlags.get(`interaction.cannibal.juggler.${ctx.ability.instanceId}`) === true;
    if (inherited && ctx.ability.mode === 'actual' && !adjustableInformation(ctx) && !forcedFalseInformation(ctx)) {
      await ctx.inform(truth);
      ctx.action.resolve({ outcome: 'effective', referenceMessage: truth });
    } else {
      await planInformation(ctx, { prompt: '杂耍艺人：选择本次猜中角色的数量', reads: [],
        evaluate: () => [truth],
        messages: Array.from({ length: 6 }, (_, count) => ({ type: 'jugglerCount', count })) });
    }
    await ctx.update(draft => { draft.state.juggler = { ...current, learned: true }; });
  });
}
export const juggler = defineCharacter('juggler', '杂耍艺人', { team: 'townsfolk', order: 268, dayAbilities: {
  declarations: [{ id: 'juggler', matches: claim => claim.type === 'roleGuess' && (claim.ability === undefined || claim.ability === 'juggler'), stages: publicDeclarationStages,
    quota: { key: 'roleGuess', limit: 5, units: claim => claim.type === 'roleGuess' ? claim.guesses.length : 0 },
    validate: (claim, exists) => { if (claim.type !== 'roleGuess' || !claim.guesses.length || claim.guesses.length > 5 || claim.guesses.some(guess => !exists(guess.target.seat))) throw new Error('invalid Juggler guesses'); } }],
  actual: (ctx, id) => { if (id !== 'juggler') return; const current = record(ctx); return actualDayUse(ctx,
    current && (current.firstDay !== ctx.clock.dayNumber || current.learned) ? 0 : Math.max(0, 5 - (current?.guesses ?? 0))); },
  project: view => { const { origin, since, epoch } = knowledgeWindow(view); const firstDay = origin ? origin.day + (origin.phase === 'night' ? 1 : 0) : 1;
    const used = since.reduce((count, entry) => entry.day === firstDay && entry.event.type === 'public.claim' && entry.event.seat === view.seat && entry.event.claim.type === 'roleGuess'
      && (entry.event.claim.ability === undefined || entry.event.claim.ability === 'juggler') ? count + entry.event.claim.guesses.length : count, 0);
    const remaining = view.day === firstDay ? Math.max(0, 5 - used) : 0;
    return { abilities: [{ role: 'juggler', epoch, firstDay, remaining }], declarationRemaining: { juggler: remaining } }; },
}, hooks: {
  onDawn: ctx => initialize(ctx, ctx.clock.dayNumber), onPublicClaim: guess, onNight: learn,
  onDeath: async (ctx, event) => {
    if (event.phase === 'day' && event.tags.includes('execution')) await rememberExecutedJuggler(ctx, record(ctx));
  },
  onRevived: async ctx => { await ctx.update(draft => { delete draft.state.juggler; }); },
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.juggler; }); },
} });
