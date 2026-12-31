import type { PluginContext } from '@ticktale/core';
import { booleanRuling } from '../ability/storyteller-questions.js';

const reason = 'fibbin';

/** 仅附在这一问的说书人参考内，不加入发给玩家的消息。 */
export function accurateReference(active: boolean) {
  return active ? { informationOverride: 'barista' } as const : {};
}

/** Preserve registration authority until a valid false answer has actually been delivered. */
export async function offerMisinformation(ctx: PluginContext, possible: () => boolean) {
  if (!ctx.table?.fabled.includes(reason) || ctx.ability.mode !== 'actual' || ctx.self.seat < 1
    || ctx.self.alignment !== 'good' || ctx.gameFlags.get(reason) || !possible()) return;
  if (!await ctx.storyteller.decide(booleanRuling('是否对 ' + ctx.self.seat + ' 号使用本局一次的骗人精错误信息？',
    '发送错误信息', '保留机会', { tableRuling: reason }))) return;
  return { reason, prompt: '骗人精，请选择一条错误信息。', commit: () => ctx.gameFlags.set(reason, true) };
}
