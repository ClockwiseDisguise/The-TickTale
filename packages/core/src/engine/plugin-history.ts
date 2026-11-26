import type { GameState } from '../domain/game-state.js';
import type { DeathTag } from '../death/death-intent.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { readonlySnapshot } from '../plugin/plugin-state.js';

/** Derive historical roles backwards from canonical changes; never duplicate facts in plugin memory. */
export function pluginHistory(state: GameState, registry: CharacterRegistry): PluginContext['history'] {
  const roles = new Map(state.players.map(player => [player.seat, player.role]));
  const deaths: Array<PluginContext['history']['deaths'][number]> = [];
  const claims: Array<PluginContext['history']['claims'][number]> = [];
  for (let index = state.journal.entries.length - 1; index >= 0; index--) {
    const entry = state.journal.entries[index]!;
    const event = entry.event;
    if (event.type === 'identity.changed') roles.set(event.seat, event.before);
    else if (event.type === 'death.resolved' && event.outcome === 'killed') {
      const role = roles.get(event.seat)!;
      const team = registry.get(role)?.team;
      const tags = event.tags.filter((tag): tag is DeathTag => tag === 'execution' || tag === 'demon-ability' || tag === 'pierce');
      if (team) deaths.push({ day: entry.day, phase: entry.phase, seat: event.seat, role, team, tags });
    } else if (event.type === 'public.claim') claims.push({ day: entry.day, phase: entry.phase, seat: event.seat, claim: event.claim });
  }
  return readonlySnapshot({ deaths: deaths.reverse(), claims: claims.reverse() });
}
