import type { NightContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { adjustableInformation, forcedFalseInformation, informationOverride, playerRef } from '../ability/ability.js';
import { deliverSubjectiveInformation } from '../ability/subjective-information.js';

async function learn(ctx: NightContext) {
  await ctx.action.run('information', async () => {
    const target = await ctx.choose.player({ prompt: '郎中：选择另一名玩家，得知一个与他能力有关的词',
      candidates: ctx.players.filter(p => p.seat !== ctx.self.seat).map(playerRef) });
    const role = ctx.players.find(p => p.seat === target.seat)!.role;
    const rule = forcedFalseInformation(ctx) ? '须给出与真实能力不符的词' : adjustableInformation(ctx) ? '可以给出与真实能力不符的词' : '给出与该能力有关的词';
    const word = await ctx.storyteller.decide({
      type: 'freeform', prompt: target.seat + ' 号是' + characterName(role) + '。' + rule + '，仅填写一个词，不附解释。',
      textInput: { label: '能力提示词', multiline: false, maxLength: 64, submitLabel: '告知郎中' },
      reference: { answerType: 'string', maxLength: 64, target: target.seat, role, ...informationOverride(ctx) },
      schema: { parse(value) {
        if (typeof value !== 'string' || value.trim().length > 64 || !/^[\p{L}\p{M}]+$/u.test(value.trim()))
          throw new Error('郎中只能收到一个词语，请去掉标点、空格和解释');
        return value.trim();
      } },
    });
    await deliverSubjectiveInformation(ctx, { message: { type: 'langzhongWord', word } }, [target.seat]);
  });
}
export const langzhong = defineCharacter('langzhong', '郎中', {
  team: 'townsfolk', firstNightOrder: 280, order: 280, hooks: { onFirstNight: learn, onNight: learn },
});
