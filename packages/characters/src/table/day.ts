import { STORYTELLER_SEAT, type PluginContext } from '@ticktale/core';
import { playerRef } from '../ability/ability.js';
import { active, decide, declaration, onceToday, participant, ruling, targetOf, type TableAbility } from './support.js';

const voudon: TableAbility = {
  dayAbilities: { voteThreshold: ctx => active(ctx) ? 1 : undefined },
  hooks: {
    passive: {
      dayPolicy(ctx, target) {
        if (!active(ctx)) return;
        return !target.alive || target.seat === ctx.self.seat
          ? { consumeDeadVote: false } : { maxVotesPerNomination: 0 };
      },
    },
  },
};

const judge: TableAbility = {
  hooks: {
    passive: {
      abilitySpent: ctx => ctx.state.usesRemaining?.judge === 0,
      async voteSettlement(ctx, draft) {
        if (draft.nominator.seat === ctx.self.seat || draft.nominator.seat === STORYTELLER_SEAT || draft.nominee.seat === STORYTELLER_SEAT
          || ctx.state.usesRemaining?.judge === 0) return false;
        const verdict = await decide(ctx, ctx.self.seat, '法官可以决定 ' + draft.nominee.seat + ' 号这次提名的结果。', [
          ['skip', '保留能力'], ['condemn', '立即处决'], ['pardon', '本次提名无效'],
        ]);
        if (verdict !== 'pardon' && verdict !== 'condemn') return false;
        await ctx.update(d => { (d.state.usesRemaining ??= {}).judge = 0; });
        await ctx.announce('法官决定让 ' + draft.nominee.seat + ' 号的处决' + (verdict === 'pardon' ? '失败。' : '通过。'),
          { key: 'table.judge', seat: draft.nominee.seat, value: verdict });
        if (!active(ctx)) return false;
        if (verdict === 'condemn') draft.immediateExecution = draft.nominee;
        return verdict === 'pardon';
      },
    },
  },
};

const bishop: TableAbility = {
  dayAbilities: {
    storytellerNominations: active,
    canCloseNominations: ctx => !active(ctx) || ctx.state.opposedDay === ctx.clock.dayNumber
      || !ctx.players.some(p => p.team !== 'traveler' && p.alignment !== ctx.self.alignment),
  },
  hooks: {
    async onNominationAccepted(ctx, { nominator, nominee }) {
      if (nominator.seat !== STORYTELLER_SEAT || !active(ctx)) return;
      if (ctx.players.some(p => p.seat === nominee.seat && p.alignment !== ctx.self.alignment))
        await ctx.update(d => { d.state.opposedDay = ctx.clock.dayNumber; });
    },
  },
};

const butcher: TableAbility = {
  hooks: {
    async onAfterExecution(ctx) {
      if (ctx.history.executions.filter(e => e.phase === 'day' && e.day === ctx.clock.dayNumber).length !== 1
        || !await onceToday(ctx)) return;
      const candidates = ctx.players.filter(p => p.team !== 'traveler').map(playerRef);
      if (!candidates.length) return;
      const selected = await ctx.choose.player({
        prompt: '屠夫可再提名一名玩家，允许重复提名，也可以放弃。', candidates, optional: true,
      });
      return active(ctx) ? selected : undefined;
    },
  },
};

const matron: TableAbility = {
  dayAbilities: { declarations: [declaration('matron')] },
  hooks: {
    async onPublicClaim(ctx, { player, claim }) {
      if (claim.type !== 'custom' || claim.tag !== 'matron' || player.seat !== ctx.self.seat || !await onceToday(ctx)) return;
      for (let pair = 1; pair <= 3; pair++) {
        const chosen = await ctx.choose.players({
          count: 2, prompt: '选择第 ' + pair + ' 组换座的两人，放弃即可结束今天的换座。', optional: true,
          candidates: ctx.players.map(playerRef),
        });
        if (!chosen || !active(ctx)) return;
        const [a, b] = chosen;
        if (!a || !b) return;
        ctx.table?.swap(a, b);
        await ctx.announce('女舍监让 ' + a.seat + ' 号与 ' + b.seat + ' 号互换了座位。',
          { key: 'table.swap', seat: a.seat, value: b.seat });
      }
    },
  },
};

const gangster: TableAbility = {
  dayAbilities: { declarations: [declaration('gangster', { target: true })] },
  hooks: {
    async onPublicClaim(ctx, { claim, player }) {
      if (claim.type !== 'custom' || claim.tag !== 'gangster' || ctx.self.seat !== player.seat) return;
      const living = ctx.players.filter(p => ctx.publiclyAlive.includes(p.seat));
      const at = living.findIndex(p => p.seat === player.seat);
      const target = targetOf(ctx, claim);
      if (at < 0 || living.length < 3 || !target) return;
      const left = living[(at + living.length - 1) % living.length]!;
      const right = living[(at + 1) % living.length]!;
      if (left.seat !== target.seat && right.seat !== target.seat || !await onceToday(ctx)) return;
      const partner = target.seat === left.seat ? right : left;
      const answer = await decide(ctx, partner.seat, '是否同意黑帮杀死 ' + target.seat + ' 号？',
        [['yes', '同意击杀'], ['no', '拒绝击杀']]);
      if (answer !== 'yes') return;
      await ctx.announce(partner.seat + ' 号同意黑帮杀死 ' + target.seat + ' 号。',
        { key: 'table.consent', seat: partner.seat, value: target.seat });
      if (active(ctx)) await ctx.kill(playerRef(target));
    },
  },
};

async function nameFriend(ctx: PluginContext) {
  if (ctx.state.friend || !active(ctx)) return;
  const candidates = ctx.players.filter(p => p.seat !== ctx.self.seat && p.alignment === ctx.self.alignment);
  const friend = await ruling(ctx, '为侏儒指定一名同阵营的公开同伴。', candidates);
  if (!friend) return;
  await ctx.update(d => { d.state.friend = participant(ctx, friend.seat); });
  await ctx.announce(ctx.self.seat + ' 号侏儒与 ' + friend.seat + ' 号起始阵营相同。',
    { key: 'table.friend', seat: ctx.self.seat, value: friend.seat });
}

const gnome: TableAbility = {
  hooks: {
    onDawn: nameFriend,
    async onNomination(ctx, { nominee, nominator }) {
      await nameFriend(ctx);
      if (nominator.seat === STORYTELLER_SEAT || participant(ctx, nominee.seat) !== ctx.state.friend || !nominator.alive) return;
      const selected = await ctx.choose.player({ candidates: [nominator], optional: true,
        prompt: '你的同伴被提名，是否杀死提名者？' });
      if (selected && active(ctx)) await ctx.kill(nominator);
    },
  },
};

export const dayTravelers = { voudon, judge, bishop, butcher, matron, gangster, gnome };
