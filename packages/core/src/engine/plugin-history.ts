import type { GameState } from '../domain/game-state.js';
import type { DeathTag } from '../death/death-intent.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { readonlySnapshot } from '../plugin/plugin-state.js';

/** Derive historical roles backwards from canonical changes; never duplicate facts in plugin memory. */
export function pluginHistory(state: GameState, registry: CharacterRegistry): PluginContext['history'] {
  const roles = new Map(state.players.map(player => [player.seat, player.role]));
  const alignments = new Map(state.players.map(player => [player.seat, player.alignment]));
  const redirectedActors = new Set<number>();
  const redirects = new Map<number, Map<number, number>>();
  const nightInteractions: Array<PluginContext['history']['nightInteractions'][number]> = [];
  const deaths: Array<PluginContext['history']['deaths'][number]> = [];
  const claims: Array<PluginContext['history']['claims'][number]> = [];
  const nominations: Array<PluginContext['history']['nominations'][number]> = [];
  const votes: Array<PluginContext['history']['votes'][number]> = [];
  const executions: Array<PluginContext['history']['executions'][number]> = [];
  const resolutions: Array<PluginContext['history']['resolutions'][number]> = [];
  const attacks: Array<PluginContext['history']['attacks'][number]> = [];
  const actions = new Map<string, {actor:number;mode:'actual'|'simulated';sourceRole?:string;abilityInstanceId?:string;abilityLineage?:readonly import('../interactions/types.js').AbilityLineageEntry[]}>();
  const deathOutcomes = new Map<string, 'killed' | 'prevented' | 'noChange'>();
  const messages = new Map<string, import('../journal/index.js').GameInformation>();
  for (const entry of state.journal.entries) {
    if (entry.event.type === 'action.started' && entry.actionId) actions.set(entry.actionId, {actor:entry.actorSeat!,mode:entry.event.mode,...(entry.event.sourceRole?{sourceRole:entry.event.sourceRole}:{}),...(entry.event.abilityInstanceId?{abilityInstanceId:entry.event.abilityInstanceId}:{}),...(entry.event.abilityLineage?{abilityLineage:entry.event.abilityLineage}:{})});
    if (entry.event.type === 'attack.declared' && entry.actionId && entry.actorSeat) {
      const event=entry.event;
      attacks.push({id:entry.id,actionId:entry.actionId,batchId:event.batchId,abilityInstanceId:event.abilityInstanceId,actor:entry.actorSeat,
        role:event.role,sourceRole:event.sourceRole,mode:event.mode,day:entry.day,phase:entry.phase,night:event.night,kind:event.kind,targets:event.targets,
        ...(event.abilityLineage?{abilityLineage:event.abilityLineage}:{}),...(event.livingDemonSeats?{livingDemonSeats:event.livingDemonSeats}:{}),
        ...(event.selectedRole?{selectedRole:event.selectedRole}:{})});
    }
    if (entry.event.type === 'death.resolved' && entry.actionId && entry.event.sourceSeat !== null) {
      deathOutcomes.set(`${entry.actionId}:${entry.event.sourceSeat}:${entry.event.seat}`, entry.event.outcome);
    }
    if (entry.event.type === 'information.received' && entry.actionId && entry.event.channel === 'ability') messages.set(entry.actionId, entry.event.actualMessage);
  }
  for (let index = state.journal.entries.length - 1; index >= 0; index--) {
    const entry = state.journal.entries[index]!;
    const event = entry.event;
    if (event.type === 'alignment.changed') alignments.set(event.seat, event.before);
    if (entry.phase === 'night' && entry.day === state.dayNumber) {
      const track = (actor: number | undefined | null, target: number, kind: 'choice' | 'effect') => {
        if (actor && alignments.has(actor)) nightInteractions.push({ actor, target, alignment: alignments.get(actor)!, kind });
      };
      if (event.type === 'rule.applied' && event.redirect && event.targetSeat !== undefined) {
        const { choiceSeq, seat } = event.redirect;
        const changes = redirects.get(choiceSeq) ?? new Map<number, number>();
        changes.set(event.targetSeat, seat);
        redirects.set(choiceSeq, changes);
        redirectedActors.add(event.redirect.chooserSeat);
      } else if (event.type === 'choice.made' && 'seats' in event.selection) {
        for (const target of [...event.selection.seats].reverse()) track(event.chooserSeat, redirects.get(entry.seq)?.get(target) ?? target, 'choice');
      } else if (event.type === 'effect.changed' && event.state === 'active' && !event.prevented) {
        track(event.sourceSeat, event.targetSeat, 'effect');
      } else if (event.type === 'death.resolved' && event.outcome === 'killed') {
        track(event.sourceSeat, event.seat, 'effect');
      } else if (event.type === 'identity.changed' || event.type === 'alignment.changed') {
        track((entry.actionId && actions.get(entry.actionId)?.actor) || entry.actorSeat, event.seat, 'effect');
      }
    }
    if (event.type === 'identity.changed') roles.set(event.seat, event.before);
    else if (event.type === 'death.resolved' && event.outcome === 'killed' && !event.tags.includes('secret')) {
      const role = roles.get(event.seat)!;
      const team = registry.get(role)?.team;
      const tags = event.tags.filter((tag): tag is DeathTag => tag === 'execution' || tag === 'demon-ability' || tag === 'pierce');
      if (team) deaths.push({ day: entry.day, phase: entry.phase, seat: event.seat, role, team, tags });
    } else if (event.type === 'public.claim') claims.push({ day: entry.day, phase: entry.phase, seat: event.seat, claim: event.claim });
    else if (event.type === 'nomination.made') {
      const role = roles.get(event.nominator)!; const team = registry.get(role)?.team;
      if (team) nominations.push({day:entry.day,phase:entry.phase,seat:event.nominator,role,team});
    } else if (event.type === 'vote.cast') {
      const seats = event.casts.filter(cast => cast.inFavor && roles.has(cast.voter)).map(cast => cast.voter);
      const selectedRoles = seats.map(seat => roles.get(seat)!);
      votes.push({day:entry.day,phase:entry.phase,seats,roles:selectedRoles,teams:selectedRoles.map(role => registry.get(role)!.team)});
    } else if (event.type === 'execution.resolved') executions.push({day:entry.day,phase:entry.phase,seat:event.seat});
    else if (event.type === 'action.resolved') {
      const meta = entry.actionId ? actions.get(entry.actionId) : undefined;
      const actor = meta?.actor ?? entry.actorSeat!;
      const deathOutcome = entry.actionId && event.targetSeat !== undefined
        ? deathOutcomes.get(`${entry.actionId}:${actor}:${event.targetSeat}`) : undefined;
      resolutions.push({day:entry.day,phase:entry.phase,actor,role:event.role,mode:meta?.mode ?? 'actual',outcome:event.outcome,
        ...(deathOutcome ? { deathOutcome } : {}),
        ...(event.targetSeat !== undefined ? {targetSeat:event.targetSeat} : {}),
        ...(entry.actionId?{actionId:entry.actionId}:{}),...(meta?.sourceRole?{sourceRole:meta.sourceRole}:{}),...(meta?.abilityInstanceId?{abilityInstanceId:meta.abilityInstanceId}:{}),
        ...(meta?.abilityLineage?{abilityLineage:meta.abilityLineage}:{}),
        ...(event.reason ? {reason:event.reason}:{}),...(event.referenceMessage ? {referenceMessage:event.referenceMessage}:{}),
        ...(entry.actionId && messages.has(entry.actionId) ? {actualMessage:messages.get(entry.actionId)!}: {})});
    }
  }
  return readonlySnapshot({ redirectedActors: [...redirectedActors], nightInteractions: nightInteractions.reverse(), attacks, deaths: deaths.reverse(), claims: claims.reverse(), nominations:nominations.reverse(),votes:votes.reverse(),executions:executions.reverse(),resolutions:resolutions.reverse() });
}
