import { withDeathRequest } from '../ability/xizi-request.js';
import { STORYTELLER_SEAT, type NightContext, type PlayerRef, type PluginContext } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { informChangedRoles } from '../ability/role-mutation.js';
import { defineCharacter } from '../define-character.js';

const started = 'riot.nominations';
const storytellerVote = 'riot.storytellerVote';
function ready(ctx: PluginContext) {
  return ctx.self.alive && ctx.ability.mode === 'actual' && ctx.ability.active && !impaired(ctx);
}

// The third night is the last common night for the original Minions.
// Change them together so no new Riot receives an extra jinx choice.
async function convertMinions(ctx: NightContext) {
  if (!ready(ctx)) return;
  const changes = ctx.players.filter(p => p.team === 'minion').map(p => ({ seat: p.seat, nextRole: 'riot' }));
  if (!changes.length) return;
  await ctx.action.run('riotConversion', async () => {
    await informChangedRoles(ctx, await ctx.changeRoles(changes));
    ctx.action.resolve({ outcome: 'effective' });
  });
}

async function nominate(ctx: PluginContext, first?: PlayerRef) {
  if (ctx.clock.dayNumber !== 3 || !ready(ctx) || ctx.gameFlags.get(started)) return;
  await ctx.gameFlags.set(started, true);
  const withVote = !!ctx.interactions.informationPrerequisite(storytellerVote);
  await ctx.announce(withVote
    ? '暴乱开始。被提名的玩家立即死亡，并在三秒内提名一名存活玩家或说书人。提名说书人时照常投票。超时由说书人代为提名。'
    : '暴乱开始。被提名者立即死亡，并在三秒内提名一名存活玩家。超时由说书人代为提名。');
  if (first?.seat === STORYTELLER_SEAT) {
    if (withVote) await ctx.gameFlags.set(storytellerVote, true);
    return;
  }
  return continueRiot(ctx, withVote, first);
}

async function continueRiot(ctx: PluginContext, withVote: boolean, first?: PlayerRef, afterVote = false) {
  let target = first;
  let previous: number | undefined;
  for (;;) {
    const candidates = ctx.players.filter(p => p.alive).map(playerRef);
    if (!candidates.length) return;
    if (!target && previous !== undefined) {
      const choices = await ctx.collectChoices({
        seats: [previous], mode: 'parallel', visibility: 'public', timeoutMs: 3000,
        choiceContext: '暴乱提名', prompt: withVote ? '请立即提名一名存活玩家或说书人。' : '请立即提名一名存活玩家。',
        questionFor: () => withVote ? { type: 'option', options: [
          ...candidates.map(p => ({ id: p.seat + '号', label: p.seat + '号' })), { id: '说书人', label: '说书人' },
        ] } : { type: 'player', candidates },
      });
      const seat = choices.get(previous);
      if (withVote && seat === '说书人') {
        await ctx.gameFlags.set(storytellerVote, true);
        return { storytellerVoteBy: previous };
      }
      target = candidates.find(p => withVote ? p.seat + '号' === seat : p.seat === seat);
    }
    if (!target) {
      [target] = await ctx.storyteller.decide({ type: 'choosePlayer', candidates, count: { min: 1, max: 1 },
        prompt: previous !== undefined ? previous + '号未及时提名，请代为提名一名存活玩家。'
          : afterVote ? '处决说书人的投票未通过。请继续提名一名存活玩家。' : '无人发起提名。请提名一名存活玩家。' });
      if (!target) throw new Error('暴乱需要一名存活的被提名者');
      await ctx.announce('说书人提名了' + target.seat + '号。');
    }
    const result = await ctx.kill(target, { tags: ['demon-ability', 'pierce'] });
    for (const died of result.actuallyDied) await ctx.announceLife(died);
    if (await ctx.checkWin()) return;
    previous = target.seat;
    target = undefined;
  }
}

export const riot = defineCharacter('riot', '暴乱',withDeathRequest({
  team: 'demon',
  hooks: {
    onExecutionCommitted: (ctx, event) => ctx.interactions.emit({ type: 'executionCommitted', event }),
    winClaim: async (ctx, event) => {
      const claim = await ctx.interactions.winCondition(event);
      return claim && claim !== 'defer' ? claim : null;
    },
    onNightSchedule: view => view.nightNumber < 2 ? [] : [
      { order: 184, action: async ctx => { await ctx.interactions.emit({ type: 'night' }); } },
      ...(view.nightNumber === 3 ? [{ order: 400, action: convertMinions }] : []),
    ],
    passive: { expectedNightWake: ctx => ctx.interactions.forecastWakes().includes(ctx.self.seat) },
    onAbilityLost: async (ctx, event) => {
      if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.riotInteractions; });
    },
    onNomination: (ctx, event) => nominate(ctx, event.nominee),
    onPostVote: async (ctx, event) => {
      if (event.nominee.seat !== STORYTELLER_SEAT || !ready(ctx) || !ctx.gameFlags.get(storytellerVote)) return;
      // 暴乱可能有多名持有者，只有首位响应者继续这条提名链。
      await ctx.gameFlags.set(storytellerVote, false);
      if (event.result === 'passed') return { immediateExecution: event.nominee };
      await continueRiot(ctx, false, undefined, true);
    },
    onDusk: ctx => nominate(ctx),
  },
}));
