import { defineCharacter } from '../define-character.js';
import { STORYTELLER_SEAT } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { knowledgeWindow } from '../ability/day-knowledge.js';

export const golem = defineCharacter('golem', '魔像', {
  team: 'outsider',
  dayAbilities: { publicPolicy: view => {
    const lastIdentity = view.entries.findLast(entry => entry.event.type === 'information.received'
      && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'identity');
    const identity = lastIdentity?.event.type === 'information.received' && lastIdentity.event.actualMessage.type === 'identity'
      ? lastIdentity.event.actualMessage.role : undefined;
    const window = knowledgeWindow({ ...view, role: 'golem' });
    const acquired = window.since.findLast(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === view.seat
      && 'roles' in entry.event.selection && Array.isArray(entry.event.selection.roles) && entry.event.selection.roles.includes('golem')
      || entry.event.type === 'choice.made' && entry.event.chooserSeat === view.seat && entry.event.displayRole === 'philosopher'
      && 'role' in entry.event.selection && entry.event.selection.role === 'golem'
      || entry.event.type === 'information.received' && entry.event.recipientSeat === view.seat
      && entry.event.actualMessage.type === 'abilityGrant' && entry.event.actualMessage.direction === 'received'
      && entry.event.actualMessage.role === 'golem');
    if (identity !== 'golem' && !acquired && !(identity === 'hermit' && view.scriptRoles?.includes('golem'))) return;
    const { since } = knowledgeWindow({ ...view, role: 'golem', ...(acquired ? { origin: acquired } : {}) });
    if (since.some(entry => entry.event.type === 'nomination.made' && entry.event.nominator === view.seat)) return { maxNominationsPerDay: 0 };
  } },
  hooks: {
    passive: { dayPolicy: (ctx, target) => target.seat === ctx.self.seat && ctx.state.golemNominated === true
      ? { maxNominationsPerDay: 0 } : undefined },
    onNomination: async (ctx, event) => {
      if (event.nominator.seat !== ctx.self.seat || !ctx.ability.active || ctx.state.golemNominated === true) return;
      await ctx.update(draft => { draft.state.golemNominated = true; });
      if (event.nominee.seat === STORYTELLER_SEAT || impaired(ctx)) return;
      await ctx.action.run('nominationKill', async () => {
        if ((await ctx.registration.identity(event.nominee, 'team', 'selectedRole')).team !== 'demon') {
          const result = await ctx.kill(event.nominee);
          for (const player of result.actuallyDied) await ctx.announceLife(player);
        }
      });
    },
    onRevived: async ctx => { await ctx.update(draft => { delete draft.state.golemNominated; }); },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.golemNominated; }); },
  },
});
