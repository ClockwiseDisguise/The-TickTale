import { journalRoleName, renderJournalEntry } from '@ticktale/characters/journal-text';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameDto, JournalPageDto, SnapshotDto } from '@ticktale/protocol';
import type { AuthorizedSeatEvent } from '@ticktale/communication';

type JournalEntry = JournalPageDto['entries'][number];

/** Use exact registry IDs from the public script, including IDs without a catalogue entry. */
export function playerScriptRoleIds(snapshot: Pick<SnapshotDto, 'setup'>): readonly string[] {
  return [...(snapshot.setup.script?.roles ?? [])];
}

export function playerScriptRoles(snapshot: Pick<SnapshotDto, 'setup'>) {
  return playerScriptRoleIds(snapshot).flatMap(id => {
    const role = publicRoleDescription(id);
    return role ? [{ id, name: role.name, ability: role.text }] : [];
  });
}

export function publicJournalKind({ event }: JournalEntry): 'public' | 'death' {
  if ((event.type === 'life.announced' && !event.alive)
    || ((event.type === 'execution.resolved' || event.type === 'declaration.resolved') && event.died)) return 'death';
  return 'public';
}

export function ownPublicAction(entry: JournalEntry, seat: number): string | undefined {
  const { event } = entry;
  switch (event.type) {
    case 'nomination.made': return event.nominator === seat ? renderJournalEntry(entry) : undefined;
    case 'public.claim': return event.seat === seat ? renderJournalEntry(entry) : undefined;
    case 'declaration.resolved': return event.actor === seat ? renderJournalEntry(entry) : undefined;
    case 'vote.cast': {
      const casts = event.casts.filter(cast => cast.voter === seat);
      return casts.length ? renderJournalEntry({ ...entry, event: { ...event, casts } }) : undefined;
    }
    default: return undefined;
  }
}

export function acceptedVoteText({ nominator, nominee, raised, useDeadVote }: Extract<AuthorizedSeatEvent, { kind: 'vote' }>): string {
  return `${nominator}号提名${nominee}号：${raised ? '举手' : '未举手'}${useDeadVote ? '，确认使用死亡票' : ''}。`;
}

export function acceptedRoleActionText({ roleId, state }: Extract<AuthorizedSeatEvent, { kind: 'role-action' }>): string {
  return `${journalRoleName(roleId)}：${state === 'received' ? '已收到本次操作的信息' : '本次操作已结束'}。`;
}

export const phaseKey = (game: GameDto) => JSON.stringify([game.id, game.lifecycle, game.dayNumber, game.phase, game.dayStage ?? null]);
export const running = (snapshot: SnapshotDto | undefined): snapshot is SnapshotDto & { game: GameDto & { self: NonNullable<GameDto['self']> } } =>
  snapshot?.room.status === 'playing' && !!snapshot.game?.self && (snapshot.game.lifecycle === 'running'
    || (snapshot.game.lifecycle === 'ready' && snapshot.game.busy && snapshot.game.operation === 'enterNight'));
export const optionalWindow = (game: GameDto) => game.phase === 'day' && !game.busy && !game.pendingNomination && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview;
