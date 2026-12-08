import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import type {
  DeathIntent,
  EffectIntent,
  NightContext,
  PlayerRef,
  PluginContext,
} from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
interface MonkRecord {
  /** 今晚被保护的目标。 */
  readonly target: PlayerRef;
}
function monkRecord(ctx: PluginContext): MonkRecord | undefined {
  return ctx.state.monk as MonkRecord | undefined;
}
/**
* 除自己以外的玩家都可以选，死者也算——角色文本不限制目标存活；选一个
* 不会挨刀的人等于浪费今晚的保护。醉/毒时照常选人，
* 本插件不建立保护记录，并在被动钩子里显式检查拥有者状态。
*/
async function chooseWard(ctx: NightContext): Promise<void> {
  return ctx.action.run('protection', async () => {
    const target = await ctx.choose.player({
      prompt: '僧侣：选择一名除你以外的玩家，当晚恶魔的负面能力对他无效',
      candidates: ctx.players.filter((player) => player.seat !== ctx.self.seat).map(playerRef),
    });
    await confirmAction(ctx, { action: 'protect', targets: [target.seat], impaired: impaired(ctx) });
    const previous = monkRecord(ctx);
    await ctx.update(draft => {
      delete draft.state.monk;
    });
    if (previous)
      ctx.action.state({
        key: 'protection', targetSeat: previous.target.seat, state: 'ended'
      });
    if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat
      });
      return;
    }
    await ctx.update(draft => {
      draft.state.monk = {
        target
      } satisfies MonkRecord;
    });
    ctx.action.state({
      key: 'protection', targetSeat: target.seat, state: 'active'
    });
    await ctx.interactions.onTargetsChosen([target]);
    ctx.action.resolve({
      outcome: 'effective', targetSeat: target.seat
    });
  });
}
/**
 * 只挡恶魔能力的死亡意图与负面效果：处决与说书人下刀不带 `demon-ability`，照常
 * 生效。刺客式穿透仍由死亡管道在仲裁阶段无视本免疫。
 */
function shield(ctx: PluginContext, intent: DeathIntent | EffectIntent): boolean {
  if (impaired(ctx)) return false;
  const record = monkRecord(ctx);
  return (record !== undefined &&
    intent.target.seat === record.target.seat &&
    intent.tags.includes('demon-ability'));
}
async function clearWard(ctx: PluginContext): Promise<void> {
  const previous = monkRecord(ctx);
  if (!previous)
    return;
  await ctx.update(draft => {
    delete draft.state.monk;
  });
  ctx.action.state({
    key: 'protection', targetSeat: previous.target.seat, state: 'ended'
  });
}
/**
* 僧侣：每个夜晚（除首夜）选择一名除自己以外的玩家，当晚恶魔的负面能力
* 对他无效。
*
* 保护没有中央登记表：名单写在自己的插件状态里，黎明与能力失效时清掉。
* 当晚保护按项目既定生命周期处理——拥有者死亡或被换角，保护随之结束。
*/
export const monk = defineCharacter('monk', '僧侣', {
  team: 'townsfolk',
  order: 88,
  hooks: {
    onNight: chooseWard,
    onDawn: clearWard,
    onAbilityLost: clearWard,
    passive: {
      effectImmunity: shield,
      deathImmunity: shield,
      deathPreview: shield,
    },
  },
});
