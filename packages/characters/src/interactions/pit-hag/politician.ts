import type { InteractionRule } from '@ticktale/core';
export const pitHagPolitician: InteractionRule = {
  id:'pit-hag-politician',participants:['pithag','politician'],revision:'djinn-3669-reviewed-20261208',
  source:{url:'https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669',checkedAt:'2026-12-08'},
  publicText:'麻脸巫婆把邪恶玩家变成政客后，该政客不能因自身能力变为善良。',support:'automatic',hooks:{
    onRoleChanged: async (ctx, event) => {
      if (ctx.ability.role === 'pithag' && ctx.ability.mode === 'actual' && event.after === 'politician' && event.beforeAlignment === 'evil')
        await ctx.gameFlags.set(`interaction.pit-hag-politician.${ctx.abilityInstanceIdFor(event.target)}`, true);
    },
    allowsAlignmentChange: (ctx, target, next) => ctx.ability.role === 'politician' && ctx.ability.mode === 'actual'
      && target.seat === ctx.self.seat && next === 'good'
      && ctx.gameFlags.get(`interaction.pit-hag-politician.${ctx.abilityInstanceIdFor(target)}`) === true ? false : undefined,
  },
};
