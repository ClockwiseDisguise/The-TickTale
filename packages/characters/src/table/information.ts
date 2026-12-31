import type { PluginContext } from '@ticktale/core';
import { booleanRuling } from '../ability/storyteller-questions.js';

const reason = 'fibbin';

/** Preserve registration authority until a valid false answer has actually been delivered. */
export async function offerMisinformation(ctx: PluginContext, possible: () => boolean) {
  if (!ctx.table?.fabled.includes(reason) || ctx.ability.mode !== 'actual' || ctx.self.seat < 1
    || ctx.self.alignment !== 'good' || ctx.gameFlags.get(reason) || !possible()) return;
  if (!await ctx.storyteller.decide(booleanRuling('是否对 ' + ctx.self.seat + ' 号使用本局一次的骗人精错误信息？',
    '发送错误信息', '保留机会'))) return;
  return { reason, prompt: '骗人精，请选择一条错误信息。', commit: () => ctx.gameFlags.set(reason, true) };
}
