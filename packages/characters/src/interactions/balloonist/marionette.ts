import type { InteractionRule, SetupModifier, SetupCandidateView, RoleId } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
export const marionetteBalloonist: InteractionRule = { ...getInteractionDescription('marionette-balloonist'), hooks: {} };
export function marionetteBalloonistSetup(_view: SetupCandidateView, choices: Readonly<Record<string, RoleId>>): Pick<SetupModifier, 'outsiderDelta'> {
  return choices.disguise === 'balloonist' ? { outsiderDelta: [0, 1] } : {};
}
