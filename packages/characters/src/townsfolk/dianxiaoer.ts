import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { adjustableInformation, forcedFalseInformation, impaired, playerRef } from '../ability/ability.js';
import { clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { planInformation } from '../ability/information-plan.js';

interface Guests extends BmrMaladyRecord { other: number; told: boolean }
const record = (ctx: PluginContext) => ctx.state.dianxiaoer as Guests | undefined;

// The first choice is private to the storyteller. Never encode that order in the message.
async function prepare(ctx: PluginContext) {
  if (record(ctx) || ctx.ability.mode === 'simulated') return;
  const good = ctx.players.filter(p => p.alignment === 'good');
  const pool = good.length >= 2 && !impaired(ctx) ? good : ctx.players;
  if (pool.length < 2) return;
  await ctx.action.run('drunk', async () => {
    const [target, other] = await ctx.storyteller.decide({
      type: 'choosePlayer', candidates: pool.map(playerRef), count: { min: 2, max: 2 },
      prompt: '店小二：依次选择醉酒者和另一位熟客，只有你知道谁醉酒。',
    });
    if (!target || !other) throw new Error('店小二需要两名不同的熟客');
    await ctx.update(draft => {
      const effectId = draft.effects.create({ target, kind: 'drunk', key: 'dianxiaoer-guest' });
      draft.state.dianxiaoer = { target: target.seat, other: other.seat, effectId, told: !ctx.self.alive } satisfies Guests;
      if (impaired(ctx) && target.seat !== ctx.self.seat) draft.effects.suspend(effectId, { reason: 'source-impaired' });
    });
  });
}

async function learn(ctx: PluginContext) {
  await prepare(ctx);
  const guests = record(ctx);
  if (!ctx.self.alive || guests?.told || ctx.state.dianxiaoerSimulated) return;
  await ctx.action.run('information', async () => {
    const seats = ctx.players.map(p => p.seat).sort((a, b) => a - b);
    const pairs = seats.flatMap((seat, i) => seats.slice(i + 1).map(other => ({
      type: 'dianxiaoerGuests' as const, players: [{ seat }, { seat: other }] as [{ seat: number }, { seat: number }],
    })));
    const includes = (pair: typeof pairs[number], seat: number) => pair.players.some(p => p.seat === seat);
    const candidates = guests ? pairs.filter(p => includes(p, guests.target)) : pairs;
    const messages = !guests || adjustableInformation(ctx) || forcedFalseInformation(ctx) ? candidates : candidates.filter(p => includes(p, guests.other));
    const answer = await planInformation(ctx, { prompt: '店小二：向本人展示两名熟客，不标注醉酒者', messages,
      reads: ctx.players.map(player => ({ player, reading: 'alignment' })),
      registrationEquivalence: identity => identity.alignment,
      evaluate: identities => messages.filter(pair => pair.players.every(p => identities.get(p.seat)?.alignment === 'good')),
    });
    await ctx.update(draft => {
      if (!guests) { draft.state.dianxiaoerSimulated = true; return; }
      const other = answer.type === 'dianxiaoerGuests' ? answer.players.find(p => p.seat !== guests.target)?.seat : undefined;
      draft.state.dianxiaoer = { ...guests, other: other ?? guests.other, told: true };
    });
  });
}

export const dianxiaoer = defineCharacter('dianxiaoer', '店小二', {
  team: 'townsfolk', firstNightOrder: 282, actsWhileDead: true,
  hooks: {
    onSetup: prepare, onFirstNight: learn,
    onNightSchedule: view => !(view.state.dianxiaoer as Guests | undefined)?.told && !view.state.dianxiaoerSimulated && view.nightNumber > 1
      ? [{ order: 282, onRevival: 'immediate', action: learn }] : [],
    onStatusChanged: (ctx, event) => synchronizeBmrMalady(ctx, event, record(ctx)),
    onAbilityLost: async (ctx, event) => {
      if (event.reason !== 'roleChange') return;
      await clearBmrMalady(ctx, 'dianxiaoer');
      await ctx.update(draft => { delete draft.state.dianxiaoerSimulated; });
    },
  },
});
