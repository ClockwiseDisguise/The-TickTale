import type { RoleId } from '../domain/role.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { RandomSource } from '../ports/random-source.js';
import { setupRequirements } from '../plugin/character-plugin.js';
import { outsiderChoicesFromPresets, poolPlans, validateSetup } from './setup.js';
import type { SetupScript, SetupSeatWithOutsiderAdjustment } from './setup.js';

export { feasibleSetupRoles } from './setup.js';

export interface SetupPreset extends SetupSeatWithOutsiderAdjustment { choices?: Readonly<Record<string, RoleId>> }

/** Pure generator: no room mutation, transport or game runtime. Both the local
 * editor and room setup API use this same implementation. */
export function randomSetupPresets(script: SetupScript, count: number, registry: CharacterRegistry, random: RandomSource,
  reservedMinion?: RoleId, fabled?: readonly string[]): SetupPreset[] | null {
  for (const plan of random.shuffle(poolPlans(script, count, registry, reservedMinion, fabled))) {
    const adjustments = new Map(plan.fixed.map(preset => [preset.role, preset.outsiderAdjustment]));
    const fixedChoices = new Map(plan.fixed.map(preset => [preset.role, preset.choices]));
    for (let attempt = 0; attempt < 64; attempt++) {
      const picked = [...plan.fixed.map(preset => preset.role), ...plan.pools.flatMap(pool => random.shuffle(pool.roles).slice(0, pool.count))];
      const presets: SetupPreset[] = random.shuffle(picked).map((role, index) => {
        const outsiderAdjustment = adjustments.get(role);
        const choices = fixedChoices.get(role);
        return { seat: index + 1, role, ...(outsiderAdjustment === undefined ? {} : { outsiderAdjustment }), ...(choices ? { choices } : {}) };
      });
      const view = { seats: presets, scriptRoles: script.roles, registry };
      for (const preset of presets) {
        const choices: Record<string, RoleId> = {};
        for (const requirement of setupRequirements(preset.role, view)) {
          if (requirement.optional && preset.choices?.[requirement.id] === undefined) continue;
          const candidates = requirement.candidates(view);
          if (candidates.length) choices[requirement.id] = preset.choices?.[requirement.id] ?? random.pick(candidates);
        }
        if (Object.keys(choices).length) preset.choices = choices;
      }
      const setupChoices = new Map(presets.map(preset => [preset.seat, preset.choices ?? {}]));
      if (validateSetup({ script, seats: presets, setupChoices, outsiderChoices: outsiderChoicesFromPresets(presets), reservedMinion, fabled }, { registry }).ok) return presets;
    }
  }
  return null;
}
