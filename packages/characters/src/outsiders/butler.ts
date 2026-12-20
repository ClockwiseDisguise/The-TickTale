import { confirmAction, originalChoice, impaired, playerRef } from '../ability/ability.js';
import type { NightContext, PlayerRef, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { knowledgeWindow } from '../ability/day-knowledge.js';
interface ButlerRecord {
  /** 实际生效的主人；玩家已知选择另存于房间行动记录。 */
  readonly master: PlayerRef;
}
function butlerRecord(ctx: PluginContext): ButlerRecord | undefined {
  return ctx.state.butler as ButlerRecord | undefined;
}
/**
* 管家每个夜晚（含首夜）选一名除自己以外的玩家，明天白天只有他投票时
* 管家才能投票。目标可以是死人——角色文本不限制存活；选一个不会投票的
* 主人等于自愿放弃明天的票。
*/
async function chooseMaster(ctx: NightContext): Promise<void> {
  return ctx.action.run('master', async () => {
    const master = await ctx.choose.player({
      prompt: '管家：选择一名除你以外的玩家，明天白天只有他投票时你才能投票',
      candidates: ctx.players.filter((player) => player.seat !== ctx.self.seat).map(playerRef),
    });
    await confirmAction(ctx, { action: 'master', targets: [master.seat], impaired: impaired(ctx) });
    const previous = butlerRecord(ctx);
    await ctx.update(draft => {
      delete draft.state.butler;
    });
    if (previous)
      ctx.action.state({
        key: 'master', targetSeat: previous.master.seat, state: 'ended'
      });
    if (impaired(ctx) || !ctx.self.alive || ctx.ability.active === false) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: master.seat
      });
      return;
    }
    await ctx.update(draft => {
      draft.state.butler = {
        master: originalChoice(ctx, master)
      } satisfies ButlerRecord;
    });
    ctx.action.state({
      key: 'master', targetSeat: master.seat, state: 'active'
    });
    ctx.action.resolve({
      outcome: 'effective', targetSeat: master.seat
    });
  });
}
export const butler = defineCharacter('butler', '管家', {
  team: 'outsider',
  firstNightOrder: 252,
  order: 252,
  dayAbilities: {
    project: view => { const { entries, identity, start } = knowledgeWindow(view);
      const since = entries.slice((view.origin ? start : identity) + 1);
      const choice = since.findLast(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === view.seat
        && entry.event.displayRole === 'butler' && entry.event.choiceKind === 'player')?.event;
      const master = choice?.type === 'choice.made' && 'seats' in choice.selection ? choice.selection.seats[0] ?? null : null;
      return { abilities: [], ...(view.publiclyAlive !== false ? { vote: { master, unlocked: view.voteVisibility === 'blind' || master !== null && !!view.raisedSeats?.includes(master) } } : {}) }; },
  },
  hooks: {
    passive: {voteSettlement: async (ctx, event) => {await ctx.interactions.emit({type: 'voteSettlement', event}); return false;}},
    onFirstNight: chooseMaster,
    onNight: chooseMaster,
    onAbilityLost: async (ctx, event) => {
      // 死亡不摘记录：复活后能力仍在，原主人限制继续有效；换掉角色才不该
      // 把旧主人的记录留给下一次当上管家的时候。
      if (event.reason === 'roleChange') {
        const previous = butlerRecord(ctx);
        await ctx.update(draft => {
          delete draft.state.butler;
        });
        if (previous)
          ctx.action.state({
            key: 'master', targetSeat: previous.master.seat, state: 'ended'
          });
      }
    },
  },
});
