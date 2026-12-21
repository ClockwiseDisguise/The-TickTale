import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired } from '../ability/ability.js';
import { secretTextQuestion } from '../ability/storyteller-questions.js';

interface MezephelesRecord { word: string; phraseKey: string; pendingConvertSeat?: number; spent: boolean; }
const record = (ctx: PluginContext) => ctx.state.mezepheles as MezephelesRecord | undefined;
async function initialize(ctx: NightContext): Promise<void> {
  if (record(ctx) || !ctx.self.alive || !ctx.ability.active) return;
  const phraseKey = `mezepheles.word:${ctx.ability.instanceId}`;
  await ctx.action.run('secretWord', async () => {
    const word = await ctx.storyteller.decide(secretTextQuestion('给灵言师选一个不容易被无意说出的词。', phraseKey, {
      label: '秘密词', maxLength: 200, multiline: false, submitLabel: '告知灵言师',
    }));
    await ctx.update(d => { d.state.mezepheles = { word, phraseKey, spent: false } satisfies MezephelesRecord; });
    await ctx.inform({ type: 'secretWord', word });
    ctx.action.resolve({ outcome: 'effective' });
  });
}
async function convert(ctx: NightContext): Promise<void> {
  if (!record(ctx)) { await initialize(ctx); return; }
  const current = record(ctx)!;
  if (current.spent || current.pendingConvertSeat === undefined || !ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('conversion', async () => {
    await confirmAction(ctx, { action: 'convert', targets: [current.pendingConvertSeat!], impaired: impaired(ctx) });
    if (!ctx.self.alive || !ctx.ability.active || record(ctx)?.pendingConvertSeat !== current.pendingConvertSeat || record(ctx)?.spent) return;
    await ctx.update(d => { (d.state.mezepheles as MezephelesRecord).spent = true; });
    const target = ctx.players.find(p => p.seat === current.pendingConvertSeat);
    if (impaired(ctx) || !target) { ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: current.pendingConvertSeat }); return; }
    await ctx.changeAlignment(target, 'evil');
    if (ctx.players.find(p => p.seat === target.seat)?.alignment === 'evil') await ctx.informAbilityPlayer(target, { type: 'alignment', alignment: 'evil' });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}
export const mezepheles = defineCharacter('mezepheles', '灵言师', { team: 'minion', firstNightOrder: 108, order: 108,
  hooks: {
    passive: { abilitySpent:ctx => record(ctx)?.spent === true },
    onFirstNight: initialize, onNight: convert,
    onNightSchedule: view => view.state.mezepheles || view.nightNumber === 1 && !view.revived ? [] : [{ order: 108, onRevival: 'immediate', action: initialize }],
    onPhraseTriggered: async (ctx, event) => {
      const current = record(ctx);
      if (!current || current.spent || current.pendingConvertSeat !== undefined || event.phraseKey !== current.phraseKey || !ctx.self.alive || !ctx.ability.active || ctx.ability.mode !== 'actual') return;
      // Being impaired while the word is spoken does not erase the first good speaker.
      const identity = await ctx.registration.identity(event.player, 'alignment', 'selectedRole');
      if (identity.alignment !== 'good') return;
      await ctx.update(d => { (d.state.mezepheles as MezephelesRecord).pendingConvertSeat = event.player.seat; });
    },
    onAbilityLost: async (ctx, event) => { await ctx.update(d => {
      if (event.reason === 'roleChange') delete d.state.mezepheles;
      else if (d.state.mezepheles) delete (d.state.mezepheles as MezephelesRecord).pendingConvertSeat;
    }); },
    onRevived: async ctx => { await ctx.update(d => { delete d.state.mezepheles; }); },
  },
});
