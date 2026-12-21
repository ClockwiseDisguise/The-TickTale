import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { deliverExperimentalInformation } from '../ability/experimental-information.js';
import { booleanRuling } from '../ability/storyteller-questions.js';
import { clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';

const mark = (ctx: PluginContext) => ctx.state.guPoison as BmrMaladyRecord | undefined;

async function move(ctx: NightContext) {
  await ctx.action.run('move', async () => {
    if (!ctx.state.guReversed) {
      const answers = await ctx.collectChoices({
        seats: [ctx.self.seat], visibility: 'sealed', mode: 'sequential', choiceContext: '移动方向',
        prompt: '蛊雕：是否使用本局唯一一次反向机会？',
        questionFor: () => ({ type: 'option', options: [
          { id: 'keep', label: '继续顺时针' }, { id: 'reverse', label: '改为逆时针' },
        ] }),
      });
      if (answers.get(ctx.self.seat) === 'reverse') await ctx.update(d => { d.state.guReversed = true; });
    }
    const circle = [...ctx.players].sort((a, b) => a.seat - b.seat);
    if (ctx.state.guReversed) circle.reverse();
    const i = circle.findIndex(p => p.seat === (ctx.state.guCursor ?? ctx.self.seat));
    const target = [...circle.slice(i + 1), ...circle.slice(0, i + 1)].find(p =>
      p.alive && p.team === 'townsfolk' && !ctx.interactions.informationPrerequisite('gudiao.skip.' + p.role));
    if (!target) { ctx.action.resolve({ outcome: 'noChange' }); return; }
    await ctx.update(d => { d.state.guCursor = target.seat; });
    const stopped = !impaired(ctx) && await ctx.interceptInfluence?.([playerRef(target)]);
    if (!stopped && !impaired(ctx)) {
      await ctx.update(d => {
        const effectId = d.effects.create({ target, kind: 'poisoned', key: 'gudiao' });
        d.state.guPoison = { target: target.seat, effectId };
      });
    }
    const message = { type: 'gudiaoRole' as const, role: target.role };
    const all = ctx.scriptRoles.filter(r => r.team === 'townsfolk').map(r => ({ type: 'gudiaoRole' as const, role: r.id }));
    await deliverExperimentalInformation(ctx, { label: '蛊雕', all, truthful: [message],
      ...(stopped ? { arbitrary: true } : { selectedReference: message }), consideredSeats: [target.seat] });
  });
}
export const gudiao = defineCharacter('gudiao', '蛊雕', {
  team: 'minion', firstNightOrder: 64, order: 64,
  hooks: {
    onFirstNight: move, onNight: move,
    onExternalIdentityOption: (ctx, target) => {
      const row = mark(ctx);
      if (!row || row.target !== target.seat || !ctx.ability.active || impaired(ctx)
        || ctx.effects.get(row.effectId)?.state !== 'active') return;
      return {
        identity: { seat: target.seat, role: 'gudiao', team: 'minion', alignment: 'evil' },
        accept: () => ctx.storyteller.decide(booleanRuling(
          target.seat + ' 号中了蛊毒。这次是否把他当作邪恶的蛊雕？', '登记为邪恶的蛊雕', '保持原身份')),
      };
    },
    onDusk: ctx => clearBmrMalady(ctx, 'guPoison'),
    onStatusChanged: (ctx, e) => synchronizeBmrMalady(ctx, e, mark(ctx)),
    onAbilityLost: async (ctx, e) => {
      await clearBmrMalady(ctx, 'guPoison');
      if (e.reason === 'roleChange') await ctx.update(d => { delete d.state.guCursor; delete d.state.guReversed; });
    },
  },
});
