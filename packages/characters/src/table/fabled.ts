import type { InformationForm, PluginContext } from '@ticktale/core';
import { playerRef } from '../ability/ability.js';
import { booleanRuling, secretTextQuestion } from '../ability/storyteller-questions.js';
import { informationSchema } from '../validation/fake-info.js';
import { declaration, participant, ruling, type TableAbility } from './support.js';

const ferryman: TableAbility = {
  hooks: {
    async onDawn(ctx) {
      if (ctx.gameFlags.get('ferryman') || !ctx.players.some(p => !p.alive && !ctx.table?.votes(p))) return;
      if (!await ctx.storyteller.decide(booleanRuling('摆渡人是否在今天归还所有死者的投票标记？',
        '今天是最后一天，归还', '继续等待'))) return;
      ctx.table?.restoreVotes();
      await ctx.gameFlags.set('ferryman', true);
      await ctx.announce('摆渡人归还了所有死者的投票标记。',
        { key: 'voteTokensRestored', seat: ctx.players[0]!.seat, value: true });
    },
  },
};

const doomsayer: TableAbility = {
  dayAbilities: { declarations: [declaration('doomsayer')] },
  hooks: {
    async onPublicClaim(ctx, { claim, player }) {
      if (claim.type !== 'custom' || claim.tag !== 'doomsayer' || !player.alive) return;
      const key = 'doomsayer:' + participant(ctx, player.seat);
      const living = ctx.players.filter(p => p.alive);
      const actor = living.find(p => p.seat === player.seat);
      if (living.length < 4 || !actor || ctx.gameFlags.get(key)) return;
      const target = await ruling(ctx, actor.seat + ' 号呼唤末日，请选择一名与其同阵营的存活玩家死亡。',
        living.filter(p => p.alignment === actor.alignment));
      if (!target) return;
      await ctx.gameFlags.set(key, true);
      await ctx.kill(target);
    },
  },
};

const duchess: TableAbility = {
  dayAbilities: { declarations: [declaration('duchess', { allowDead: true })] },
  order: 301,
  hooks: {
    async onPublicClaim(ctx, { claim, player }) {
      if (claim.type !== 'custom' || claim.tag !== 'duchess') return;
      const key = 'duchess:' + ctx.clock.dayNumber;
      const visitors = ctx.gameFlags.get(key) as string[] | undefined;
      const visitor = participant(ctx, player.seat);
      if (!visitors?.includes(visitor)) await ctx.gameFlags.set(key, [...visitors ?? [], visitor]);
    },
    async onNight(ctx) {
      const seats = ctx.gameFlags.get('duchess:' + ctx.clock.dayNumber);
      if (!Array.isArray(seats) || seats.length !== 3) return;
      const visitors = ctx.players.filter(p => seats.includes(participant(ctx, p.seat)));
      if (visitors.length !== 3) return;
      let count = 0;
      for (const visitor of visitors) if ((await ctx.registration.identity(visitor, 'alignment')).alignment === 'evil') count++;
      const chosen = await ruling(ctx, '公爵夫人有 ' + count + ' 名邪恶访客，请选择一名访客获得错误数字。', visitors);
      if (!chosen) return;
      const report = (n: number) => ({ type: 'tableNotice' as const, text: '公爵夫人的三名访客中有 ' + n + ' 名邪恶玩家。' });
      const form: InformationForm = { type: 'information', shape: 'choice', editable: true, targets: [chosen.seat],
        value: report(count), choices: [0, 1, 2, 3].filter(n => n !== count).map(report) };
      const incorrect = await ctx.storyteller.decide({ type: 'freeform', prompt: '请选择告诉 ' + chosen.seat + ' 号的错误数字。',
        form, schema: informationSchema(form), reference: { reason: 'duchess' } });
      for (const visitor of visitors) {
        await ctx.informAbilityPlayer(visitor, visitor.seat === chosen.seat ? incorrect : report(count), { revealSource: true });
      }
    },
  },
};

const fiddler: TableAbility = {
  hooks: {
    async onDusk(ctx) {
      const demons = ctx.demons().filter(d => d.alive);
      if (!demons.length || ctx.gameFlags.get('fiddler')) return;
      if (!await ctx.storyteller.decide(booleanRuling('是否启动小提琴手，让全体玩家投票决定胜负？', '启动决胜', '正常入夜'))) return;
      const demon = demons.length === 1 ? demons[0] : await ruling(ctx, '选择一名恶魔发起挑战。', demons);
      const challenger = ctx.players.find(p => p.seat === demon?.seat);
      if (!challenger) return;
      const opponents = ctx.players.filter(p => p.alignment !== challenger.alignment);
      if (!opponents.length) return;
      const rival = await ctx.chooseFor(challenger).player({
        prompt: '小提琴手请你秘密指定一名对立阵营的玩家进行决胜。', candidates: opponents.map(playerRef),
      });
      const candidates = ctx.random.shuffle([playerRef(challenger), rival]);
      await ctx.gameFlags.set('fiddler', true);
      await ctx.announce('小提琴手决胜，所有玩家在 ' + candidates.map(c => c.seat + ' 号').join(' 和 ') + ' 中选择一人获胜。',
        { key: 'table.finalists', seat: candidates[0]!.seat, value: candidates.map(c => c.seat) });
      const votes = await ctx.collectChoices({ seats: ctx.players.map(p => p.seat), mode: 'parallel', visibility: 'public',
        prompt: '选择你希望获胜的玩家。所有人各一票，平票时邪恶阵营获胜。',
        questionFor: () => ({ type: 'player', candidates }) });
      let score = 0;
      for (const seat of votes.values()) {
        if (seat === challenger.seat) score++;
        if (seat === rival.seat) score--;
      }
      const winner = score === 0 ? 'evil' : score > 0 ? challenger.alignment : challenger.alignment === 'evil' ? 'good' : 'evil';
      return { verdict: { winner, reason: '小提琴手决胜' } };
    },
  },
};

async function markPlayers(ctx: PluginContext, prompt: string) {
  const targets = await ctx.storyteller.decide({ type: 'choosePlayer', prompt,
    candidates: ctx.players.map(playerRef), count: { min: 0, max: ctx.players.length } });
  return targets.map(p => p.seat);
}

const angel: TableAbility = {
  firstNightOrder: 7,
  hooks: {
    async onFirstNight(ctx) {
      const seats = await markPlayers(ctx, '选择同意接受天使保护的新手。');
      await ctx.gameFlags.set('angel', seats.map(seat => participant(ctx, seat)));
      if (seats.length) await ctx.announce('天使保护 ' + seats.map(s => s + ' 号').join('、') + '。',
        { key: 'table.protected', seat: seats[0]!, value: seats });
    },
    async onOtherDeath(ctx, { player }) {
      const seats = ctx.gameFlags.get('angel');
      if (!Array.isArray(seats) || !seats.includes(participant(ctx, player.seat))) return;
      const responsible = await ruling(ctx, player.seat + ' 号受天使保护。可指定主要责任人在本轮白天不能投票，或留空自行裁定。',
        ctx.players, true);
      if (responsible) {
        await ctx.gameFlags.set('angel:' + participant(ctx, responsible.seat), ctx.clock.dayNumber + Number(ctx.clock.phase === 'night'));
        await ctx.informAbilityPlayer(responsible, { type: 'tableNotice', text: '天使禁止你在本轮白天投票。' }, { revealSource: true });
      }
    },
    passive: {
      dayPolicy: (ctx, player) => ctx.gameFlags.get('angel:' + participant(ctx, player.seat)) === ctx.clock.dayNumber
        ? { maxVotesPerNomination: 0 } : undefined,
    },
  },
};

const buddhist: TableAbility = {
  hooks: {
    async onDawn(ctx) {
      let selected = ctx.gameFlags.get('buddhist') as string[] | undefined;
      if (!selected) {
        const seats = await markPlayers(ctx, '选择同意在每天开始静默两分钟的老玩家。');
        selected = seats.map(seat => participant(ctx, seat));
        await ctx.gameFlags.set('buddhist', selected);
      }
      const seats = ctx.players.filter(p => selected.includes(participant(ctx, p.seat))).map(p => p.seat);
      if (seats.length) await ctx.announce('佛教徒提醒 ' + seats.map(s => s + ' 号').join('、') + ' 在接下来两分钟保持安静。',
        { key: 'table.silent', seat: seats[0]!, value: seats });
    },
  },
};

const djinn: TableAbility = {
  hooks: {
    async onDawn(ctx) {
      if (ctx.gameFlags.get('djinn')) return;
      await ctx.gameFlags.set('djinn', true);
      for (const rule of ctx.table?.rules ?? []) if (rule) await ctx.announce('灯神公布相克规则。' + rule);
    },
  },
};

const qilin: TableAbility = {
  firstNightOrder: 9,
  hooks: {
    async onFirstNight(ctx) {
      const condition = await ctx.storyteller.decide(secretTextQuestion('请秘密记录麒麟的幸运条件。', 'qilin',
        { label: '幸运条件', maxLength: 200, multiline: false, submitLabel: '秘密记录' }));
      await ctx.gameFlags.set('qilin', condition);
    },
    async onDawn(ctx) {
      const condition = ctx.gameFlags.get('qilin');
      if (typeof condition !== 'string' || ctx.gameFlags.get('qilin:gift')) return;
      const lucky = await ruling(ctx, '麒麟幸运条件为「' + condition + '」。若今天是最后一天，可指定一名幸运玩家获得私密提示。', ctx.players, true);
      if (!lucky) return;
      const text = await ctx.storyteller.decide(secretTextQuestion('填写给幸运玩家的私密提示。', 'qilinGift',
        { label: '幸运提示', maxLength: 200, multiline: true, submitLabel: '私密告知' }));
      await ctx.informAbilityPlayer(lucky, { type: 'tableNotice', text }, { revealSource: true });
      await ctx.gameFlags.set('qilin:gift', true);
    },
  },
};

const deusexfiasco: TableAbility = {
  hooks: {
    async onDusk(ctx) {
      if (await ctx.storyteller.decide(booleanRuling('失败的上帝，是否公开承认一次已纠正的失误？', '公开承认', '这次不公布')))
        await ctx.announce('说书人刚刚纠正了一次失误。');
    },
  },
};

const hellslibrarian: TableAbility = {
  hooks: {
    async onDawn(ctx) {
      await ctx.announce('地狱藏书员提醒大家，在说书人要求安静时请停止讲话。');
    },
  },
};

export const fabledAbilities = { ferryman, doomsayer, duchess, fiddler, angel, buddhist, djinn, qilin, deusexfiasco, hellslibrarian };
