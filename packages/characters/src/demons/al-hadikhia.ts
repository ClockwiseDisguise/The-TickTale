import type {NightContext} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {confirmAction,impaired} from '../ability/ability.js';
import {activeAlHadikhiaTrial, trialKey} from '../interactions/al-hadikhia/mastermind.js';
import {reconcileScarletAlHadikhia} from '../interactions/scarlet-woman/al-hadikhia.js';

async function act(ctx: NightContext): Promise<void> {
  const trial = activeAlHadikhiaTrial(ctx);
  if (trial?.seat === ctx.self.seat) {
    const targets = await ctx.choose.players({prompt: '主谋相克：选择三名善良玩家，只判生死选择，不执行普通夜杀', candidates: ctx.players.filter(p => p.alignment === 'good'), count: 3});
    await confirmAction(ctx, {action:'liveOrDie',targets:targets.map(target=>target.seat)});
    const currentTrial=activeAlHadikhiaTrial(ctx);
    if(!currentTrial||currentTrial.instance!==trial.instance||currentTrial.seat!==trial.seat||currentTrial.winner) return;
    let allLive = true;
    for (const target of targets) {
      await ctx.announce(`哈迪寂亚选择了${target.seat}号，请私密选择生或死。`);
      const answers = await ctx.collectChoices({seats: [target.seat], mode: 'sequential', visibility: 'sealed', prompt: '主谋相克：选择生或死',
        questionFor: () => ({type: 'option', options: [{id: 'live', label: '选择生'}, {id: 'die', label: '选择死'}]})});
      if (answers.get(target.seat) !== 'live') allLive = false;
    }
    await ctx.gameFlags.set(trialKey, {...trial, winner: allLive ? 'evil' : 'good'}); return;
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
      await ctx.announce(`哈迪寂亚选择了${target.seat}号，请保持安静并选择生或死。`);
      const answers = await ctx.collectChoices({seats: [target.seat], mode: 'sequential', visibility: 'sealed', prompt: '选择生或死',
        questionFor: () => ({type: 'option', options: [{id: 'live', label: '选择生'}, {id: 'die', label: '选择死'}]})});
      if (effective && !impaired(ctx)) {
        if (answers.get(target.seat) === 'die') await ctx.kill(target, {tags: ['demon-ability']});
        else if (answers.get(target.seat) === 'live') await ctx.revive(target);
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
