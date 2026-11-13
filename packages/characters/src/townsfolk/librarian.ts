import { defineCharacter } from '../define-character.js';
import { learnTwoPlayersOneRole } from '../ability/first-night-info.js';

/** 图书管理员：首夜得知两名玩家与一个外来者角色，或得知没有外来者在场。 */
export const librarian = defineCharacter('librarian', '图书管理员', {
  team: 'townsfolk',
  firstNightOrder: 128,
  hooks: {
    onFirstNight: async (ctx) => {
      await learnTwoPlayersOneRole(ctx, {
        team: 'outsider',
        absentType: 'noOutsiders',
        roleName: '图书管理员',
      });
    },
  },
});
