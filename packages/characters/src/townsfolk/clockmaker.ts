import { planInformation } from '../ability/information-plan.js';
import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

/** 钟表匠看到的信息：恶魔与最近爪牙之间的最短环距离（相邻为 1）。 */
export type DemonMinionDistanceInfo = Extract<GameInformation, {
  type: 'demonMinionDistance';
}>;

/** 按座位环取两座之间的最短距离；座位不在表里时抛错。 */
export function circleDistance(seats: readonly number[], from: number, to: number): number {
  const length = seats.length;
  const start = seats.indexOf(from);
  const end = seats.indexOf(to);
  if (start < 0 || end < 0) {
    throw new Error(`钟表匠：座位表里缺少 ${start < 0 ? from : to}`);
  }
  const direct = Math.abs(start - end);
  return Math.min(direct, length - direct);
}

/** 多对座位之间的最短环距离；没有目标时返回 undefined。 */
export function nearestDistance(seats: readonly number[], from: readonly number[], to: readonly number[]): number | undefined {
  let nearest: number | undefined;
  for (const source of from) {
    for (const target of to) {
      const distance = circleDistance(seats, source, target);
      if (nearest === undefined || distance < nearest)
        nearest = distance;
    }
  }
  return nearest;
}

/**
 * 恶魔与爪牙都按登记结果识别：被当作爪牙的陌客会拉近距离，被当作镇民的
 * 间谍不会。没有爪牙在场时官方口径为 0。
 */
async function learnDemonMinionDistance(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const seats = ctx.players.map(player => player.seat);
    await planInformation(ctx, { prompt: '钟表匠：选择恶魔与最近爪牙的距离',
      registrationEquivalence: identity => identity.team,
      reads: ctx.players.map(player => ({ player, reading: 'role' })),
      messages: Array.from({ length: Math.floor(seats.length / 2) + 1 }, (_, count) => ({ type: 'demonMinionDistance', count })),
      evaluate: identities => [{ type: 'demonMinionDistance', count: nearestDistance(seats,
        [...identities.values()].filter(identity => identity.team === 'demon').map(identity => identity.seat),
        [...identities.values()].filter(identity => identity.team === 'minion').map(identity => identity.seat)) ?? 0 }],
      consideredSeats: seats });
  });
}

/** 钟表匠：首夜得知恶魔与最近爪牙的距离。 */
export const clockmaker = defineCharacter('clockmaker', '钟表匠', {
  team: 'townsfolk',
  firstNightOrder: 224,
  hooks: {
    onFirstNight: learnDemonMinionDistance,
  },
});
