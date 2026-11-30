import type { NightContext, PlayerRef, Team } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { forcedFalseInformation, impaired, informationRef, playerRef } from '../ability/ability.js';
import { characterSetupModifiers } from '../setup-modifiers.js';

interface BalloonistRecord { readonly previousSeat: number }

async function learnPlayer(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('information', async () => {
    const previousSeat = (ctx.state.balloonist as BalloonistRecord | undefined)?.previousSeat;
    const previous = ctx.players.find(player => player.seat === previousSeat);
    const malady = impaired(ctx);
    const forced = forcedFalseInformation(ctx);
    // Compare the marked player's current registration, including role changes and misregistration.
    const previousType: Team | undefined = previous
      ? (await ctx.registration.identity(playerRef(previous), 'role', 'balloonistPrevious')).team : undefined;
    const candidates: PlayerRef[] = [];
    const truthful: PlayerRef[] = [];
    for (const player of ctx.players) {
      // Vortox can always re-use the marked player's already approved registration.
      const currentType = previousType === undefined ? undefined : forced && player.seat === previousSeat ? previousType
        : (await ctx.registration.identity(playerRef(player), 'role', 'balloonistCandidate')).team;
      const different = previousType === undefined || currentType !== previousType;
      if (different) truthful.push(playerRef(player));
      if (previousType === undefined || (forced ? !different : malady || different)) candidates.push(playerRef(player));
    }
    if (!candidates.length) throw new Error('气球驾驶员：没有符合本次信息规则的玩家');
    const [chosen] = await ctx.storyteller.decide({ type: 'choosePlayer',
      prompt: '气球驾驶员：选择本次要告知的玩家', candidates, count: { min: 1, max: 1 } });
    if (!chosen || !candidates.some(player => player.seat === chosen.seat)) throw new Error('气球驾驶员：必须选择本次允许告知的玩家');
    const message = { type: 'balloonistPlayer' as const, player: informationRef(chosen) };
    await ctx.inform(message);
    // A poisoned notification still becomes the comparison point on recovery.
    await ctx.update(draft => { draft.state.balloonist = { previousSeat: chosen.seat } satisfies BalloonistRecord; });
    // The first notification has no comparison and is unrestricted, including under Vortox.
    const falseInformation = forced && previousType !== undefined;
    const reference = truthful.some(player => player.seat === chosen.seat) ? chosen : truthful[0];
    ctx.action.resolve({ outcome: malady || falseInformation ? 'ineffective' : 'effective',
      ...(reference ? { referenceMessage: { type: 'balloonistPlayer' as const, player: informationRef(reference) } } : {}),
      consideredSeats: [...new Set(previous ? [previous.seat, chosen.seat] : [chosen.seat])],
      ...(falseInformation ? { reason: 'vortox' } : malady ? { reason: 'impaired' } : {}) });
  });
}

export const balloonist = defineCharacter('balloonist', '气球驾驶员', {
  team: 'townsfolk', firstNightOrder: 276, order: 276, setup: characterSetupModifiers.balloonist,
  hooks: { onFirstNight: learnPlayer, onNight: learnPlayer,
    onAbilityLost: async ctx => { await ctx.update(draft => { delete draft.state.balloonist; }); } },
});
