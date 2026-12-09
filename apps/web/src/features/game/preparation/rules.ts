import { createCharacterRegistry, officialCharacters } from '@ticktale/characters';
import { expectedSetupCompositionForSeats, feasibleSetupRoles, outsiderAdjustmentAlternatives, outsiderChoicesFromPresets, SETUP_TEAMS, validateSetup } from '@ticktale/core';
import type { CharacterRegistry, SetupPreset } from '@ticktale/core';
import type { ConfigurationDto, RoleDto, ScriptDto, StartConfigurationDto } from '@ticktale/protocol';

export interface PreparationDraft {
  seatCount: number;
  /** Local synchronization metadata; never part of the distribution payload. */
  seatIds?: string[];
  script: ScriptDto | null;
  times: StartConfigurationDto['times'];
  rolePresets: SetupPreset[];
}

/** Use the real character declarations and core validator, never a second copy
 * of Baron/Drunk rules. No runtime hooks are executed by this editor. */
export function preparationRegistry(roles: readonly RoleDto[]): CharacterRegistry {
  const enabled = new Set(roles.filter(role => role.enabled).map(role => role.id));
  return createCharacterRegistry(officialCharacters.filter(role => enabled.has(role.id)));
}

export function preparationChoices(draft: PreparationDraft, registry: CharacterRegistry) {
  const view = { scriptRoles: draft.script?.roles ?? [], seats: draft.rolePresets, registry };
  return draft.rolePresets.map(preset => {
    const options = outsiderAdjustmentAlternatives(preset.role, registry, view, preset.choices);
    return { ...preset,
      ...(options ? { outsiderAdjustmentOptions: [...options] } : {}),
      requirements: (registry.get(preset.role)?.setup?.requirements ?? []).map(requirement => ({
        id: requirement.id, prompt: requirement.prompt, candidates: [...requirement.candidates(view)],
        ...(preset.choices?.[requirement.id] ? { value: preset.choices[requirement.id] } : {}),
      })),
    };
  });
}

export function prunePreparationChoices(draft: PreparationDraft, registry: CharacterRegistry): void {
  const view = { scriptRoles: draft.script?.roles ?? [], seats: draft.rolePresets, registry };
  draft.rolePresets = preparationChoices(draft, registry).map(({ seat, role, requirements, outsiderAdjustment }) => {
    const choices = Object.fromEntries(requirements.filter(item => item.value && item.candidates.includes(item.value)).map(item => [item.id, item.value!]));
    const outsiderAdjustmentOptions = outsiderAdjustmentAlternatives(role, registry, view, choices);
    return { seat, role, ...(Object.keys(choices).length ? { choices } : {}),
      ...(outsiderAdjustment !== undefined && outsiderAdjustmentOptions?.includes(outsiderAdjustment) ? { outsiderAdjustment } : {}),
    };
  });
}

export function inspectPreparation(draft: PreparationDraft, occupied: readonly number[], registry: CharacterRegistry): Omit<ConfigurationDto, 'deliveryDelay' | 'aiSpeech'> & { canRandomize: boolean } {
  const { script, seatCount } = draft;
  const seats = Array.from({ length: seatCount }, (_, i) => i + 1);
  const rolePresets = preparationChoices(draft, registry);
  const current = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  for (const preset of rolePresets) {
    const team = registry.get(preset.role)?.team;
    if (team && team in current) current[team as keyof typeof current]++;
  }
  const allSeatsPreset = rolePresets.length === seatCount && seats.every(seat => rolePresets.some(preset => preset.seat === seat));
  const validation = script && allSeatsPreset ? validateSetup({ script, seats: rolePresets,
    setupChoices: new Map(rolePresets.map(preset => [preset.seat, preset.choices ?? {}])),
    outsiderChoices: outsiderChoicesFromPresets(rolePresets),
  }, { registry }) : null;
  const readiness = {
    scriptSelected: !!script,
    seatCountInRange: !!script && seatCount >= script.minPlayers && seatCount <= script.maxPlayers,
    allSeatsOccupied: seats.every(seat => occupied.includes(seat)),
    allSeatsPreset,
    assignmentValid: !!validation?.ok,
    canStart: false,
  };
  readiness.canStart = readiness.scriptSelected && readiness.seatCountInRange && readiness.allSeatsOccupied && readiness.allSeatsPreset && readiness.assignmentValid;
  const feasibleRoles = script ? feasibleSetupRoles(script, seatCount, registry) : new Set<string>();
  const presetCandidates = seats.map(seat => ({ seat, roles: (script?.roles ?? []).filter(role => {
    if (!feasibleRoles.has(role)) return false;
    const character = registry.get(role);
    if (!character || !SETUP_TEAMS.includes(character.team as typeof SETUP_TEAMS[number])) return false;
    const other = rolePresets.filter(preset => preset.seat !== seat);
    if (other.some(preset => preset.role === role)) return false;
    const expected = expectedSetupCompositionForSeats(seatCount, [...other, { seat, role }], registry);
    return !expected || other.filter(preset => registry.get(preset.role)?.team === character.team).length < expected[character.team as keyof typeof expected];
  }) }));
  return { seatCount, script, times: draft.times, rolePresets, readiness, presetCandidates,
    distribution: { current, target: expectedSetupCompositionForSeats(seatCount, rolePresets, registry) },
    setupIssues: [...validation?.issues ?? []],
    pendingChoices: rolePresets.flatMap(preset => [
      ...preset.requirements.filter(item => !item.value).map(item => ({ seat: preset.seat, requirementId: item.id, prompt: item.prompt })),
      ...(preset.outsiderAdjustmentOptions && preset.outsiderAdjustment === undefined
        ? [{ seat: preset.seat, requirementId: 'outsider-adjustment', prompt: '调整外来者数量' }] : []),
    ]),
    canRandomize: feasibleRoles.size > 0,
  };
}
