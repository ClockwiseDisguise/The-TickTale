import type { CharacterRegistry } from './plugin-registry.js';
import type { SetupCandidateView } from './character-plugin.js';
import type { PluginContext } from './plugin-context.js';
import type { GrimoireForm, GrimoireSeat } from '../storyteller/decision-point.js';

export interface CharacterGrimoire {
  readonly access?: true;
  readonly perception?: (view: SetupCandidateView) => readonly string[];
  /** Pure projection; undefined denies this display. Runs for present abilities. */
  readonly project?: (ctx: Pick<PluginContext, 'self' | 'players' | 'state' | 'ability'>, view: { readonly observer: number; readonly players: readonly GrimoireSeat[] }) => readonly GrimoireSeat[] | undefined;
}
/** Process-local authority. Never serialized into a decision or sent to clients. */
export interface GrimoireCapability {
  valid(): boolean;
  project(players: readonly GrimoireSeat[]): readonly GrimoireSeat[] | undefined;
}
export function grimoirePerceptions(registry: CharacterRegistry, roles: readonly string[]): Record<string, readonly string[]> {
  return Object.fromEntries(roles.flatMap(role => {
    const candidates = registry.get(role)?.grimoire?.perception;
    return candidates ? [[role, [...candidates({registry, scriptRoles: roles, seats: []})]]] : [];
  }));
}
export function parseGrimoireAnswer(form: GrimoireForm, value: unknown): {confirmed:true; players?: readonly GrimoireSeat[]} {
  const answer = value as {confirmed?:boolean;players?:readonly GrimoireSeat[]} | null;
  if (!answer || answer.confirmed !== true) throw new Error('请确认展示');
  if (!form.editable) {
    if (answer.players !== undefined) throw new Error('健康魔典不可编辑');
    return {confirmed:true};
  }
  if (!Array.isArray(answer.players) || answer.players.length !== form.players.length) throw new Error('请准备所有座位');
  const players = form.players.map(seed => {
    const matches = answer.players!.filter(row => row.seat === seed.seat);
    const row = matches[0];
    const allowed = row?.role && form.perceptionRoles?.[row.role];
    if (matches.length !== 1 || !row || row.role === null || row.alignment === null || !form.roles.includes(row.role) || !['good','evil'].includes(row.alignment)
      || ['alive','drunk','poisoned','deadVoteAvailable'].some(key => typeof row[key as 'alive'] !== 'boolean')
      || (allowed ? typeof row.perceivedRole !== 'string' || !allowed.includes(row.perceivedRole) : row.perceivedRole !== null)) throw new Error('无效展示座位');
    return {seat:row.seat,role:row.role,alignment:row.alignment,alive:row.alive,drunk:row.drunk,poisoned:row.poisoned,perceivedRole:row.perceivedRole,deadVoteAvailable:row.deadVoteAvailable};
  });
  return {confirmed:true,players};
}
