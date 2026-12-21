import { exchangeOnDeath } from '../ability/limao.js';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';

const announcement = (seat: number) => `${seat}号的报丧女妖能力已触发：该玩家已死亡，此后每天可提名两次，每轮可投0/1/2票。`;
const activation = 'banshee.activation';
const policy = { allowWhileDead: true, maxNominationsPerDay: 2, maxVotesPerNomination: 2, consumeDeadVote: false } as const;
export const banshee = defineCharacter('banshee', '报丧女妖', {
  team: 'townsfolk', order: 242, actsWhileDead: true,
  dayAbilities: { publicPolicy: view => {
    const trigger = view.entries.findLastIndex(entry => entry.event.type === 'ability.announced'
      && entry.event.fact?.key === activation && entry.event.fact.seat === view.seat && entry.event.fact.value === true);
    if (trigger < 0) return;
    const reset = view.entries.findLastIndex(entry => entry.event.type === 'life.announced' && entry.event.seat === view.seat && entry.event.alive
      || entry.event.type === 'information.received' && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'identity');
    return trigger > reset ? policy : undefined;
  } },
  hooks: {
    onDeath: async (ctx, event) => {
      if (!ctx.ability.active || impaired(ctx) || !event.tags.includes('demon-ability') || ctx.state.bansheeActive === true) return;
      if (exchangeOnDeath(ctx,event) && ctx.interactions.informationPrerequisite('limao.banshee')) return;
      await ctx.update(draft => { draft.state.bansheeActive = true; });
      await ctx.announceLife(ctx.self);
      await ctx.announce(announcement(ctx.self.seat), {key: activation, seat: ctx.self.seat, value: true});
    },
    onRevived: async ctx => { await ctx.update(draft => { delete draft.state.bansheeActive; }); },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.bansheeActive; }); },
    passive: { dayPolicy: (ctx, target) => target.seat === ctx.self.seat && !ctx.self.alive
      && ctx.ability.active && !impaired(ctx) && ctx.state.bansheeActive === true ? policy : undefined },
  },
});
