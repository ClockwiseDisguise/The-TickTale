import type {
  GameArchiveActor, GameArchiveEvent, GameArchiveEventInput, GameArchiveEventPayload, GameArchiveParticipant,
  GameArchiveParticipantUpdate, GameArchiveStart, GameArchiveSummary, GameArchiveUpdate, GameArchiveViewer, GameResult,
} from '@ticktale/accounts';

export function archiveCursor(game: GameArchiveSummary) {
  return { at: game.startedAt ?? game.endedAt ?? 0, gameId: game.gameId };
}

export function archiveUpdate(game: GameArchiveSummary, changes: GameArchiveUpdate) {
  const status = game.status === 'finished' ? 'finished' : changes.status ?? game.status;
  const transitioned = status !== game.status;
  return {
    status,
    endedAt: (transitioned ? changes.endedAt : game.endedAt)
      ?? (status === 'running' ? null : (transitioned ? game.endedAt : changes.endedAt) ?? null),
    winner: game.winner ?? (status === 'finished' ? changes.winner ?? null : null),
    revealed: game.revealed || (status === 'finished' && changes.status !== 'interrupted' && changes.revealed === true),
    incomplete: game.incomplete || changes.incomplete === true,
  };
}

const unknownResults = { role: null, alignment: null, won: null, alive: null } as const;

export function archiveParticipant(actor: GameArchiveActor): GameArchiveParticipant {
  return { ...actor, ...unknownResults };
}

export function archiveParticipantUpdate(
  participant: GameArchiveParticipant, changes: GameArchiveParticipantUpdate, finished: boolean,
) {
  return {
    role: (finished ? participant.role ?? changes.role : changes.role ?? participant.role) ?? null,
    alignment: (finished ? participant.alignment ?? changes.alignment : changes.alignment ?? participant.alignment) ?? null,
    won: (finished ? participant.won ?? changes.won : changes.won ?? participant.won) ?? null,
    alive: (finished ? participant.alive ?? changes.alive : changes.alive ?? participant.alive) ?? null,
  };
}

export function projectArchiveSummary(game: GameArchiveSummary, viewer: GameArchiveViewer): GameArchiveSummary {
  return viewer.kind === 'admin' || game.revealed ? game : { ...game, winner: null };
}

export function projectArchiveParticipant(
  participant: GameArchiveParticipant, game: GameArchiveSummary, viewer: GameArchiveViewer,
): GameArchiveParticipant {
  return viewer.kind === 'admin' || game.revealed ? participant : { ...participant, ...unknownResults };
}

export function archiveDeliveryMap(deliveries: GameArchiveEventInput['deliveries']): Record<string, GameArchiveEventPayload> {
  return Object.fromEntries((deliveries ?? []).map(delivery => [delivery.accountId, delivery.payload]));
}

export function legacyArchive(result: GameResult): GameArchiveStart {
  return {
    gameId: result.gameId, roomId: null, title: null, source: 'legacy', startedAt: null, roster: 'human',
    storytellerType: 'unknown',
    participants: result.players.map(({ accountId, seat, displayName }) => ({
      actorId: accountId, accountId, seat, displayName, kind: 'player', actorType: 'human',
    })),
  };
}

export function legacyArchiveOutcome(result: GameResult): GameArchiveUpdate {
  return {
    status: 'finished', endedAt: result.endedAt, winner: result.winner, revealed: true, incomplete: true,
    participants: result.players.map(({ accountId, role, alignment, won, alive }) => ({
      actorId: accountId, role, alignment, won, alive,
    })),
  };
}

export function legacyArchiveEvents(result: GameResult): GameArchiveEvent[] {
  return result.journal.map(entry => ({ id: entry.id, order: entry.seq, payload: { kind: 'journal', entry } }));
}
