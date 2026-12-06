import { planInformation } from '../ability/information-plan.js';
import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

/** 神谕者看到的信息：已死亡玩家中邪恶玩家的数量。 */
export type DeadEvilCountInfo = Extract<GameInformation, {
  type: 'deadEvilCount';
}>;

/**
 * 每个夜晚（除首夜）统计死者中的邪恶人数。阵营按登记结果读取：被当作
 * 邪恶的陌客尸体会被计入，被当作善良的间谍尸体不会。
 */
async function learnDeadEvilCount(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const dead = ctx.players.filter(player => !player.alive);
    await planInformation(ctx, { prompt: '神谕者：选择死者中的邪恶人数',
      reads: dead.map(player => ({ player, reading: 'alignment' })),
      messages: Array.from({ length: ctx.players.length + 1 }, (_, count) => ({ type: 'deadEvilCount', count })),
      evaluate: identities => [{ type: 'deadEvilCount', count: [...identities.values()].filter(identity => identity.alignment === 'evil').length }],
      consideredSeats: dead.map(player => player.seat) });
  });
}

/** 神谕者：每个夜晚（除首夜）得知死者中有多少名邪恶玩家。 */
export const oracle = defineCharacter('oracle', '神谕者', {
  team: 'townsfolk',
  order: 264,
  hooks: {
    onNight: learnDeadEvilCount,
  },
});
