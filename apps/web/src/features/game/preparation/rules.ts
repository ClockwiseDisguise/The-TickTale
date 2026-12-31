import { createCharacterRegistry, officialCharacters } from '@ticktale/characters';
import { SETUP_TEAMS, canReserveMinion, poolPlans, setupRequirements, expectedSetupCompositionForSeats, feasibleSetupRoles, outsiderAdjustmentAlternatives, outsiderChoicesFromPresets, validateSetup } from '@ticktale/core';
import type { CharacterRegistry, SetupPreset, SetupValidation } from '@ticktale/core';
import type { ConfigurationDto, RoleDto, ScriptDto, StartConfigurationDto } from '@ticktale/protocol';
import { mergeOutsiderOptions } from './outsiderAdjustments';

export interface PreparationDraft {
  seatCount: number;
  /** Local synchronization metadata; never part of the distribution payload. */
  seatIds?: string[];
  script: ScriptDto | null;
  times: StartConfigurationDto['times'];
  rolePresets: SetupPreset[];
  reservedMinion?: StartConfigurationDto['reservedMinion'];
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
      requirements: setupRequirements(preset.role, view).map(requirement => ({
        ...(requirement.optional ? { optional: true as const } : {}),
        ...(requirement.kind === 'seat' ? { kind: 'seat' as const } : {}),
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

function resolveOutsiderAdjustments(draft: PreparationDraft, registry: CharacterRegistry, current: number, fabled?: readonly string[]) {
  const presets = preparationChoices(draft, registry);
  const pending = presets.flatMap(({ seat, outsiderAdjustment, outsiderAdjustmentOptions }) =>
    outsiderAdjustment === undefined && outsiderAdjustmentOptions ? [{ seat, options: outsiderAdjustmentOptions }] : []);
  const targetFor = (roles: SetupPreset[]) => expectedSetupCompositionForSeats(draft.seatCount, roles, registry, draft.script?.roles, draft.reservedMinion, fabled);
  if (!pending.length) return { rolePresets: presets, target: targetFor(presets) };

  // Fixed modifiers and the zero floor make subtracting a delta from the target unreliable.
  const options = mergeOutsiderOptions(pending).sort((a, b) => Math.abs(a.total) - Math.abs(b.total));
  let best: { rolePresets: typeof presets; target: ReturnType<typeof targetFor> } | undefined;
  let distance = Infinity;
  for (const { assignments } of options) {
    const rolePresets = presets.map(preset => {
      const assignment = assignments.find(item => item.seat === preset.seat);
      return assignment ? { ...preset, outsiderAdjustment: assignment.value } : preset;
    });
    const target = targetFor(rolePresets);
    const gap = target ? Math.abs(target.outsider - current) : Infinity;
    if (!best || gap < distance) {
      best = { rolePresets, target };
      distance = gap;
      if (gap === 0) break;
    }
  }
  return best ?? { rolePresets: presets, target: null };
}

function describeMismatches({ issues, expectedOptions, actual }: SetupValidation) {
  return issues.flatMap(issue => {
    if (issue.code !== 'team-count-mismatch' || issue.team || !expectedOptions.length) return [issue];
    // 允许多种配比时，只提示所有合法方案都一致的人数要求。
    const fixed = SETUP_TEAMS.flatMap(team => {
      const expected = expectedOptions[0]![team];
      return actual[team] !== expected && expectedOptions.every(option => option[team] === expected)
        ? [{ ...issue, team, expected, actual: actual[team] }] : [];
    });
    return fixed.length ? fixed : [issue];
  });
}

export function inspectPreparation(draft: PreparationDraft, occupied: readonly number[], registry: CharacterRegistry,
  fabled?: readonly string[]): Omit<ConfigurationDto, 'deliveryDelay' | 'aiSpeech'> & { canRandomize: boolean } {
  const { script, seatCount, reservedMinion } = draft;
  const seats = Array.from({ length: seatCount }, (_, i) => i + 1);
  const current = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  for (const preset of draft.rolePresets) {
    const team = registry.get(preset.role)?.team;
    if (team && team in current) current[team as keyof typeof current]++;
  }
  const { rolePresets, target } = resolveOutsiderAdjustments(draft, registry, current.outsider, fabled);
  const allSeatsPreset = rolePresets.length === seatCount && seats.every(seat => rolePresets.some(preset => preset.seat === seat));
  const validation = script && allSeatsPreset ? validateSetup({ script, seats: rolePresets, reservedMinion, fabled,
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
  const canReserveMarionette = !!script && canReserveMinion(script, seatCount, draft.rolePresets, registry, 'marionette');
  // Only manual choices constrain the next seat. Automatic choices follow the roster.
  const presetCandidates = seats.map(seat => ({ seat, roles: script
    ? [...feasibleSetupRoles(script, seatCount, registry, { seat, presets: draft.rolePresets, reservedMinion, fabled })] : [] }));
  return { seatCount, script, times: draft.times, rolePresets, readiness, presetCandidates,
    ...(canReserveMarionette || reservedMinion ? { canReserveMarionette: true } : {}),
    ...(reservedMinion ? { reservedMinion } : {}),
    distribution: { current, target },
    setupIssues: validation ? describeMismatches(validation) : [],
    pendingChoices: rolePresets.flatMap(preset => [
      ...preset.requirements.filter(item => !item.value && !item.optional)
        .map(item => ({ seat: preset.seat, requirementId: item.id, prompt: item.prompt })),
      ...(preset.outsiderAdjustmentOptions && preset.outsiderAdjustment === undefined
        ? [{ seat: preset.seat, requirementId: 'outsider-adjustment', prompt: '调整外来者数量' }] : []),
    ]),
    canRandomize: !!script && poolPlans(script, seatCount, registry, reservedMinion, fabled).length > 0,
  };
}
