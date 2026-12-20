import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, informationRef, originalChoice, playerRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';

async function compare(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || ctx.ability.active === false || (ctx.state.usesRemaining?.seamstress ?? 1) <= 0) return;
  const candidates = ctx.players.filter(player => player.seat !== ctx.self.seat);
  if (candidates.length < 2) return;
  return ctx.action.run('information', async () => {
    const players = await ctx.choose.players({ prompt: '女裁缝：选择另外两名玩家，或保留本局能力', candidates: candidates.map(playerRef), count: 2, optional: true });
    if (!players) {
      await confirmAction(ctx, { action: 'information', outcome: 'passed', targets: [] });
      ctx.action.resolve({ outcome: 'passed' }); return;
    }
    const [first, second] = players;
    if (players.length !== 2 || !first || !second || first.seat === second.seat || players.some(player => !candidates.some(candidate => candidate.seat === originalChoice(ctx, player).seat))) throw new Error('女裁缝：必须选择两名不同的其他玩家');
    await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, seamstress: 0 }; });
    ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
    if (ctx.ability.active === false || !ctx.self.alive) return;
    const message = (yes: boolean): GameInformation => ({ type: 'sameAlignment', players: [informationRef(originalChoice(ctx, first)), informationRef(originalChoice(ctx, second))], yes });
    await planInformation(ctx, { prompt: '女裁缝：选择两名玩家的阵营是否相同',
      reads: players.map(player => ({ player, reading: 'alignment' })), messages: [message(false), message(true)],
      evaluate: identities => [message(identities.get(first.seat)!.alignment === identities.get(second.seat)!.alignment)],
      consideredSeats: [first.seat, second.seat] });
  });
}
export const seamstress = defineCharacter('seamstress', '女裁缝', { team: 'townsfolk', firstNightOrder: 266, order: 266, hooks: { onFirstNight: compare, onNight: compare } });
