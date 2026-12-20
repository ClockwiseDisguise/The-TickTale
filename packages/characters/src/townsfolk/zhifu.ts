import { defineCharacter } from '../define-character.js';
import { planInformation } from '../ability/information-plan.js';

export const zhifu = defineCharacter('zhifu', '知府', {
  team: 'townsfolk', order: 310,
  hooks: {
    onNight: ctx => ctx.action.run('information', async () => {
      const yes = ctx.history.deaths.some(death => death.day === ctx.clock.dayNumber
        && (death.team === 'outsider' || death.team === 'minion' || death.team === 'demon'));
      await planInformation(ctx, {
        prompt: '知府：今天白天及今晚是否有外来者、爪牙或恶魔死亡？',
        reads: [], evaluate: () => [{ type: 'zhifuDeath', yes }],
        messages: [{ type: 'zhifuDeath', yes: false }, { type: 'zhifuDeath', yes: true }],
      });
    }),
  },
});
