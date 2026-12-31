import type { GameState } from '../domain/game-state.js';
import type { AbilityInstanceId } from '../status/status-effects.js';
import { STORYTELLER_SEAT, type GrantedAbility } from './granted-ability.js';
import type { CharacterRegistry } from './plugin-registry.js';
import type { NightContext } from '../night/night-context.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { RoleMutation } from '../rules/role-change.js';
import type { PluginContext } from './plugin-context.js';

export interface TableRules {
  readonly recognizeSmallGames?: true;
  readonly beforeWake?: (ctx: NightContext) => Promise<boolean>;
  readonly choices?: (ctx: PluginContext, candidates: readonly PlayerRef[]) => readonly PlayerRef[];
  readonly alignments?: (ctx: PluginContext, mutations: readonly RoleMutation[]) => readonly RoleMutation[];
}

export function enabledRules(state: GameState, registry: CharacterRegistry): TableRules[] {
  return (state.fabled ?? []).flatMap(id => registry.get(id)?.tableRules ?? []);
}

export function tableAlignments(ctx: PluginContext, mutations: readonly RoleMutation[]) {
  if (!mutations.some(m => m.alignment !== undefined)) return mutations;
  for (const id of ctx.table?.fabled ?? []) mutations = ctx.character(id)?.tableRules?.alignments?.(ctx, mutations) ?? mutations;
  return mutations;
}

/** Public rules run under the storyteller, with no player identity, vote or life. */
export function syncTableAbilities(state: GameState, registry: CharacterRegistry): void {
  const enabled = new Set(state.fabled);
  const previous = state.grantedAbilities ?? [];
  const active = previous.filter(grant => !grant.id.startsWith('table:') || enabled.has(grant.role));
  for (const role of enabled) {
    const plugin = registry.get(role);
    if (plugin?.team !== 'fabled' || !Object.keys(plugin.hooks).length) continue;
    const id = ('table:' + role) as AbilityInstanceId;
    if (active.some(grant => grant.id === id)) continue;
    const grant: GrantedAbility = {
      seat: STORYTELLER_SEAT, id, role, statePath: ['__table', role], mode: 'actual', impairmentMode: 'none',
    };
    active.push(grant);
  }
  if (active.length !== previous.length || active.some((grant, index) => previous[index] !== grant))
    state.grantedAbilities = active;
}
