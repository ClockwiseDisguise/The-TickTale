import type { PluginContext, PublicClaim, PublicClaimEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { actualDayUse, knowledgeWindow } from '../ability/day-knowledge.js';

interface AlsaahirRecord {
  readonly day: number;
  /** Global public-claim ordinal fixes the successful declaration's checkpoint. */
  readonly winningClaim?: number;
}

function record(ctx: PluginContext): AlsaahirRecord | undefined {
  const current = ctx.state.alsaahir as AlsaahirRecord | undefined;
  return current?.day === ctx.clock.dayNumber ? current : undefined;
}

function claimsToday(ctx: PluginContext): number {
  return ctx.history.claims.filter(entry => entry.day === ctx.clock.dayNumber && entry.phase === 'day'
    && entry.seat === ctx.self.seat && entry.claim.type === 'teamGuess').length;
}

function validate(claim: PublicClaim, exists: (seat: number) => boolean): void {
  if (claim.type !== 'teamGuess' || !Array.isArray(claim.guesses) || !claim.guesses.length) {
    throw new Error('invalid Alsaahir guesses');
  }
  const seats = new Set<number>();
  for (const guess of claim.guesses) {
    if (!guess || !guess.target || !Number.isSafeInteger(guess.target.seat) || guess.target.seat < 1
      || typeof guess.target.alive !== 'boolean' || !exists(guess.target.seat) || seats.has(guess.target.seat)
      || (guess.team !== 'minion' && guess.team !== 'demon')) throw new Error('invalid Alsaahir guesses');
    seats.add(guess.target.seat);
  }
}

async function guess(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.claim.type !== 'teamGuess' || ctx.clock.phase !== 'day'
    || !ctx.self.alive || !ctx.ability.active || record(ctx) || claimsToday(ctx) > 1) return;
  validate(event.claim, seat => ctx.players.some(player => player.seat === seat));
  await ctx.update(draft => { draft.state.alsaahir = { day: ctx.clock.dayNumber } satisfies AlsaahirRecord; });
  // A drunk, poisoned or simulated guess still spends the day's public opportunity.
  if (impaired(ctx)) return;

  const guesses = new Map(event.claim.guesses.map(value => [value.target.seat, value.team]));
  let matches = true;
  let rosterSize = 0;
  for (const player of ctx.players) {
    const identity = await ctx.registration.identity(player, 'team', 'teamGuess');
    // A registration provider for a dual type must return the Demon classification.
    const team = identity.team === 'demon' ? 'demon' : identity.team === 'minion' ? 'minion' : undefined;
    if (team) {
      rosterSize++;
      if (guesses.get(player.seat) !== team) matches = false;
    }
  }
  if (matches && rosterSize === guesses.size) {
    await ctx.update(draft => {
      draft.state.alsaahir = { day: ctx.clock.dayNumber, winningClaim: ctx.history.claims.length } satisfies AlsaahirRecord;
    });
  }
}

async function clear(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { delete draft.state.alsaahir; });
}

export const alsaahir = defineCharacter('alsaahir', 'Alsaahir', {
  team: 'townsfolk',
  dayAbilities: {
    declarations: [{ id: 'alsaahir', matches: claim => claim.type === 'teamGuess',
      stages: ['chat', 'nominations', 'debate'], interrupts: ['debate'], quota: { key: 'teamGuess', limit: 1 }, validate }],
    actual: (ctx, id) => id === 'alsaahir' ? actualDayUse(ctx, record(ctx) || claimsToday(ctx) > 0 ? 0 : 1) : undefined,
    project: view => {
      const { entries, epoch } = knowledgeWindow(view);
      // Public daily quotas survive identity changes, revival and borrowed-ability epochs.
      const usedToday = entries.some(entry => entry.day === view.day && entry.phase === 'day'
        && entry.event.type === 'public.claim' && entry.event.seat === view.seat && entry.event.claim.type === 'teamGuess');
      const remaining = usedToday ? 0 : 1;
      return { abilities: [{ role: 'alsaahir', epoch, usedToday, remaining }], declarationRemaining: { alsaahir: remaining } };
    },
  },
  hooks: {
    onPublicClaim: guess,
    onRevived: clear,
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await clear(ctx); },
    winClaim: (ctx, event) => {
      const current = record(ctx);
      // Eligibility is frozen when spoken; later impairment cannot undo that success.
      return event.trigger === 'publicClaim' && ctx.clock.phase === 'day' && ctx.ability.mode !== 'simulated'
        && current?.winningClaim !== undefined && current.winningClaim === ctx.history.claims.length
        ? { winner: 'good', reason: 'alsaahir-correct-guess' } : null;
    },
  },
});
