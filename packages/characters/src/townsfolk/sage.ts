import type { DeathEvent, GameInformation, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import { canReadWithoutPlayerKiller, demonKillerSeat } from '../ability/role-information.js';

async function killed(ctx: PluginContext, event: DeathEvent): Promise<void> {
  const sourceSeat = demonKillerSeat(ctx, event);
  if (sourceSeat === undefined) return;
  if (event.phase === 'day') {
    await ctx.update(draft => { draft.state.sagePending = sourceSeat; });
    return;
  }
  return learnKiller(ctx, sourceSeat);
}
async function learnKiller(ctx: PluginContext, sourceSeat: number, trigger: 'death' | 'selection' = 'death'): Promise<void> {
  const killer = ctx.players.find(player => player.seat === sourceSeat);
  if (!killer && !canReadWithoutPlayerKiller(ctx, sourceSeat)) return;
  return ctx.action.run('deathInformation', async () => {
    ctx.awakenSelf();
    const candidates = new Set(killer ? [killer.seat, ...await ctx.interactions.informationCandidates({ kind: 'demon-killer', killer })] : []);
    const messages: GameInformation[] = [];
    const truthful: GameInformation[] = [];
    for (let first = 0; first < ctx.players.length; first++) {
      for (let second = first + 1; second < ctx.players.length; second++) {
        const a = ctx.players[first]!; const b = ctx.players[second]!;
        const containsCandidate = candidates.has(a.seat) || candidates.has(b.seat);
        const message: GameInformation = { type: 'demonKillerAmongTwo', players: [informationRef(a), informationRef(b)],
          ...(trigger === 'selection' ? { trigger } : {}) };
        messages.push(message);
        if (containsCandidate) truthful.push(message);
      }
    }
    await planInformation(ctx, { prompt: '贤者：请选择要告知的两名玩家。', reads: [], messages,
      evaluate: () => truthful, consideredSeats: [...candidates],
      ...(candidates.size > 1 ? { referenceDetails: { killerSeat: sourceSeat, registeredKillers: [...candidates].filter(seat => seat !== sourceSeat) } } : {}) });
  });
}
export const sage = defineCharacter('sage', '贤者', { team: 'townsfolk', order: 232, actsWhileDead: true, hooks: {
  onDeath: killed,
  onDeathRevealed: async (ctx,event) => {
    if (event.phase === 'night') await killed({...ctx,ability:{...ctx.ability,mode:'simulated',impaired:true}},event);
  },
  onAbilityTriggered: async (ctx, event) => {if (event.kind === 'nightBenefit') await learnKiller(ctx, event.source.seat, 'selection');},
  onRevived: async ctx => { await ctx.update(draft => { delete draft.state.sagePending; }); },
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.sagePending; }); },
  onNightSchedule: view => typeof view.state.sagePending !== 'number' ? [] : [{ order: 232, action: async ctx => {
    const sourceSeat = ctx.state.sagePending;
    if (typeof sourceSeat !== 'number') return;
    await ctx.update(draft => { delete draft.state.sagePending; });
    await learnKiller(ctx, sourceSeat);
  } }],
} });
