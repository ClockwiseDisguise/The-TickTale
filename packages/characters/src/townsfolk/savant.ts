import type { CharacterPlugin, GameInformation, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { adjustableInformation, forcedFalseInformation, impaired, informationOverride } from '../ability/ability.js';
import { validateFakeInfo } from '../validation/fake-info.js';
import { actualDayUse, knowledgeWindow, privateVisitStages } from '../ability/day-knowledge.js';
type PrivateVisitEvent = Parameters<NonNullable<CharacterPlugin['hooks']['onPrivateVisit']>>[1];

async function visit(ctx: PluginContext, event: PrivateVisitEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || event.request.type !== 'savant' || ctx.clock.phase !== 'day' || !ctx.self.alive || ctx.ability.active === false || ctx.state.savantDay === ctx.clock.dayNumber) return;
  return ctx.action.run('information', async () => {
    const forced = forcedFalseInformation(ctx);
    const truthPolicy = forced ? 'bothFalse' : adjustableInformation(ctx) ? 'unrestricted' : 'oneTrue';
    const override = informationOverride(ctx);
    const schema = { parse(value: unknown): { message: GameInformation; truths: [boolean, boolean] } {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('博学者：需要两条信息与其真实性裁定');
      const { truths, ...content } = value as Record<string, unknown>;
      if (!Array.isArray(truths) || truths.length !== 2 || !truths.every(truth => typeof truth === 'boolean')) throw new Error('博学者：说书人必须分别标注两条信息的真假');
      if (truthPolicy === 'bothFalse' && truths.some(Boolean) || truthPolicy === 'oneTrue' && truths[0] === truths[1]) throw new Error('博学者：信息真假不符合当前能力约束');
      const message = validateFakeInfo(content);
      if (message.type !== 'savantStatements' || message.statements.some(statement => !statement.trim())) throw new Error('博学者：必须告知两条非空信息');
      return { message, truths: [truths[0]!, truths[1]!] };
    } };
    // Truth annotations are storyteller evidence only; schema strips them from the private receipt.
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: truthPolicy === 'bothFalse' ? '博学者：涡流要求两条信息都为假' : truthPolicy === 'oneTrue' ? '博学者：写下恰好一真一假的两条信息，并标注真假' : '博学者：写下两条信息并分别标注真假',
      form: { type: 'savantInformation', truthPolicy }, schema, ...(override ? { reference: override } : {}) });
    const message = answer.message;
    if (message.type !== 'savantStatements') throw new Error('博学者：无效的信息类型');
    if (ctx.ability.active === false || !ctx.self.alive) return;
    await ctx.update(draft => { draft.state.savantDay = ctx.clock.dayNumber; });
    ctx.action.rule({ type: 'information.rulingRecorded', reference: { truths: answer.truths }, policy: truthPolicy });
    await ctx.inform(message);
    ctx.action.resolve({ outcome: forced || impaired(ctx) ? 'ineffective' : 'effective', ...(forced ? { reason: 'vortox' } : impaired(ctx) ? { reason: 'impaired' } : {}) });
  });
}
export const savant = defineCharacter('savant', '博学者', { team: 'townsfolk', dayAbilities: {
  visits: [{ id: 'savant', matches: request => request.type === 'savant', stages: privateVisitStages }],
  actual: (ctx, id) => id === 'savant' ? actualDayUse(ctx, ctx.state.savantDay === ctx.clock.dayNumber ? 0 : 1) : undefined,
  project: view => { const { since, epoch } = knowledgeWindow(view); const usedToday = since.some(entry => entry.day === view.day && entry.event.type === 'information.received'
    && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'savantStatements'); return { abilities: [{ role: 'savant', epoch, remaining: usedToday ? 0 : 1, usedToday }] }; },
}, hooks: {
  onPrivateVisit: visit,
  onRevived: async ctx => { await ctx.update(draft => { delete draft.state.savantDay; }); },
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.savantDay; }); },
} });
