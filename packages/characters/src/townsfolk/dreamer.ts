import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { forcedFalseInformation, impaired, informationRef, playerRef } from '../ability/ability.js';
import { validateFakeInfo } from '../validation/fake-info.js';

async function dream(ctx: NightContext): Promise<void> {
  const candidates = ctx.players.filter(player => player.seat !== ctx.self.seat && player.team !== 'traveler');
  if (!candidates.length) return;
  return ctx.action.run('information', async () => {
    const target = await ctx.choose.player({ prompt: '筑梦师：选择除自己和旅行者外的一名玩家', candidates: candidates.map(playerRef) });
    if (!candidates.some(candidate => candidate.seat === target.seat)) throw new Error('筑梦师：目标不是合法玩家');
    const seen = await ctx.registration.identity(target, 'role', 'selectedRole');
    const goodRoles = ctx.scriptRoles.filter(role => role.team === 'townsfolk' || role.team === 'outsider').map(role => role.id);
    const evilRoles = ctx.scriptRoles.filter(role => role.team === 'minion' || role.team === 'demon').map(role => role.id);
    const allPairs = goodRoles.flatMap(goodRole => evilRoles.map(evilRole => ({ goodRole, evilRole })));
    const truePairs = allPairs.filter(pair => pair.goodRole === seen.role || pair.evilRole === seen.role);
    const forced = forcedFalseInformation(ctx);
    const pairs = forced ? allPairs.filter(pair => pair.goodRole !== seen.role && pair.evilRole !== seen.role)
      : impaired(ctx) ? allPairs : truePairs;
    if (!pairs.length || !truePairs[0]) throw new Error('筑梦师：剧本没有符合阵营与角色约束的信息');
    const truth: GameInformation = { type: 'dreamerRoles', player: informationRef(target), ...truePairs[0] };
    const schema = { parse(value: unknown): GameInformation {
      const message = validateFakeInfo(value);
      if (message.type !== 'dreamerRoles' || message.player.seat !== target.seat || !pairs.some(pair => pair.goodRole === message.goodRole && pair.evilRole === message.evilRole)) throw new Error('筑梦师：信息必须包含合法的一善一恶角色组合');
      return message;
    } };
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: forced ? '筑梦师：涡流要求两个角色都不是目标角色' : '筑梦师：选择告知的一善一恶角色',
      form: { type: 'dreamerInformation', targetSeat: target.seat, goodRoles, evilRoles, pairs }, schema,
      reference: { reason: forced ? 'vortox' : impaired(ctx) ? 'malady' : 'information', truth } });
    await ctx.inform(schema.parse(answer));
    ctx.action.resolve({ outcome: forced || impaired(ctx) ? 'ineffective' : 'effective', referenceMessage: truth, consideredSeats: [target.seat], ...(forced ? { reason: 'vortox' } : impaired(ctx) ? { reason: 'impaired' } : {}) });
  });
}

export const dreamer = defineCharacter('dreamer', '筑梦师', { team: 'townsfolk', firstNightOrder: 258, order: 258, hooks: { onFirstNight: dream, onNight: dream } });
