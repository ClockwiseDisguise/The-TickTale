import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

import { eligibleMortician } from '../outsiders/rulianshi.js';
import { reconcileMortician } from './scarlet-woman/al-hadikhia.js';

export const huadengInteractions: InteractionRule[] = [
  { ...getInteractionDescription('zhen-banxian'), hooks: {
    preventsChoiceRedirect: (ctx, purpose, role) => ctx.ability.role === 'zhen' && purpose === 'role' && role === 'banxian',
  } },
  ...['banxian', 'shijie', 'qianke'].map(source => ({
    ...getInteractionDescription('lleech-' + source),
    hooks: { preventsChoiceRedirect: (ctx, purpose, role) => ctx.ability.role === 'lleech' && purpose === 'host' && role === source },
  } satisfies InteractionRule)),
  { ...getInteractionDescription('rulianshi-scarlet-woman'), hooks: {
    allowsSuccession: (ctx, { event }) => event && eligibleMortician(ctx, event) ? false : undefined,
  } },
  { ...getInteractionDescription('rulianshi-alhadikhia'), hooks: {
    onRoleChanged: async (ctx, event) => {
      const key = 'rulianshi.alhadikhia';
      const seats = (ctx.gameFlags.get(key) as number[] | undefined) ?? [];
      if (event.after === 'alhadikhia') {
        if (event.before === 'rulianshi') await ctx.gameFlags.set(key, [...seats, event.target.seat]);
        if (event.before !== 'rulianshi' && !seats.length) return;
        await reconcileMortician(ctx);
        return true;
      }
      if (event.before === 'alhadikhia' && seats.includes(event.target.seat)) {
        await ctx.gameFlags.set(key, seats.filter(s => s !== event.target.seat));
        return true;
      }
    },
  } },
  { ...getInteractionDescription('rulianshi-lil-monsta'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'rulianshi' && kind === 'rulianshi.caretaker' ? true : undefined,
  } },
  { ...getInteractionDescription('rulianshi-lleech'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'rulianshi' && kind === 'rulianshi.host' ? true : undefined,
    interceptDeathLink: async (ctx, event) => {
      if (ctx.ability.role !== 'lleech' || !event.tags.includes('execution')) return false;
      const pending = ctx.gameFlags.get('rulianshi.host') as {original:number;night:number} | undefined;
      if (!(pending?.original === ctx.self.seat && pending.night === ctx.clock.nightNumber) && !eligibleMortician(ctx, event)) return false;
      await ctx.update(d => { d.state.hostExecutionNight = ctx.clock.nightNumber; });
      return true;
    },
  } },
  { ...getInteractionDescription('yinluren-chambermaid'), hooks: {
    forecastWakes: ctx => ctx.ability.role === 'chambermaid'
      ? ctx.abilityProviders('yinluren').filter(p => ctx.nightExpectedAwakened.includes(p.seat)).map(p => p.seat) : [],
  } },
  { ...getInteractionDescription('yinluren-mathematician'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'yinluren' && kind === 'yinluren.mathematician' ? true : undefined,
  } },
  { ...getInteractionDescription('zhen-poppygrower'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'zhen' && kind === 'zhen.noPoison.poppygrower' ? true : undefined,
  } },
  { ...getInteractionDescription('dianyuzhang-summoner'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'summoner' && kind === 'summoner.dianyuzhang' ? true : undefined,
  } },
];
