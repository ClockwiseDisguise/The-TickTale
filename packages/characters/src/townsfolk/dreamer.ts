import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef, originalChoice, playerRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';

async function dream(ctx: NightContext): Promise<void> {
  const candidates = ctx.players.filter(player => player.seat !== ctx.self.seat && player.team !== 'traveler');
  if (!candidates.length) return;
  return ctx.action.run('information', async () => {
    const target = await ctx.choose.player({ prompt: '筑梦师：选择除自己和旅行者外的一名玩家', candidates: candidates.map(playerRef) });
    if (!candidates.some(candidate => candidate.seat === originalChoice(ctx, target).seat)) throw new Error('筑梦师：目标不是合法玩家');
    const goodRoles = ctx.scriptRoles.filter(role => role.team === 'townsfolk' || role.team === 'outsider').map(role => role.id);
    const evilRoles = ctx.scriptRoles.filter(role => role.team === 'minion' || role.team === 'demon').map(role => role.id);
    const messages: GameInformation[] = goodRoles.flatMap(goodRole => evilRoles.map(evilRole => ({ type: 'dreamerRoles', player: informationRef(originalChoice(ctx, target)), goodRole, evilRole })));
    await planInformation(ctx, { prompt: '筑梦师：选择告知的一善一恶角色',
      reads: [{ player: target, reading: 'role', purpose: 'selectedRole' }], messages,
      evaluate: identities => messages.filter(message => message.type === 'dreamerRoles' && (message.goodRole === identities.get(target.seat)!.role || message.evilRole === identities.get(target.seat)!.role)),
      consideredSeats: [target.seat] });
  });
}

export const dreamer = defineCharacter('dreamer', '筑梦师', { team: 'townsfolk', firstNightOrder: 258, order: 258, hooks: { onFirstNight: dream, onNight: dream } });
