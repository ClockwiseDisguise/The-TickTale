import { characterName, defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { snvDemonKill } from '../ability/snv-conditions.js';
import { booleanRuling } from '../ability/storyteller-questions.js';

export const guhuoniao = defineCharacter('guhuoniao','姑获鸟',{
  team:'demon',order:196,
  hooks:{
    onNight:ctx => snvDemonKill(ctx,'姑获鸟'),
    onOtherDeath:async (ctx,event) => {
      const dead = event.deceasedIdentity;
      if (!ctx.ability.active || impaired(ctx) || !event.tags.includes('execution') || dead?.team !== 'minion'
        || ctx.state.giftUsed === ctx.ability.instanceId || ctx.interactions.informationPrerequisite('guhuoniao.block.'+dead.role)) return;
      await ctx.action.run('inherit',async () => {
        const wraith = dead.role === 'wraith' && ctx.interactions.informationPrerequisite('guhuoniao.wraith');
        const take = await ctx.storyteller.decide(booleanRuling(wraith ? '姑获鸟：是否让亡魂自行保留能力？'
          : '姑获鸟：是否秘密授予刚被处决的'+characterName(dead.role)+'能力？',wraith?'由亡魂保留':'授予能力','放弃'));
        if (!take || !ctx.ability.active || impaired(ctx)) {ctx.action.resolve({outcome:'passed'});return;}
        if (wraith) await ctx.retainAbility(event.player,['minion'],{persistAfterSourceDeath:true});
        else {
          const keep = dead.role === 'mastermind' && ctx.interactions.informationPrerequisite('guhuoniao.mastermind') === true;
          await ctx.grantAbility!({role:dead.role,hiddenFromOwner:true,impairmentMode:'owner',persistAfterOwnerDeath:keep,persistAfterGranterDeath:keep});
          await ctx.update(d => {d.state.giftUsed=ctx.ability.instanceId;});
        }
        ctx.action.resolve({outcome:'effective',targetSeat:event.player.seat});
      });
    },
  },
});
