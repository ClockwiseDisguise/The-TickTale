import type { NightContext, PluginContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { confirmAction, impaired } from '../ability/ability.js';
import { chooseBmrDrunk, clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';

interface CourtierRecord extends BmrMaladyRecord {
  remainingDusks: number;
}
const record = (ctx: PluginContext) => ctx.state.courtier as CourtierRecord | undefined;
const clear = (ctx: PluginContext) => clearBmrMalady(ctx, 'courtier');

/** 时限按黄昏推进，即使来源醉毒暂停效果也照常扣减。 */
async function advanceDuration(ctx: PluginContext): Promise<void> {
  const current = record(ctx);
  if (!current) return;
  if (current.remainingDusks <= 1) return clear(ctx);
  await ctx.update(draft => { (draft.state.courtier as CourtierRecord).remainingDusks--; });
}

async function chooseCharacter(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || (ctx.state.usesRemaining?.courtier ?? 1) <= 0) return;
  return ctx.action.run('inebriate', async () => {
    const role = await ctx.choose.role({
      prompt: '侍臣：选择一个剧本角色使其醉酒三天三夜，或留空保留本局唯一一次能力',
      candidates: ctx.scriptRoles.map(role => ({ ...role, name: characterName(role.id) ?? role.id })), optional: true,
    });
    if (!role) {
      await confirmAction(ctx, { action: 'inebriate', outcome: 'passed', targets: [] });
      ctx.action.resolve({ outcome: 'passed' });
      return;
    }
    const matching = ctx.players.filter(player => player.role === role.id);
    const target = matching.length > 1
      ? await chooseBmrDrunk(ctx, matching, '侍臣：同一角色有多名玩家，指定其中一名醉酒')
      : matching[0];
    if (matching.length <= 1) await confirmAction(ctx, { action: 'inebriate', role: role.id, targets: target ? [target.seat] : [], impaired: impaired(ctx), ...(target ? ctx.preview.effect(target, 'drunk') : {}) });
    await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, courtier: 0 }; });
    ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
    if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired' });
      return;
    }
    if (!target || !ctx.players.some(player => player.seat === target.seat && player.role === role.id)) {
      ctx.action.resolve({ outcome: 'noChange' });
      return;
    }
    await ctx.update(draft => {
      const effectId = draft.effects.create({ target, kind: 'drunk', key: 'courtier-drunk' });
      draft.state.courtier = { target: target.seat, effectId, remainingDusks: 3 } satisfies CourtierRecord;
    });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

export const courtier = defineCharacter('courtier', '侍臣', {
  team: 'townsfolk', firstNightOrder: 68, order: 68,
  hooks: {
    onFirstNight: chooseCharacter, onNight: chooseCharacter, onDusk: advanceDuration, onAbilityLost: clear,
    onStatusChanged: (ctx, event) => synchronizeBmrMalady(ctx, event, record(ctx)),
  },
});
