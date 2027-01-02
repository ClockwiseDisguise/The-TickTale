import type {
  GameArchiveActor, GameArchiveEvent, GameArchiveEventInput, GameArchiveEventPayload, GameArchiveParticipant,
  GameArchiveParticipantUpdate, GameArchiveStart, GameArchiveSummary, GameArchiveUpdate, GameArchiveViewer, GameResult,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

export function validateSimulationActors(input: GameArchiveStart): void {
  const simulated = input.source === 'simulation' || input.source === 'live-storytelling';
  for (const actor of input.participants) {
    if (actor.kind === 'controller' && (input.source !== 'simulation' || actor.actorType !== 'human' || actor.seat !== null)) {
      throw new Error('invalid simulation controller');
    }
    if (actor.actorType === 'simulated' && (!simulated || actor.kind !== 'player' || actor.seat === null || actor.accountId !== null)) {
      throw new Error('invalid simulated seat');
    }
  }
}

export function archiveCursor(game: GameArchiveSummary) {
  return { at: game.startedAt ?? game.endedAt ?? 0, gameId: game.gameId };
}

/** Rebinding a seat keeps each participant's private delivery history under its own account. */
export function archiveAdmission(game: GameArchiveSummary, changes: GameArchiveUpdate): GameArchiveActor | undefined {
  if (!changes.admission || game.status !== 'running' || game.source !== 'room') return;
  const { accountId, seat, displayName } = changes.admission;
  if (!Number.isSafeInteger(seat) || seat <= 0 || seat > 20) throw new Error('invalid arrival seat');
  return { kind: 'player', actorType: 'human', accountId, actorId: accountId, seat, displayName };
}

export function archiveUpdate(game: GameArchiveSummary, changes: GameArchiveUpdate) {
  const arrival = archiveAdmission(game, changes) && changes.admission;
  let deal = game.deal ?? changes.deal;
  if (deal && changes.depth) deal = { ...deal, depth: changes.depth };
  if (deal && changes.voiceMembers !== undefined) deal = { ...deal, voiceMembers: changes.voiceMembers };
  const act = changes.action;
  if (deal && act && game.startedAt !== null && act.at >= game.startedAt && deal.activity?.lastWrite !== act.key) {
    const slot = Math.floor((act.at - game.startedAt) / 300_000);
    const bins = { ...deal.activity?.bins };
    bins[slot] = (bins[slot] ?? 0) + 1;
    deal = { ...deal, activity: { bins, lastAt: Math.max(deal.activity?.lastAt ?? 0, act.at), lastWrite: act.key } };
  }
  if (arrival && deal && (arrival.guest || deal.guest)) {
    const codes = new Set(deal.guest?.codes);
    if (arrival.guest && arrival.guestCode) codes.add(arrival.guestCode);
    deal = { ...deal, guest: {
      identity: arrival.guest && deal.guest?.identity === 'guest' ? 'guest' : 'mixed', codes: [...codes],
    } };
  }
  const metadata = {
    ...(deal && deal !== game.deal && { deal }),
    ...(changes.deal && !game.deal && { startedAt: changes.dealtAt ?? game.startedAt }),
    ...(changes.progress && { progress: changes.progress }),
  };
  const status = game.status === 'finished' ? 'finished' : changes.status ?? game.status;
  const incomplete = game.incomplete || changes.incomplete === true;
  if (game.status === 'finished' && changes.status === 'interrupted') {
    return { ...metadata, status, endedAt: game.endedAt, winner: game.winner, revealed: game.revealed, incomplete };
  }
  const endedAt = status === game.status
    ? game.endedAt ?? (status === 'running' ? null : changes.endedAt ?? null)
    : changes.endedAt ?? (status === 'finished' && game.status === 'running' ? game.endedAt : null);
  return {
    ...metadata, status, endedAt,
    // 重试或后续清理不能改写先前的原因。恢复后完成对局要同时清掉原因。
    interruptionReason: status === 'interrupted' ? game.interruptionReason ?? changes.interruptionReason ?? null : null,
    winner: game.winner ?? (status === 'finished' ? changes.winner ?? null : null),
    revealed: game.revealed || (status === 'finished' && changes.revealed === true),
    incomplete,
  };
}

const unknownResults = { role: null, alignment: null, won: null, alive: null } as const;
const resultField = { role: 1, alignment: 2, won: 4, alive: 8 } as const;
export const ALL_CONFIRMED_PARTICIPANT_FIELDS = resultField.role | resultField.alignment | resultField.won | resultField.alive;

export interface StoredArchiveParticipant extends GameArchiveParticipant {
  readonly confirmedFields: number;
}

export function archiveParticipant(actor: GameArchiveActor): StoredArchiveParticipant {
  return { ...actor, ...unknownResults, confirmedFields: 0 };
}

export function archiveParticipantUpdate(
  participant: StoredArchiveParticipant, changes: GameArchiveParticipantUpdate, confirm: boolean,
) {
  let confirmedFields = participant.confirmedFields;
  const update = <T>(field: number, previous: T, incoming: T | undefined): T => {
    if (incoming === undefined || (confirmedFields & field) !== 0) return previous;
    if (confirm) confirmedFields |= field;
    return incoming;
  };
  return {
    role: update(resultField.role, participant.role, changes.role),
    alignment: update(resultField.alignment, participant.alignment, changes.alignment),
    won: update(resultField.won, participant.won, changes.won),
    alive: update(resultField.alive, participant.alive, changes.alive),
    confirmedFields,
  };
}

export function projectArchiveSummary(game: GameArchiveSummary, viewer: GameArchiveViewer): GameArchiveSummary {
  const { starterDisplayName, starterUsername, progress, deal, interruptionReason, ...summary } = game;
  if (viewer.kind === 'admin') return { ...summary, starterDisplayName, starterUsername,
    ...(progress && { progress }), ...(deal && { deal }), ...(interruptionReason && { interruptionReason }) };
  return game.revealed ? summary : { ...summary, winner: null };
}

export function projectArchiveParticipant(
  participant: StoredArchiveParticipant, game: GameArchiveSummary, viewer: GameArchiveViewer,
): GameArchiveParticipant {
  const { confirmedFields, ...snapshot } = participant;
  if (viewer.kind === 'admin') return snapshot;
  if (!game.revealed) return { ...snapshot, ...unknownResults };
  return {
    ...snapshot,
    role: (confirmedFields & resultField.role) ? snapshot.role : null,
    alignment: (confirmedFields & resultField.alignment) ? snapshot.alignment : null,
    won: (confirmedFields & resultField.won) ? snapshot.won : null,
    alive: (confirmedFields & resultField.alive) ? snapshot.alive : null,
  };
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

export function resultArchive(result: GameResult): GameArchiveStart {
  return {
    gameId: result.gameId, roomId: null, title: null, source: 'result', startedAt: null, roster: 'human',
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

export function resultArchiveEvents(result: GameResult): GameArchiveEvent[] {
  return result.journal.map(entry => ({ id: entry.id, order: entry.seq, payload: { kind: 'journal', entry } }));
}
