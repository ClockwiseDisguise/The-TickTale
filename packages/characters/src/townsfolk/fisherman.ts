import type { CharacterPlugin, GameInformation, PluginContext } from '@ticktale/core';
import { adjustableInformation, forcedFalseInformation, impaired, impairmentCause, informationOverride } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { validateFakeInfo } from '../validation/fake-info.js';
import { actualDayUse, knowledgeWindow, privateVisitStages } from '../ability/day-knowledge.js';

type PrivateVisitEvent = Parameters<NonNullable<CharacterPlugin['hooks']['onPrivateVisit']>>[1];

async function visit(ctx: PluginContext, event: PrivateVisitEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.request.type !== 'fisherman' || ctx.clock.phase !== 'day'
    || !ctx.self.alive || !ctx.ability.active || (ctx.state.usesRemaining?.fisherman ?? 1) <= 0) return;
  await ctx.action.run('information', async () => {
    const forced = forcedFalseInformation(ctx);
    const truthPolicy = forced ? 'unhelpful' : adjustableInformation(ctx) ? 'unrestricted' : 'helpful';
    const override = informationOverride(ctx);
    const schema = { parse(value: unknown): { message: Extract<GameInformation, { type: 'fishermanAdvice' }>; helpsTeamWin: boolean } {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('渔夫：需要建议及其是否有助本阵营获胜的裁定');
      const { helpsTeamWin, ...content } = value as Record<string, unknown>;
      if (typeof helpsTeamWin !== 'boolean') throw new Error('渔夫：说书人必须标注建议是否有助当前阵营获胜');
      if (truthPolicy === 'helpful' && !helpsTeamWin || truthPolicy === 'unhelpful' && helpsTeamWin) {
        throw new Error('渔夫：建议不符合当前能力约束');
      }
      const message = validateFakeInfo(content);
      if (message.type !== 'fishermanAdvice') throw new Error('渔夫：必须提供非空建议');
      return { message, helpsTeamWin };
    } };
    // Strategy quality is a storyteller judgement; the private receipt contains only advice.
    const answer = await ctx.storyteller.decide({
      type: 'freeform',
      prompt: `请向渔夫提供一条行动建议，并裁定是否有助当前${ctx.self.alignment === 'good' ? '善良' : '邪恶'}阵营获胜。${
        truthPolicy === 'helpful' ? '建议必须有助本阵营获胜。' : truthPolicy === 'unhelpful' ? '涡流要求建议不能有助本阵营获胜，可以是无用建议。' : '建议可好可坏。'}`,
      form: { type: 'fishermanAdvice', alignment: ctx.self.alignment, truthPolicy, maxLength: 4096 },
      schema,
      reference: { alignment: ctx.self.alignment, truthPolicy, ...override, ...(truthPolicy === 'unrestricted' && impaired(ctx) ? { impairment: impairmentCause(ctx) ?? null } : {}) },
    });
    if (!ctx.ability.active || !ctx.self.alive) return;
    await ctx.update(draft => { draft.state.usesRemaining = { ...draft.state.usesRemaining, fisherman: 0 }; });
    ctx.action.rule({ type: 'rule.applied', rule: 'abilityConsumed' });
    ctx.action.rule({ type: 'information.rulingRecorded', reference: { helpsTeamWin: answer.helpsTeamWin, alignment: ctx.self.alignment }, policy: truthPolicy });
    await ctx.inform(answer.message);
    ctx.action.resolve({ outcome: forced || impaired(ctx) ? 'ineffective' : 'effective',
      ...(forced ? { reason: 'vortox' } : impaired(ctx) ? { reason: 'impaired' } : {}) });
  });
}

/** 渔夫：每局一次白天私访，建议质量交由说书人裁定。 */
export const fisherman = defineCharacter('fisherman', '渔夫', { team: 'townsfolk', dayAbilities: {
  visits: [{ id: 'fisherman', matches: request => request.type === 'fisherman', stages: privateVisitStages }],
  actual: (ctx, id) => id === 'fisherman' ? actualDayUse(ctx, ctx.state.usesRemaining?.fisherman ?? 1) : undefined,
  project: view => { const { since, epoch } = knowledgeWindow(view); return { abilities: [{ role: 'fisherman', epoch,
    remaining: since.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'fishermanAdvice') ? 0 : 1 }] }; },
}, hooks: { onPrivateVisit: visit } });
