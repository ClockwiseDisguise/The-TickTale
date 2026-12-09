import type { EffectId, NightContext, PluginContext, PublicClaimEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { maintainDamselPoison } from '../interactions/damsel/poison.js';

async function introduce(ctx: NightContext): Promise<void> {
  await maintainDamselPoison(ctx);
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.damselIntroduced) return;
  const minions = ctx.players.filter(p => p.team === 'minion');
  if (minions.length) await confirmAction(ctx, { action: 'introduceDamsel', targets: minions.map(player => player.seat), impaired: impaired(ctx) });
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.damselIntroduced) return;
  await ctx.update(d => { d.state.damselIntroduced = true; });
  if (impaired(ctx)) return;
  for (const minion of ctx.players.filter(p => p.team === 'minion')) {
    await ctx.informPlayer(playerRef(minion), { type: 'roleInPlay', role: 'damsel' });
  }
}
async function guess(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.claim.type !== 'roleGuess' || event.claim.ability !== 'damsel' || event.claim.guesses.length !== 1
    || event.claim.guesses[0]!.role !== 'damsel' || ctx.clock.phase !== 'day') return;
  await maintainDamselPoison(ctx);
  if (!ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
  const actor = ctx.players.find(p => p.seat === event.player.seat);
  if (actor?.team !== 'minion') return;
  // All Damsel bindings see one committed public claim. Claim position is shared
  // across those bindings, while a subsequent declaration has a new position.
  const claimKey = JSON.stringify([ctx.clock.dayNumber, ctx.history.claims.length, event.player.seat, event.claim.guesses[0]!.target.seat]);
  if (ctx.gameFlags.get('damselGuessSpent') === true && ctx.gameFlags.get('damselAcceptedClaim') !== claimKey) return;
  await ctx.action.run('guess', async () => {
    if (ctx.gameFlags.get('damselGuessSpent') !== true) {
      await ctx.gameFlags.set('damselAcceptedClaim', claimKey);
      await ctx.gameFlags.set('damselGuessSpent', true);
    }
    const hit = event.claim.type === 'roleGuess' && event.claim.guesses[0]!.target.seat === ctx.self.seat;
    if (hit) await ctx.update(d => { d.state.damselGuessed = true; });
    ctx.action.resolve({ outcome: hit ? 'effective' : 'noChange', targetSeat: event.claim.type === 'roleGuess' ? event.claim.guesses[0]!.target.seat : undefined });
  });
}
export const damsel = defineCharacter('damsel', '落难少女', { team: 'outsider', firstNightOrder: 24,
  dayAbilities: { declarations: [{ id: 'damsel', matches: claim => claim.type === 'roleGuess' && claim.ability === 'damsel', allowDead: true,
    stages: ['chat', 'nominations', 'debate'], interrupts: ['debate', 'vote'], quota: { key: 'damselGuess', limit: 1 },
    validate: (claim, exists) => { if (claim.type !== 'roleGuess' || claim.guesses.length !== 1 || claim.guesses[0]!.role !== 'damsel' || !exists(claim.guesses[0]!.target.seat)) throw new Error('落难少女：必须公开猜测一名玩家'); },
  }] },
  hooks: {
    onSetup: maintainDamselPoison,
    onFirstNight: introduce,
    onNightSchedule: view => view.state.damselIntroduced ? [] : [{ order: 24, action: introduce }],
    onPublicClaim: guess,
    onRoleChanged: maintainDamselPoison,
    onRevived: async ctx => { await ctx.update(d => { delete d.state.damselIntroduced; }); await maintainDamselPoison(ctx); },
    onAbilityLost: async (ctx, event) => {
      if (event.reason !== 'roleChange') return;
      await ctx.update(d => {
        if (d.state.damselPoisonEffect) d.effects.end(d.state.damselPoisonEffect as EffectId);
        delete d.state.damselPoisonEffect;
        delete d.state.damselIntroduced; delete d.state.damselGuessed;
      });
    },
    winClaim: ctx => ctx.state.damselGuessed === true && ctx.ability.mode === 'actual'
      ? { winner: ctx.self.alignment === 'good' ? 'evil' : 'good', reason: 'damsel-guessed' } : null,
  },
});
