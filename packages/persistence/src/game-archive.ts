import type {
  GameArchiveActor, GameArchiveEvent, GameArchiveEventInput, GameArchiveEventPayload, GameArchiveParticipant,
  GameArchiveParticipantUpdate, GameArchiveStart, GameArchiveSummary, GameArchiveUpdate, GameArchiveViewer, GameResult,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

export function archiveCursor(game: GameArchiveSummary) {
  return { at: game.startedAt ?? game.endedAt ?? 0, gameId: game.gameId };
}

export function archiveUpdate(game: GameArchiveSummary, changes: GameArchiveUpdate) {
  const status = game.status === 'finished' ? 'finished' : changes.status ?? game.status;
  const incomplete = game.incomplete || changes.incomplete === true;
  if (game.status === 'finished' && changes.status === 'interrupted') {
    return { status, endedAt: game.endedAt, winner: game.winner, revealed: game.revealed, incomplete };
  }
  const endedAt = status === game.status
    ? game.endedAt ?? (status === 'running' ? null : changes.endedAt ?? null)
    : changes.endedAt ?? (status === 'finished' && game.status === 'running' ? game.endedAt : null);
  return {
    status,
    endedAt,
    winner: game.winner ?? (status === 'finished' ? changes.winner ?? null : null),
    revealed: game.revealed || (status === 'finished' && changes.revealed === true),
    incomplete,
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

/** 一批内同一账号只保留事件的首次可见投影。 */
export function archiveEventGrants(inputs: readonly GameArchiveEventInput[], accounts: ReadonlySet<AccountId>) {
  const byAccount = new Map([...accounts].map(accountId => [accountId, new Set<string>()]));
  const grants: { accountId: AccountId; eventId: string; isPublic: boolean; payload: GameArchiveEventPayload }[] = [];
  for (const input of inputs) {
    const deliveries = new Map((input.deliveries ?? []).map(delivery => [delivery.accountId, delivery.payload]));
    for (const accountId of input.publicPayload ? accounts : deliveries.keys()) {
      const seen = byAccount.get(accountId);
      if (!seen || seen.has(input.id)) continue;
      const own = deliveries.get(accountId);
      const payload = own ?? input.publicPayload;
      if (!payload) continue;
      grants.push({ accountId, eventId: input.id, isPublic: own === undefined, payload });
      seen.add(input.id);
    }
  }
  return grants;
}

export function visibleArchiveEvent(order: number, payload: GameArchiveEventPayload): GameArchiveEvent {
  return { id: `visible:${order}`, order, payload };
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

export function archiveOutcome(result: GameResult, actors: readonly GameArchiveActor[]) {
  const bySeat = new Map(result.players.map(player => [player.seat, player]));
  return {
    status: 'finished' as const,
    endedAt: result.endedAt,
    winner: result.winner,
    participants: actors.flatMap(actor => {
      const player = actor.seat === null ? undefined : bySeat.get(actor.seat);
      if (!player || actor.kind !== 'player' || actor.accountId !== player.accountId) return [];
      const { role, alignment, won, alive } = player;
      return [{ actorId: actor.actorId, role, alignment, won, alive }];
    }),
  };
}

export function legacyArchiveEvents(result: GameResult): GameArchiveEvent[] {
  return result.journal.map(entry => ({ id: entry.id, order: entry.seq, payload: { kind: 'journal', entry } }));
}
