import type { RoleId } from '../domain/role.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { RandomSource } from '../ports/random-source.js';
import { expectedSetupComposition, SETUP_TEAMS, validateSetup } from './setup.js';
import type { SetupScript, SetupSeat } from './setup.js';

export interface SetupPreset extends SetupSeat { choices?: Readonly<Record<string, RoleId>> }
interface PoolPlan { fixed: RoleId[]; pools: { roles: RoleId[]; count: number }[] }

/** Resolve setup modifiers before drawing the ordinary roles. Search alternatives,
 * so an impossible Baron draw never poisons all subsequent retries. */
function poolPlans(script: SetupScript, count: number, registry: CharacterRegistry): PoolPlan[] {
  if (count < script.minPlayers || count > script.maxPlayers) return [];
  const roles = [...new Set(script.roles)].filter(id => registry.has(id));
  const modifiers = roles.filter(id => {
    const setup = registry.get(id)?.setup;
    return setup && (setup.outsiderDelta !== undefined || setup.minionDelta !== undefined || setup.extraRoles?.length || setup.rules?.length);
  });
  // Bound work for custom scripts. Unsupported/ambiguous declarations do not
  // produce an automatic plan; the canonical validator remains authoritative.
  if (modifiers.length > 10) return [];
  const ordinary = roles.filter(id => !modifiers.includes(id));
  const plans: PoolPlan[] = [];
  for (let mask = 0; mask < 2 ** modifiers.length; mask++) {
    const fixed = modifiers.filter((_, i) => (mask & (1 << i)) !== 0);
    const target = expectedSetupComposition(count, fixed, registry);
    if (!target) continue;
    const pools = SETUP_TEAMS.map(team => ({
      roles: ordinary.filter(id => registry.get(id)?.team === team),
      count: target[team] - fixed.filter(id => registry.get(id)?.team === team).length,
    }));
    if (pools.every(pool => pool.count >= 0 && pool.roles.length >= pool.count)) plans.push({ fixed, pools });
  }
  return plans;
}

/** Roles that can occur in at least one available composition. */
export function feasibleSetupRoles(script: SetupScript, count: number, registry: CharacterRegistry): ReadonlySet<RoleId> {
  return new Set(poolPlans(script, count, registry).flatMap(plan => [
    ...plan.fixed, ...plan.pools.flatMap(pool => pool.count > 0 ? pool.roles : []),
  ]));
}

/** Pure generator: no room mutation, transport or game runtime. Both the local
 * editor and the legacy room API use this same implementation. */
export function randomSetupPresets(script: SetupScript, count: number, registry: CharacterRegistry, random: RandomSource): SetupPreset[] | null {
  for (const plan of random.shuffle(poolPlans(script, count, registry))) {
    for (let attempt = 0; attempt < 64; attempt++) {
      const picked = [...plan.fixed, ...plan.pools.flatMap(pool => random.shuffle(pool.roles).slice(0, pool.count))];
      const presets: SetupPreset[] = random.shuffle(picked).map((role, i) => ({ seat: i + 1, role }));
      const view = { seats: presets, scriptRoles: script.roles, registry };
      for (const preset of presets) {
        const choices: Record<string, RoleId> = {};
        for (const requirement of registry.get(preset.role)?.setup?.requirements ?? []) {
          const candidates = requirement.candidates(view);
          if (candidates.length) choices[requirement.id] = random.pick(candidates);
        }
        if (Object.keys(choices).length) preset.choices = choices;
      }
      const setupChoices = new Map(presets.map(preset => [preset.seat, preset.choices ?? {}]));
      if (validateSetup({ script, seats: presets, setupChoices }, { registry }).ok) return presets;
    }
  }
  return null;
}
