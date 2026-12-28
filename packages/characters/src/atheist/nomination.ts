import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import type { GameVerdict, InteractionRule } from '@ticktale/core';
import { atheistId, hasAtheist } from './presence.js';

const reason = 'storyteller-executed';

/** 只在处决落定时核对真实角色。醉酒者的认知身份、获得的能力都不算在场。 */
export function storytellerExecution(players: readonly { readonly role: string }[]): GameVerdict {
  return { winner: hasAtheist(players) ? 'good' : 'evil', reason };
}

export const nominationInteractions: InteractionRule[] = [
  { ...getInteractionDescription('xizi-atheist'), hooks: {
    informationPrerequisite: (_ctx, kind) => kind === 'xizi.exempt.' + reason ? true : undefined,
  } },
  { ...getInteractionDescription('riot-atheist'), hooks: {
    informationPrerequisite: (ctx, kind) => kind === 'riot.storytellerVote' && ctx.scriptRoles.some(r => r.id === atheistId)
      ? true : undefined,
  } },
];
