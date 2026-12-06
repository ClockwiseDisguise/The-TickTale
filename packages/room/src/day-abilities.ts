import { projectKnownDayAbilities, type CharacterRegistry, type DayAbilityKnowledgeInput } from '@ticktale/core';
export type { KnownDayAbility } from '@ticktale/core';

/** Host projection uses the known identity and delivered visible facts only. */
export function knownDayAbilityProjection({registry, ...input}: DayAbilityKnowledgeInput & {readonly registry: CharacterRegistry}) {
  return projectKnownDayAbilities(registry, input);
}

export function knownDayAbilities(input: DayAbilityKnowledgeInput & {readonly registry: CharacterRegistry}) {
  return knownDayAbilityProjection(input).abilities;
}
