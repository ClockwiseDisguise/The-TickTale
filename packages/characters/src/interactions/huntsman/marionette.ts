import type { InteractionRule, SetupModifier, SetupCandidateView, RoleId } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
export const marionetteHuntsman: InteractionRule = { ...getInteractionDescription('marionette-huntsman'), hooks: {} };
export function marionetteHuntsmanSetup(_view: SetupCandidateView, choices: Readonly<Record<string, RoleId>>): Pick<SetupModifier, 'extraRoles'> {
  return choices.disguise === 'huntsman' ? { extraRoles: ['damsel'] } : {};
}
