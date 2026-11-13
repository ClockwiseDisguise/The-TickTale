import { defineCharacter } from '../define-character.js';
import { learnTwoPlayersOneRole } from '../ability/first-night-info.js';

/** 调查员：首夜得知两名玩家与一个爪牙角色，或得知没有爪牙在场。 */
export const investigator = defineCharacter('investigator', '调查员', {
  team: 'townsfolk',
  firstNightOrder: 130,
  hooks: {
    onFirstNight: async (ctx) => {
      await learnTwoPlayersOneRole(ctx, {
        team: 'minion',
        absentType: 'noMinions',
        roleName: '调查员',
      });
    },
  },
});
