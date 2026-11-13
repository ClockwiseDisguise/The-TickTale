import { impaired, playerRef } from '../ability/ability.js';
import type { NightContext, PluginContext, PlayerRef, VoteDraft } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
interface ButlerRecord {
  /** 今晚选定、明天白天要跟票的主人。 */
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
    const previous = butlerRecord(ctx);
    await ctx.update(draft => {
      delete draft.state.butler;
    });
    if (previous)
      ctx.action.state({
        key: 'master', targetSeat: previous.master.seat, state: 'ended'
      });
    if (impaired(ctx)) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: master.seat
      });
      return;
    }
    await ctx.update(draft => {
      draft.state.butler = {
        master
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
/**
* 计票结算：管家这一票是否随主人的票生效。
*
* `draft.ballots` 只收定格在账的赞成票，所以“主人是否投票”就是主人座位
* 在不在名单里；管家自己没投时什么都不用改。主人投了、哪怕他那张票随后
* 被别的插件改成 0 / -1，管家这一票仍然成立——角色文本说的是“他投票”，
* 不是“他的票计入”。
*
* 只问活着的管家（`DayBus.settleVotes` 的受众规则），死人票不受这条限制。
* 醉/毒的管家在本钩子里显式返回，明天的限制不生效。
*/
function settleVote(ctx: PluginContext, draft: VoteDraft): boolean {
  if (impaired(ctx))
    return false;
  const record = butlerRecord(ctx);
  if (!record)
    return false;
  const own = draft.ballots.find((ballot) => ballot.voter.seat === ctx.self.seat);
  if (!own)
    return false;
  const masterVoted = draft.ballots.some((ballot) => ballot.voter.seat === record.master.seat);
  if (!masterVoted) {
    own.votes = 0;
  }
  return false;
}
/** 管家：每夜选一名主人，明天白天只有主人投票时自己的票才算数。 */
export const butler = defineCharacter('butler', '管家', {
  team: 'outsider',
  firstNightOrder: 252,
  order: 252,
  hooks: {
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
    passive: {
      voteSettlement: settleVote,
    },
  },
});
