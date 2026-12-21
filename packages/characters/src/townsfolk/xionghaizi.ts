import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { chooseTownsfolk, updateMischief } from '../ability/role-information.js';

async function play(ctx: NightContext) {
  await ctx.action.run('mischief',async () => {
    const role = await chooseTownsfolk(ctx,'熊孩子：选择一个镇民角色，令其能力在下个黄昏前产生错误信息。');
    const eligible = !!role && ctx.ability.active && !impaired(ctx);
    await updateMischief(ctx,eligible ? role : undefined);
    ctx.action.resolve({outcome:eligible ? 'scheduled':'ineffective'});
  });
}

export const xionghaizi = defineCharacter('xionghaizi','熊孩子',{
  team:'townsfolk', firstNightOrder:120, order:92,
  hooks:{ onFirstNight:play, onNight:play, onDusk:ctx => updateMischief(ctx), onAbilityLost:ctx => updateMischief(ctx) },
});
