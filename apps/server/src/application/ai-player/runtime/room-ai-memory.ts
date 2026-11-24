import type { PlayerDisclosure, PlayerResult, PlayerSpeechIntent, PlayerSpeechMemo, PlayerStrategy } from '@ticktale/llm';

interface Receipt {
  readonly gameId: string;
  readonly playerId: string;
  readonly requestId: string;
  readonly bubble: number;
  readonly sourceId: string;
  readonly body: string;
  readonly peerId?: string;
  readonly recipients: readonly string[];
}
type Speech = PlayerResult<PlayerSpeechIntent>;
interface SeatMemory {
  strategy: PlayerStrategy;
  readonly drafts: Map<string, Speech>;
  readonly delivered: Map<string, PlayerDisclosure[]>;
}

/** One instance per game binding. Drafts are private; only confirmed room entries can anchor disclosure tags. */
export function createRoomAiMemory(gameId: string, memberIds: readonly string[]) {
  const seats = new Map<string, SeatMemory>(memberIds.map(id => [id, { strategy: { considerRoleId: null }, drafts: new Map(), delivered: new Map() }]));
  function limit<V>(rows: Map<string, V>, size: number) {
    if (rows.size > size) rows.delete(rows.keys().next().value!);
  }
  return {
    project(memberId: string) {
      const seat = seats.get(memberId);
      if (!seat) throw new Error('座位不属于当前对局');
      return { strategy: { ...seat.strategy }, disclosedToAudience: [...seat.delivered.values()].flat().map(row => ({ ...row })) };
    },
    rememberResult(result: Speech) {
      const seat = seats.get(result.playerId);
      if (result.gameId !== gameId || !seat) return;
      seat.drafts.delete(result.requestId);
      const memo = result.memo;
      if (!memo) return;
      if (memo.considerRoleId !== undefined) seat.strategy = { ...seat.strategy, considerRoleId: memo.considerRoleId };
      if (memo.reconsiderOn !== undefined) seat.strategy = { ...seat.strategy, reconsiderOn: memo.reconsiderOn };
      if (result.intent.kind !== 'silent' && memo.marks?.length) {
        seat.drafts.set(result.requestId, structuredClone(result));
        limit(seat.drafts, 32);
      }
    },
    applyDelivery(receipt: Receipt): boolean {
      const seat = seats.get(receipt.playerId);
      if (!seat || gameId !== receipt.gameId || seat.delivered.has(receipt.sourceId) || !receipt.recipients.includes(receipt.playerId)) return false;
      const draft = seat.drafts.get(receipt.requestId);
      if (!draft || draft.intent.kind === 'silent' || !Number.isInteger(receipt.bubble) || receipt.bubble < 0) return false;
      const peerId = draft.intent.kind === 'direct' ? draft.intent.peerId : undefined;
      if (receipt.peerId !== peerId || (peerId && !receipt.recipients.includes(peerId))) return false;
      const words = [draft.intent.body, ...draft.intent.followUps ?? []];
      if (words[receipt.bubble] !== receipt.body) return false;
      const remaining: NonNullable<PlayerSpeechMemo['marks']> = draft.memo?.marks ?? [];
      const marks = remaining.filter(mark => mark.bubble === receipt.bubble);
      if (!marks.length) return false;
      seat.delivered.set(receipt.sourceId, marks.map(mark => ({ sourceId: receipt.sourceId, kind: mark.kind })));
      limit(seat.delivered, 128);
      const rest = remaining.filter(mark => mark.bubble !== receipt.bubble);
      if (!rest.length) seat.drafts.delete(receipt.requestId);
      else seat.drafts.set(receipt.requestId, { ...draft, memo: { ...draft.memo, marks: rest } });
      return true;
    },
    dispose() { seats.clear(); },
  };
}
export type RoomAiMemory = ReturnType<typeof createRoomAiMemory>;
