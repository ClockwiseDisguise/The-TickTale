import type { InteractionRule } from '@ticktale/core';
import { demonNightBenefit } from './leviathan/night-benefit.js';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { hasSpareVillageIdiotToken } from '../townsfolk/village-idiot.js';

function policy(id:string, purpose:string):InteractionRule {
  return { ...getInteractionDescription(id),hooks:{
    informationPrerequisite:(_ctx,kind) => kind === purpose ? true : undefined,
  }};
}

function incompatible(role:string,initialOnly=false): InteractionRule {
  const id = role === 'gudiao' ? 'gudiao-xizi' : 'xizi-'+role;
  return {...getInteractionDescription(id),hooks:{
    setupAllowed:view => !view.seats.some(p => p.role === role) || !view.seats.some(p => p.role === 'xizi'),
    ...(!initialOnly ? {allowsRoleChange:(ctx,target,nextRole) => {
      const other = nextRole === 'xizi' ? role : nextRole === role ? 'xizi' : undefined;
      if (other && ctx.players.some(p => p.seat !== target.seat && p.role === other)) return false;
      return undefined;
    }} : {}),
  }};
}

export const huadengFinalInteractions: InteractionRule[] = [
  ...['spy','godfather','eviltwin','pithag','widow','marionette','wraith','summoner','gudiao'].map(id => incompatible(id)),
  incompatible('lordoftyphon',true), incompatible('kazali',true),
  ...['riot','legion','leviathan','pukka','zombuul','yaggababble'].map(id => policy('xizi-'+id,'xizi.request.'+id)),
  ...['goblin','fearmonger'].map(id => policy('xizi-'+id,'xizi.exempt.'+id+'-executed')),
  ...['scarlet-woman','eviltwin','mastermind'].map(id => policy('taowu-'+id,'taowu.exclude.'+id)),
  policy('taowu-organgrinder','taowu.conceal'),
  policy('taowu-marionette','taowu.marionette'),
  ...['snakecharmer','barber'].map(id => policy('taowu-'+id,'carrySilence.taowu.'+id)),
  ...['hatter','pithag','engineer'].map((id):InteractionRule => ({
    ...getInteractionDescription('taowu-'+id),hooks:{
      onRoleChanged:async (ctx,event) => {
        if (event.before !== 'taowu' || ctx.ability.role !== id || !event.silencedSeats?.length) return;
        for (const seat of event.silencedSeats) {
          const target = ctx.players.find(p => p.seat === seat);
          if (target?.alive) await ctx.kill(target);
        }
        return true;
      },
    },
  })),
  policy('limao-professor','limao.professor'),
  policy('limao-banshee','limao.banshee'),
  policy('limao-boffin','limao.boffin'),
  policy('mengpo-scarlet-woman','mengpo.scarlet'),
  policy('mengpo-poppygrower','mengpo.poppygrower'),
  demonNightBenefit('leviathan-limao','limao'),
  demonNightBenefit('riot-limao','limao'),
  ...['goblin','marionette','vizier'].map(id => policy('guhuoniao-'+id,'guhuoniao.block.'+id)),
  ...['mastermind','psychopath','exorcist','eviltwin','summoner','wraith'].map(id => policy('guhuoniao-'+id,'guhuoniao.'+id)),
  { ...getInteractionDescription('wudaozhe-villageidiot'), hooks:{
    characterCandidates:(ctx,q) => ctx.ability.role === 'wudaozhe' && q.purpose === 'enlighten'
      && hasSpareVillageIdiotToken(ctx) ? ['villageidiot'] : [],
  }},
];
