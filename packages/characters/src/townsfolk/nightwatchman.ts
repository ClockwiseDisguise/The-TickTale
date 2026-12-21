import { takeBrew } from '../ability/role-information.js';
import type { GameInformation, NightContext } from '@ticktale/core';
import { confirmAction, forcedFalseInformation, impaired, informationRef, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

async function reveal(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || (ctx.state.usesRemaining?.nightwatchman ?? 1) <= 0) return;
  await ctx.action.run('information', async () => {
    const chosen = await ctx.choose.player({ prompt: '守夜人：选择一名玩家得知你是守夜人，或保留本局能力', candidates: ctx.players.map(playerRef), optional: true });
    if (!chosen) {
      await confirmAction(ctx, { action: 'reveal', outcome: 'passed', targets: [] });
      ctx.action.resolve({ outcome: 'passed' }); return;
    }
    await confirmAction(ctx, { action: 'reveal', targets: [chosen.seat], impaired: impaired(ctx) });
    if (!ctx.ability.active || !ctx.self.alive) return;
    await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, nightwatchman: 0 }; });
    ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
    if (!ctx.ability.active || !ctx.self.alive) return;
    if (impaired(ctx)) { ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: chosen.seat }); return; }
    const recipient = ctx.players.find(player => player.seat === chosen.seat);
    if (!recipient) throw new Error('守夜人：所选玩家不存在');
    const truth: GameInformation = { type: 'nightwatchmanKnown', player: informationRef(ctx.self) };
    const brew = recipient.seat === ctx.self.seat ? await takeBrew(ctx,ctx.players.map(p => ({type:'nightwatchmanKnown',player:informationRef(p)})),[truth]) : undefined;
    const forced = !brew && forcedFalseInformation(ctx);
    let message = brew ?? truth;
    if (forced) {
      const [falseSource] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: `请选择向${chosen.seat}号玩家告知的错误守夜人身份；不能选择真正的守夜人：`,
        candidates: ctx.players.filter(player => player.seat !== ctx.self.seat).map(playerRef), count: { min: 1, max: 1 } });
      if (!falseSource || falseSource.seat === ctx.self.seat) throw new Error('涡流：不能告知真正的守夜人');
      message = { type: 'nightwatchmanKnown', player: informationRef(falseSource) };
    }
    if (!ctx.ability.active || !ctx.self.alive || impaired(ctx)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: chosen.seat }); return;
    }
    await ctx.informAbilityPlayer(playerRef(recipient), message);
    ctx.action.resolve({ outcome: forced ? 'ineffective' : 'effective', ...(forced ? { reason: 'vortox' } : {}), referenceMessage: truth, targetSeat: recipient.seat });
  });
}

/** 守夜人：能力通知归属于来源，不记作接收者自己的夜醒。 */
export const nightwatchman = defineCharacter('nightwatchman', '守夜人', { team: 'townsfolk', firstNightOrder: 290, order: 290,
  hooks: { onFirstNight: reveal, onNight: reveal } });
