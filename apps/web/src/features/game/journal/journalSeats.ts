import { tableClaim, tableFactSeats, STORYTELLER_SEAT, type GameInformation, type JournalEntry, type JournalEvent } from '@ticktale/core';
import { isAmnesiacInformation, isGuessFeedback } from '@ticktale/characters/reference';

function informationSeats(message: GameInformation): number[] {
  if (isAmnesiacInformation(message)) return isGuessFeedback(message) ? [] : message.targets?.map(player => player.seat) ?? [];
  switch (message.type) {
    case 'alignmentPlayers': return message.players.map(player => player.seat);
    case 'abilityChoice': return message.players.map(player => player.seat);
    case 'nightWake': return [message.seat];
    case 'abilityState': return [];
    case 'alignment': return [];
    case 'puzzlemasterDemon': case 'bountyHunterPlayer': case 'villageIdiotAlignment': return [message.player.seat];
    case 'noblePlayers': case 'dianxiaoerGuests': case 'knightPlayers': case 'twoPlayersOneRole': case 'demonAmongTwo': case 'sameAlignment': case 'demonKillerAmongTwo': return message.players.map(player => player.seat);
    case 'madnessAlignment': case 'bingbiPlayer': case 'stewardPlayer': case 'highPriestessPlayer': case 'nightwatchmanKnown': case 'kingKnown': case 'choirboyDemon': case 'playerRole': case 'executedRole': case 'dreamerRoles': case 'balloonistPlayer': return [message.player.seat];
    case 'lunaticChoice': return [message.player.seat, ...message.targets.map(player => player.seat)];
    case 'teamRecognition': return [...message.demons.map(player => player.seat), ...message.minions.map(player => player.seat)];
    case 'evilRecognition': return [message.demon.seat, ...message.minions.map(player => player.seat)];
    default: return [];
  }
}

function eventSeats(event: JournalEvent): number[] {
  switch (event.type) {
    case 'group-choice.resolved': return [
      ...(event.seat > 0 ? [event.seat] : []),
      ...(event.visibility === 'public' && typeof event.value === 'number' ? [event.value] : []),
    ];
    case 'phrase.triggered': return [event.player];
    case 'attack.declared': return event.targets;
    case 'information.rulingRecorded': case 'interaction.applied': return [];
    case 'ability.announced': return tableFactSeats(event.fact) ?? [];
    case 'public.claim': {
      const claim = event.claim;
      const table = tableClaim(claim);
      if (table) return table.target ? [event.seat, table.target] : [event.seat];
      const klutzSeat = claim.type === 'custom' && claim.tag === 'klutz' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0 ? [Number(claim.text)] : [];
      const targets = 'target' in claim ? [claim.target]
        : claim.type === 'roleGuess' || claim.type === 'teamGuess' ? claim.guesses.map(guess => guess.target.seat)
        : klutzSeat;
      return [event.seat, ...targets];
    }
    case 'declaration.resolved': return [event.actor, event.target];
    case 'nomination.made': case 'vote.settled': case 'vote.completed': return [event.nominator, event.nominee];
    case 'vote.cast': case 'vote.handsShown': return [event.nominee, ...event.casts.map(cast => cast.voter)];
    case 'information.received': return [event.recipientSeat, ...informationSeats(event.actualMessage)];
    case 'grimoire.display': return [event.recipientSeat];
    case 'choice.made': return [event.chooserSeat, ...('seats' in event.selection ? event.selection.seats : [])];
    case 'choice.passed': return [event.chooserSeat];
    case 'action.resolved': return [
      ...(event.targetSeat === undefined ? [] : [event.targetSeat]),
      ...(event.consideredSeats ?? []),
      ...(event.referenceMessage ? informationSeats(event.referenceMessage) : []),
    ];
    case 'death.resolved': return [
      event.seat,
      ...(event.sourceSeat === null ? [] : [event.sourceSeat]),
      ...(event.preventedBy ?? []).flatMap(player => player.seat === null ? [] : [player.seat]),
      ...(event.bypassedPreventions ?? []).flatMap(player => player.seat === null ? [] : [player.seat]),
    ];
    case 'execution.resolved': case 'life.changed': case 'life.announced': case 'status.changed': case 'identity.changed': case 'alignment.changed': return [event.seat];
    case 'effect.changed': return [...(event.sourceSeat === null ? [] : [event.sourceSeat]), event.targetSeat];
    case 'privateState.changed': return [event.ownerSeat, event.targetSeat];
    case 'registration.resolved': return [event.seat, ...(event.askerSeat === null ? [] : [event.askerSeat])];
    case 'ruling.made': {
      const answer = event.answer;
      const targets = Array.isArray(answer) ? answer.filter((value): value is number => typeof value === 'number')
        : answer && typeof answer === 'object' && 'type' in answer ? informationSeats(answer) : [];
      return [...(event.targetSeat === undefined ? [] : [event.targetSeat]), ...targets];
    }
    case 'rule.applied':
      if (event.redirect && event.targetSeat !== undefined) return [event.redirect.chooserSeat, event.targetSeat, event.redirect.seat, event.redirect.sourceSeat];
      return event.targetSeat === undefined ? [] : [event.targetSeat];
    case 'setup.applied': return event.targetSeat === undefined ? [] : [event.targetSeat];
    case 'game.started': case 'game.ended': case 'phase.changed': case 'action.started': return [];
  }
}

/** Use recorded seat references, retaining every fact in a combined action summary. */
export function journalSeats(entries: readonly JournalEntry[]): number[] {
  return [...new Set(entries.flatMap(entry => [
    ...(entry.actorSeat === undefined ? [] : [entry.actorSeat]),
    ...eventSeats(entry.event),
  ]))].filter(seat => seat !== STORYTELLER_SEAT).sort((a, b) => a - b);
}
