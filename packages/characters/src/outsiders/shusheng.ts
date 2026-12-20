import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { privateVisitStages } from '../ability/day-knowledge.js';
import { defineCharacter } from '../define-character.js';

const NOTICE = 36;

async function acquire(ctx: PluginContext): Promise<void> {
  if (ctx.ability.mode === 'actual' && ctx.self.alive) {
    await ctx.update(draft => { draft.state.shushengStarted = true; });
  }
}

async function notifyDemons(ctx: PluginContext): Promise<void> {
  if (ctx.clock.phase !== 'night' || !ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
  for (const demon of ctx.demons().filter(player => player.alive)) {
    const key = 'shusheng.notified.' + demon.seat;
    if (ctx.gameFlags.get(key)) continue;
    await ctx.action.run('introduce', async () => {
      await ctx.informPlayer(playerRef(demon), { type: 'roleInPlay', role: 'shusheng' });
      await ctx.gameFlags.set(key, true);
      ctx.action.resolve({ outcome: 'effective', targetSeat: demon.seat });
    });
  }
}

async function extraKill(ctx: NightContext): Promise<void> {
  const pending = ctx.state.shushengPending as { actor: number; night: number } | undefined;
  if (!pending || pending.night !== ctx.nightNumber) return;
  await ctx.update(draft => { delete draft.state.shushengPending; });
  const actor = ctx.players.find(player => player.seat === pending.actor);
  if (!actor || !ctx.ability.active || impaired(ctx)) return;
  await ctx.action.run('kill', async () => {
    const target = await ctx.chooseFor(actor).player({
      prompt: '书生：请选择一名玩家，使其死亡。', candidates: ctx.players.map(playerRef),
      choiceContext: '书生',
      onChosenWhen: () => true,
    });
    const options = { sourceSeat: actor.seat, demonEffect: ctx.demons().some(player => player.seat === actor.seat) };
    await confirmAction(ctx, { action: 'kill', actor: actor.seat, targets: [target.seat],
      impaired: impaired(ctx), ...await ctx.preview.death(target, options) });
    if (!ctx.ability.active || impaired(ctx)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    const result = await ctx.kill(target, options);
    ctx.action.resolve({ outcome: result.actuallyDied.some(player => player.seat === target.seat) ? 'effective' : 'noChange',
      targetSeat: target.seat });
    if (result.actuallyDied.length) await ctx.checkWin();
  });
}

export const shusheng = defineCharacter('shusheng', '书生', {
  team: 'outsider', actsWhileDead: true, firstNightOrder: NOTICE, order: 202,
  dayAbilities: {
    visits: [{
      id: 'shusheng', matches: request => request.type === 'shusheng', stages: privateVisitStages,
      validate: request => {
        if (!request.question || !/^[1-9]\d?$/.test(request.question)) throw new Error('请选择一名玩家猜测书生');
      },
      invitedBy: { role: 'shusheng', team: 'demon' },
    }],
  },
  hooks: {
    onSetup: acquire,
    onFirstNight: async ctx => { await acquire(ctx); await notifyDemons(ctx); },
    onNightSchedule: view => view.nightNumber > 1 || view.revived
      ? [{ order: NOTICE, onRevival: 'immediate', action: notifyDemons }] : [],
    onRoleChanged: async (ctx, event) => {
      if (ctx.character(event.after)?.team === 'demon') await notifyDemons(ctx);
    },
    onRevived: async ctx => { await acquire(ctx); await notifyDemons(ctx); },
    onPrivateVisit: async (ctx, event) => {
      if (event.request.type !== 'shusheng' || ctx.ability.mode !== 'actual') return;
      const actor = event.player.seat;
      if (!ctx.demons().some(player => player.seat === actor)) return;
      const target = Number(event.request.question);
      if (ctx.self.seat !== target || !ctx.state.shushengStarted || !ctx.ability.active || impaired(ctx)) return;
      if (ctx.gameFlags.get('shusheng.guessed')) return;
      await ctx.gameFlags.set('shusheng.guessed', true);
      await ctx.update(draft => { draft.state.shushengPending = { actor, night: ctx.clock.nightNumber }; });
    },
    onNight: extraKill,
    onAbilityLost: async (ctx, event) => {
      if (event.reason !== 'roleChange') return;
      await ctx.update(draft => { delete draft.state.shushengStarted; delete draft.state.shushengPending; });
    },
  },
});
