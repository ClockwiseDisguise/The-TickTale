import { informationRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import type { DeathEvent, GameInformation, NightContext, PluginContext, } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
/** 送葬者看到的信息：今天白天被处决并死亡的那名玩家及其角色。 */
export type ExecutedRoleInfo = Extract<GameInformation, {
  type: 'executedRole';
}>;
/** 今天白天没有人因处决死亡时的信息。 */
export type NoExecutionInfo = Extract<GameInformation, {
  type: 'noExecutionToday';
}>;
interface UndertakerRecord {
  readonly seat: number;
}
function undertakerRecord(ctx: PluginContext): UndertakerRecord | undefined {
  return ctx.state.undertaker as UndertakerRecord | undefined;
}
/**
* 只有"死于处决"才算数：夜杀、说书人下刀与连锁死亡都不带 `execution`
* 标签。处决被和平主义者等阻止时不会走到死亡触发，自然也不记录。
*/
async function recordExecution(ctx: PluginContext, event: DeathEvent): Promise<void> {
  if (!event.tags.includes('execution'))
    return;
  await ctx.update(draft => {
    draft.state.undertaker = {
      seat: event.player.seat
    } satisfies UndertakerRecord;
  });
}
/**
* 每个夜晚（除首夜）报出今天被处决者的角色。角色取登记结果：间谍/陌客
* 一类"被当作"的答案会自然生效，插件不读真相。
*/
async function learnExecutedRole(ctx: NightContext): Promise<void> {
  return ctx.action.run('executionInformation', async () => {
    const historical=ctx.history.deaths.filter(death=>death.day===ctx.clock.dayNumber&&death.phase==='day'&&death.tags.includes('execution')).at(-1);
    const record = undertakerRecord(ctx) ?? (historical ? {seat:historical.seat} : undefined);
    if (!record) {
      await planInformation(ctx, { prompt: '送葬者：确认今天无人死于处决的信息', reads: [],
        evaluate: () => [{ type: 'noExecutionToday' }], messages: [{ type: 'noExecutionToday' },
          ...ctx.players.flatMap(player => ctx.scriptRoles.map(role => ({ type: 'executedRole' as const, player: informationRef(player), role: role.id })))] });
      return;
    }
    const player = ctx.players.find((candidate) => candidate.seat === record.seat);
    if (!player) {
      throw new Error(`送葬者：座位表里没有 ${record.seat}`);
    }
    const pastRole = historical?.seat === player.seat && historical.role !== player.role ? historical.role : undefined;
    await planInformation(ctx, { prompt: '送葬者：选择告知今天死于处决的玩家角色',
      reads: pastRole ? [] : [{ player, reading: 'role', purpose: 'executedRole' }],
      messages: ctx.scriptRoles.map(role => ({ type: 'executedRole', player: informationRef(player), role: role.id })),
      evaluate: identities => [{ type: 'executedRole', player: informationRef(player), role: pastRole ?? identities.get(player.seat)!.role }],
      consideredSeats: [player.seat] });
    await ctx.update(draft => {
      delete draft.state.undertaker;
    });
  });
}
async function clearRecord(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => {
    delete draft.state.undertaker;
  });
}
/**
* 送葬者：每个夜晚（除首夜）得知今天白天死于处决的玩家的角色。
*
* 处决在黄昏结算，夜里读到的记录只可能是"今天"的；黎明与能力失效时都
* 清掉记录，避免死者复活或能力被跳过之后把旧处决带到下一夜。
*/
export const undertaker = defineCharacter('undertaker', '送葬者', {
  team: 'townsfolk',
  order: 254,
  hooks: {
    onNight: learnExecutedRole,
    onOtherDeath: recordExecution,
    onDawn: clearRecord,
    onAbilityLost: clearRecord,
  },
});
