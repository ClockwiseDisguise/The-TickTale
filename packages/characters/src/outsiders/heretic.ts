import { impaired } from '../ability/ability.js';
import type { GameVerdict, PluginContext, WinCheckEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

/**
* 只要本次判定已经有一个结论就对调它；基础规则和前面座位的插件结论都可能
* 是起点。死人照常被询问，因此不需要额外判断 `alive`。醉汉/中毒时能力失效。
*/
function invertVerdict(ctx: PluginContext, event: WinCheckEvent): GameVerdict | null {
  if (impaired(ctx) || event.current === null)
    return null;
  return {
    winner: event.current.winner === 'good' ? 'evil' : 'good',
    reason: 'heretic-inverted',
  };
}

/** 异端分子：对调胜负结果，即使你已死亡。 */
export const heretic = defineCharacter('heretic', '异端分子', {
  team: 'outsider',
  hooks: {
    winCondition: invertVerdict,
  },
});
