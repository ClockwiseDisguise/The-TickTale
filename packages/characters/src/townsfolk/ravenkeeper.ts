import { learnInformation, playerRef } from '../ability/ability.js';
import type {
  DeathEvent,
  LearnQuery,
  PlayerRef,
  PluginContext,
  RoleId,
} from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

/** 守鸦人看到的信息：所选玩家的角色。 */
export interface ChosenPlayerRoleInfo extends LearnQuery {
  readonly type: 'playerRole';
  readonly player: PlayerRef;
  readonly role: RoleId;
}

/**
 * 只在夜晚死亡时被唤醒：白天处决 / 说书人白天直接下刀都不触发。目标可以
 * 是任意玩家（含自己与死者），角色取登记结果。
 *
 * 死亡触发钩子拿到真实状态：醉/毒时仍会被要求选择，
 * 本插件经信息助手显式请求说书人的假话。
 */
async function learnRoleOnNightDeath(
  ctx: PluginContext,
  event: DeathEvent,
): Promise<void> {
  if (event.phase !== 'night') return;

  const target = await ctx.choose.player({
    prompt: '守鸦人：选择一名玩家，你会得知他的角色',
    candidates: ctx.players.map(playerRef),
  });
  const seen = await ctx.registration.identity(target, 'role');
  await learnInformation(ctx, { type: 'playerRole', player: playerRef(target), role: seen.role });
}

/**
 * 守鸦人：如果你在夜晚死亡，你会被唤醒并得知一名玩家的角色。
 *
 * 行动值取自文档表（230），但死亡触发不走夜晚管线，所以没有 `onNight`；
 * 契约允许只有时段没有钩子。
 */
export const ravenkeeper = defineCharacter('ravenkeeper', '守鸦人', {
  team: 'townsfolk',
  order: 230,
  hooks: {
    onDeath: learnRoleOnNightDeath,
  },
});
