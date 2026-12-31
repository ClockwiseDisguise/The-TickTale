import { tableRole, type NightContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { booleanRuling } from '../ability/storyteller-questions.js';
import { unrestrictedTargets } from './rules.js';
import { active, declaration, participant, targetOf, type TableAbility } from './support.js';

function votingWeight(factor: number, order: number): TableAbility {
  const choose = async (ctx: NightContext) => ctx.action.run('voteWeight', async () => {
    const target = await ctx.choose.player({
      prompt: '选择另一名玩家，明天他的每票将计为' + (factor === 3 ? '三票' : '负一票') + '。',
      candidates: ctx.players.filter(p => p.seat !== ctx.self.seat).map(playerRef),
    });
    await confirmAction(ctx, { action: 'voteWeight', targets: [target.seat], impaired: impaired(ctx) });
    if (active(ctx)) await ctx.update(d => {
      d.state.voteDay = ctx.clock.dayNumber + 1;
      d.state.voter = participant(ctx, target.seat);
    });
    ctx.action.resolve({ outcome: active(ctx) ? 'effective' : 'ineffective', targetSeat: target.seat });
  });
  return {
    firstNightOrder: order, order,
    hooks: {
      onFirstNight: choose, onNight: choose,
      onAbilityLost: async ctx => ctx.update(d => { delete d.state.voteDay; delete d.state.voter; }),
      passive: {
        voteSettlement(ctx, draft) {
          if (ctx.state.voteDay !== ctx.clock.dayNumber || !active(ctx)) return false;
          const ballot = draft.ballots.find(b => participant(ctx, b.voter.seat) === ctx.state.voter);
          if (ballot) ballot.votes *= factor;
          return false;
        },
      },
    },
  };
}

const gunslinger: TableAbility = {
  hooks: {
    async onPostVote(ctx, event) {
      if (ctx.history.votes.filter(v => v.day === ctx.clock.dayNumber && v.phase === 'day').length !== 1) return;
      const voters = event.rawBallots.filter(b => b.votes > 0).map(b => b.voter);
      // Never disclose a blind ballot through a shortlist. A miss is settled privately.
      const candidates = event.visibility === 'blind' || unrestrictedTargets(ctx) ? ctx.players.map(playerRef) : voters;
      if (!candidates.length) return;
      await ctx.action.run('shootVoter', async () => {
        const selected = await ctx.choose.player({
          prompt: '枪手可以击杀一名刚刚举手的玩家，也可以放弃。', candidates, optional: true,
        });
        if (!selected) { ctx.action.resolve({ outcome: 'passed' }); return; }
        await ctx.announce('枪手选择向 ' + selected.seat + ' 号开枪。', { key: 'table.shot', seat: selected.seat, value: true });
        if (active(ctx) && (unrestrictedTargets(ctx) || voters.some(p => p.seat === selected.seat))) {
          const outcome = await ctx.kill(selected);
          for (const death of outcome.actuallyDied) await ctx.announceLife(death);
        }
      });
    },
  },
};

const scapegoat: TableAbility = {
  hooks: {
    async onReplaceExecution(ctx, { player }) {
      if (ctx.self.seat === player.seat || !active(ctx)) return;
      const identity = await ctx.registration.identity(player, 'alignment', 'selectedRole');
      if (identity.alignment !== ctx.self.alignment) return;
      const replace = await ctx.storyteller.decide(booleanRuling(
        '是否让 ' + ctx.self.seat + ' 号替罪羊替代 ' + player.seat + ' 号被处决？',
        '处决替罪羊', '保留原处决',
      ));
      return replace && active(ctx) ? playerRef(ctx.self) : undefined;
    },
  },
};

const beggar: TableAbility = {
  dayAbilities: {
    startingVotes: tableRole('beggar')?.startingVotes,
    declarations: [declaration('beggar', { allowDead: true, target: true })],
  },
  hooks: {
    passive: {
      effectImmunity: (ctx, intent) => ctx.ability.active && ctx.ability.mode === 'actual' && intent.target.seat === ctx.self.seat,
    },
    async onPublicClaim(ctx, { claim, player }) {
      if (claim.type !== 'custom' || claim.tag !== 'beggar' || player.alive
        || targetOf(ctx, claim)?.seat !== ctx.self.seat || !active(ctx) || !ctx.table?.votes(player)) return;
      await ctx.action.run('donateVote', async () => {
        const { alignment } = await ctx.registration.identity(player, 'alignment', 'selectedRole');
        if (!ctx.table?.donateVote(player, ctx.self)) return;
        await ctx.announce(player.seat + ' 号将一枚投票标记赠给了 ' + ctx.self.seat + ' 号乞丐。',
          { key: 'voteTokenDonated', seat: player.seat, value: ctx.self.seat });
        await ctx.inform({ type: 'alignmentPlayers', players: [{ seat: player.seat }], alignment });
      });
    },
  },
};

export const troubleBrewingTravelers = {
  bureaucrat: votingWeight(3, 251), thief: votingWeight(-1, 253), gunslinger, scapegoat, beggar,
};
