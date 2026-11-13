import { defineCharacter } from '../define-character.js';
import { learnTwoPlayersOneRole } from '../ability/first-night-info.js';

/** 洗衣妇：首夜得知两名玩家与一个镇民角色，两名玩家之一是该角色。 */
export const washerwoman = defineCharacter('washerwoman', '洗衣妇', {
  team: 'townsfolk',
  firstNightOrder: 126,
  hooks: {
    onFirstNight: async (ctx) => {
      await learnTwoPlayersOneRole(ctx, {
        team: 'townsfolk',
        absentType: 'noTownsfolk',
        roleName: '洗衣妇',
      });
    },
  },
});
