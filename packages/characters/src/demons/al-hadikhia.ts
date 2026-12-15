import type {NightContext} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {confirmAction,impaired} from '../ability/ability.js';
import {activeAlHadikhiaTrial, trialKey} from '../interactions/al-hadikhia/mastermind.js';
import {reconcileScarletAlHadikhia} from '../interactions/scarlet-woman/al-hadikhia.js';

async function liveOrDie(ctx: NightContext, seat: number) {
  await ctx.announce(`哈迪寂亚选择了${seat}号，请保持安静并选择生或死。`);
  const answers = await ctx.collectChoices({seats: [seat], mode: 'sequential', visibility: 'sealed', choiceContext: '生死选择', prompt: '选择生或死',
    questionFor: () => ({type: 'option', options: [{id: 'live', label: '选择生'}, {id: 'die', label: '选择死'}]})});
  return answers.get(seat);
}

async function act(ctx: NightContext): Promise<void> {
  const trial = activeAlHadikhiaTrial(ctx);
  if (trial?.seat === ctx.self.seat && ctx.ability.mode === 'actual') {
    if (trial.winner) return;
    return ctx.action.run('liveOrDie', async () => {
      // 选择和公告不暴露隐藏阵营。只有三名善良玩家都选生才能满足邪恶获胜条件。
      const alive = new Set(ctx.publiclyAlive);
      const candidates = ctx.players.map(player => ({seat: player.seat, alive: alive.has(player.seat)}));
      let threeGood = false;
      const targets = await ctx.choose.players({choiceContext: '处决后的生死选择',
        prompt: '请依次选择三名善良玩家。只有选中三名善良玩家且他们都选生，邪恶阵营才能获胜。', candidates, count: 3,
        onChosenWhen: picked => {
          threeGood = picked.every(target => ctx.players.some(player => player.seat === target.seat && player.alignment === 'good'));
          return threeGood;
        }});
      await confirmAction(ctx, {action: 'liveOrDie', targets: targets.map(target => target.seat), threeGood});
      const pending = () => {
        const current = activeAlHadikhiaTrial(ctx);
        return current?.instance === trial.instance && current.seat === trial.seat && !current.winner;
      };
      let allLive = threeGood;
      for (const target of targets) {
        if (!pending()) return;
        if (await liveOrDie(ctx, target.seat) !== 'live') allLive = false;
      }
      if (!pending()) return;
      await ctx.gameFlags.set(trialKey, {...trial, winner: allLive ? 'evil' : 'good'});
      ctx.action.resolve({outcome: 'effective'});
    });
  }
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('liveOrDie', async () => {
    const targets = await ctx.choose.players({prompt: '哈迪寂亚：依次选择三名玩家，或放弃今晚行动', candidates: ctx.players, count: 3, optional: true});
    if (!targets?.length) {
      await confirmAction(ctx, {action: 'liveOrDie', outcome: 'passed', targets: []});
      ctx.action.resolve({outcome: 'passed'}); return;
    }
    await confirmAction(ctx, {action: 'liveOrDie', targets: targets.map(target => target.seat), impaired: impaired(ctx)});
    if (!ctx.self.alive || !ctx.ability.active) return;
    const effective = !impaired(ctx);
    for (const target of targets) {
      const answer = await liveOrDie(ctx, target.seat);
      if (effective && !impaired(ctx)) {
        if (answer === 'die') await ctx.kill(target, {tags: ['demon-ability']});
        else if (answer === 'live') await ctx.revive(target);
        await reconcileScarletAlHadikhia(ctx);
        if (await ctx.checkWin()) { ctx.action.resolve({outcome: 'effective'}); return; }
      }
    }
    if (effective && !impaired(ctx) && targets.every(target => ctx.players.find(p => p.seat === target.seat)?.alive)) {
      for (const target of targets) {
        await ctx.kill(target, {tags: ['demon-ability']});
        if (await ctx.checkWin()) { ctx.action.resolve({outcome: 'effective'}); return; }
      }
    }
    ctx.action.resolve({outcome: effective ? 'effective' : 'ineffective'});
  });
}
export const alHadikhia = defineCharacter('alhadikhia', '哈迪寂亚', {team: 'demon', order: 165, actsWhileDead: true,
  hooks: {onNight: act, onRevived: reconcileScarletAlHadikhia}});
