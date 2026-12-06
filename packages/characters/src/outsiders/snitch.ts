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
    const minions = ctx.players.filter(player => player.team === 'minion');
    for (const minion of minions) {
      if ((ctx.state.snitchInformed as readonly number[] | undefined)?.includes(minion.seat)) continue;
      const bluffs = await ctx.storyteller.decide({ type: 'freeform', prompt: forced
        ? `涡流：告密者能力来自镇民，为${minion.seat}号爪牙选择三个不同善良角色，至少一个必须在场，使“不在场角色”的信息为假`
        : `告密者：为${minion.seat}号爪牙选择三个不在场的善良角色作为伪装`,
        form: { type: 'bluffs', roles, count: 3 },
        schema: { parse(value: unknown): string[] {
          if (!Array.isArray(value) || value.length !== 3 || new Set(value).size !== 3
            || !value.every(id => typeof id === 'string' && roles.some(role => role.id === id))) {
            throw new Error('告密者：必须选择三个不同的合法本剧本善良角色');
          }
          if (forced && !value.some(id => inPlay.has(id))) throw new Error('涡流：告密者必须提供至少一个在场角色，使伪装信息为假');
          return [...value];
        } },
      });
      await ctx.informAbilityPlayer(playerRef(minion), { type: 'demonBluffs', bluffs });
      await ctx.update(draft => { draft.state.snitchInformed = [...(draft.state.snitchInformed as number[] | undefined ?? []), minion.seat]; });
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
