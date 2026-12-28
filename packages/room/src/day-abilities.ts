import { projectKnownDayAbilities, type CharacterRegistry, type DayAbilityKnowledgeInput, type GrantedAbility } from '@ticktale/core';
export type { KnownDayAbility } from '@ticktale/core';

/** Host projection uses the known identity and delivered visible facts only. */
export function knownDayAbilityProjection({registry, grants, ...input}: DayAbilityKnowledgeInput & {readonly registry: CharacterRegistry; readonly grants?: readonly GrantedAbility[]}) {
  return projectKnownDayAbilities(registry, input, grants);
}

export function knownDayAbilities(input: DayAbilityKnowledgeInput & {readonly registry: CharacterRegistry}) {
  return knownDayAbilityProjection(input).abilities;
}
