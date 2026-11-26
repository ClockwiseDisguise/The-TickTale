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
  const nominations: Array<PluginContext['history']['nominations'][number]> = [];
  const votes: Array<PluginContext['history']['votes'][number]> = [];
  const executions: Array<PluginContext['history']['executions'][number]> = [];
  const resolutions: Array<PluginContext['history']['resolutions'][number]> = [];
  const actions = new Map<string, {actor:number;mode:'actual'|'simulated'}>();
  const messages = new Map<string, import('../journal/index.js').GameInformation>();
  for (const entry of state.journal.entries) {
    if (entry.event.type === 'action.started' && entry.actionId) actions.set(entry.actionId, {actor:entry.actorSeat!,mode:entry.event.mode});
    if (entry.event.type === 'information.received' && entry.actionId && entry.event.channel === 'ability') messages.set(entry.actionId, entry.event.actualMessage);
  }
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
    else if (event.type === 'nomination.made') {
      const role = roles.get(event.nominator)!; const team = registry.get(role)?.team;
      if (team) nominations.push({day:entry.day,phase:entry.phase,seat:event.nominator,role,team});
    } else if (event.type === 'vote.cast') {
      const seats = event.casts.filter(cast => cast.inFavor).map(cast => cast.voter);
      const selectedRoles = seats.map(seat => roles.get(seat)!);
      votes.push({day:entry.day,phase:entry.phase,seats,roles:selectedRoles,teams:selectedRoles.map(role => registry.get(role)!.team)});
    } else if (event.type === 'execution.resolved') executions.push({day:entry.day,phase:entry.phase,seat:event.seat});
    else if (event.type === 'action.resolved') {
      const meta = entry.actionId ? actions.get(entry.actionId) : undefined;
      resolutions.push({day:entry.day,phase:entry.phase,actor:meta?.actor ?? entry.actorSeat!,role:event.role,mode:meta?.mode ?? 'actual',outcome:event.outcome,
        ...(event.reason ? {reason:event.reason}:{}),...(event.referenceMessage ? {referenceMessage:event.referenceMessage}:{}),
        ...(entry.actionId && messages.has(entry.actionId) ? {actualMessage:messages.get(entry.actionId)!}: {})});
    }
  }
  return readonlySnapshot({ deaths: deaths.reverse(), claims: claims.reverse(), nominations:nominations.reverse(),votes:votes.reverse(),executions:executions.reverse(),resolutions:resolutions.reverse() });
}
