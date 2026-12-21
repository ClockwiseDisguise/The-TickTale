import type { NightContext } from '@ticktale/core';
import { forcedFalseInformation, impaired, playerRef } from '../ability/ability.js';
import { bluffPool } from '../ability/bluffs.js';
import { defineCharacter } from '../define-character.js';

async function learnBluffs(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.snitchStarted) return;
  await ctx.action.run('recognition', async () => {
    // First-acquisition information never waits for a later sober night.
    if (impaired(ctx)) {
      await ctx.update(draft => { draft.state.snitchStarted = true; });
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired' }); return;
    }
    const forced = forcedFalseInformation(ctx);
    const { roles, count, parse: parseGroup, inPlay } = bluffPool(ctx, forced);
    const minions = ctx.players.filter(player => player.team === 'minion'
      && !(ctx.state.snitchInformed as readonly number[] | undefined)?.includes(player.seat));
    if (minions.length) {
      if (!count || (forced && !roles.some(role => inPlay.has(role.id)))) {
        await ctx.update(draft => { draft.state.snitchStarted = true; });
        ctx.action.resolve({ outcome: 'noChange', reason: 'targetIneligible' });
        return;
      }
      const groups = await ctx.storyteller.decide({ type: 'freeform', prompt: forced
        ? `请为每名爪牙选择 ${count} 个善良角色，每组至少包含一个在场角色。`
        : `请为每名爪牙选择 ${count} 个不在场的善良角色。`,
        form: { type: 'bluffs', roles, count, recipients: minions.map(p => p.seat) },
        schema: { parse(value: unknown): string[][] {
          if (!Array.isArray(value) || value.length !== minions.length) throw new Error('请为每名爪牙选择伪装角色。');
          return value.map(entry => {
            const group = parseGroup(entry);
            if (forced && !group.some(id => inPlay.has(id))) throw new Error('每组至少要包含一个在场角色。');
            return group;
          });
        } },
      });
      for (const [index, minion] of minions.entries()) {
        await ctx.informAbilityPlayer(playerRef(minion), { type: 'demonBluffs', bluffs: groups[index]! });
        await ctx.update(draft => { draft.state.snitchInformed = [...(draft.state.snitchInformed as number[] | undefined ?? []), minion.seat]; });
      }
    }
    await ctx.update(draft => { draft.state.snitchStarted = true; });
    ctx.action.resolve({ outcome: forced ? 'ineffective' : 'effective', ...(forced ? { reason: 'vortox' } : {}) });
  });
}

/** 告密者：爪牙获得开局认知；局中新获此能力时同样告知一次。 */
export const snitch = defineCharacter('snitch', '告密者', { team: 'outsider', firstNightOrder: 22, hooks: {
  onFirstNight: learnBluffs,
  onRevived: async ctx => { await ctx.update(draft => { delete draft.state.snitchStarted; delete draft.state.snitchInformed; }); },
  onNightSchedule: view => view.state.snitchStarted || view.nightNumber === 1 && !view.revived ? []
    : [{ order: 22, onRevival: 'immediate', action: learnBluffs }],
  onAbilityLost: async (ctx, event) => {
    if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.snitchStarted; delete draft.state.snitchInformed; });
  },
} });
