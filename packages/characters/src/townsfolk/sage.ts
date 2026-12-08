import type { DeathEvent, GameInformation, InformationForm, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { forcedFalseInformation, impaired, informationRef } from '../ability/ability.js';
import { informationSchema } from '../validation/fake-info.js';

async function killed(ctx: PluginContext, event: DeathEvent): Promise<void> {
  if (!event.tags.includes('demon-ability') || event.sourceSeat === null) return;
  if (event.phase === 'day') {
    await ctx.update(draft => { draft.state.sagePending = event.sourceSeat; });
    return;
  }
  return learnKiller(ctx, event.sourceSeat);
}
async function learnKiller(ctx: PluginContext, sourceSeat: number): Promise<void> {
  const killer = ctx.players.find(player => player.seat === sourceSeat);
  if (!killer) return;
  return ctx.action.run('deathInformation', async () => {
    ctx.awakenSelf();
    const candidates = new Set([killer.seat, ...await ctx.interactions.informationCandidates({ kind: 'demon-killer', killer })]);
    const forced = forcedFalseInformation(ctx);
    const choices: GameInformation[] = [];
    let truth: GameInformation | undefined;
    for (let first = 0; first < ctx.players.length; first++) {
      for (let second = first + 1; second < ctx.players.length; second++) {
        const a = ctx.players[first]!; const b = ctx.players[second]!;
        const containsCandidate = candidates.has(a.seat) || candidates.has(b.seat);
        const message: GameInformation = { type: 'demonKillerAmongTwo', players: [informationRef(a), informationRef(b)] };
        if (containsCandidate) truth ??= message;
        if (forced ? !containsCandidate : impaired(ctx) || containsCandidate) choices.push(message);
      }
    }
    if (!truth || !choices.length) throw new Error('贤者：没有符合杀人恶魔约束的玩家组合');
    const form: InformationForm = { type: 'information', shape: 'choice', choices, editable: true, targets: [], value: truth };
    const schema = informationSchema(form);
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: forced ? '贤者：涡流要求两人均不符合杀人恶魔的登记结果' : '贤者：选择告知的两人；正常信息必须包含杀死贤者的恶魔或可登记为该恶魔的玩家', form, schema, reference: { reason: forced ? 'vortox' : impaired(ctx) ? 'malady' : 'information', truth } });
    await ctx.inform(schema.parse(answer));
    ctx.action.resolve({ outcome: forced || impaired(ctx) ? 'ineffective' : 'effective', referenceMessage: truth, consideredSeats: [...candidates], ...(forced ? { reason: 'vortox' } : impaired(ctx) ? { reason: 'impaired' } : {}) });
  });
}
export const sage = defineCharacter('sage', '贤者', { team: 'townsfolk', order: 232, actsWhileDead: true, hooks: {
  onDeath: killed,
  onAbilityTriggered: async (ctx, event) => {if (event.kind === 'nightBenefit') await learnKiller(ctx, event.source.seat);},
  onRevived: async ctx => { await ctx.update(draft => { delete draft.state.sagePending; }); },
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.sagePending; }); },
  onNightSchedule: view => typeof view.state.sagePending !== 'number' ? [] : [{ order: 232, action: async ctx => {
    const sourceSeat = ctx.state.sagePending;
    if (typeof sourceSeat !== 'number') return;
    await ctx.update(draft => { delete draft.state.sagePending; });
    await learnKiller(ctx, sourceSeat);
  } }],
} });
