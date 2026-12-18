import type { NightContext } from '@ticktale/core';
import { forcedFalseInformation, impaired, playerRef } from '../ability/ability.js';
import { characterName } from '../define-character.js';
import { defineCharacter } from '../define-character.js';

async function learnBluffs(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.snitchStarted) return;
  await ctx.action.run('recognition', async () => {
    // First-acquisition information never waits for a later sober night.
    if (impaired(ctx)) {
      await ctx.update(draft => { draft.state.snitchStarted = true; });
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired' }); return;
    }
    const inPlay = new Set(ctx.players.map(player => player.role));
    const forced = forcedFalseInformation(ctx);
    const roles = ctx.scriptRoles.filter(role => (role.team === 'townsfolk' || role.team === 'outsider') && (forced || !inPlay.has(role.id)))
      .map(role => ({ ...role, name: characterName(role.id) ?? role.id }));
    const minions = ctx.players.filter(player => player.team === 'minion'
      && !(ctx.state.snitchInformed as readonly number[] | undefined)?.includes(player.seat));
    if (minions.length) {
      const groups = await ctx.storyteller.decide({ type: 'freeform', prompt: forced
        ? '请为每名爪牙选择 3 个善良角色，每组至少包含一个在场角色。'
        : '请为每名爪牙选择 3 个不在场的善良角色。',
        form: { type: 'bluffs', roles, count: 3, recipients: minions.map(p => p.seat) },
        schema: { parse(value: unknown): string[][] {
          if (!Array.isArray(value) || value.length !== minions.length) throw new Error('请为每名爪牙选择伪装角色。');
          return value.map(group => {
            if (!Array.isArray(group) || group.length !== 3 || new Set(group).size !== 3
              || !group.every(id => typeof id === 'string' && roles.some(role => role.id === id)))
              throw new Error('每组须选择 3 个不同的可用善良角色。');
            if (forced && !group.some(id => inPlay.has(id))) throw new Error('每组至少要包含一个在场角色。');
            return [...group];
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
