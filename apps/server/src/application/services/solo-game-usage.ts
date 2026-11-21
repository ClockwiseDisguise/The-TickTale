import { createRoomGameUsage, type RoomGameUsageSummary } from './room-game-usage.js';

export interface SoloGameUsageSummary extends Omit<RoomGameUsageSummary, 'roomId' | 'gameId' | 'buckets'> {
  readonly soloId: string;
  readonly buckets: readonly Omit<RoomGameUsageSummary['buckets'][number], 'actorId' | 'day'>[];
}

export function legacyUsageSummary(soloId: string, value: RoomGameUsageSummary): SoloGameUsageSummary {
  const { roomId: _room, gameId: _game, buckets, ...summary } = value;
  const groups = new Map<string, SoloGameUsageSummary['buckets'][number]>();
  for (const { actorId: _actor, day: _day, ...bucket } of buckets) {
    const key = JSON.stringify([bucket.model, bucket.task, bucket.attempt]);
    const previous = groups.get(key);
    if (!previous) groups.set(key, bucket);
    else { previous.requests += bucket.requests; previous.receipts += bucket.receipts;
      previous.inputTokens += bucket.inputTokens; previous.outputTokens += bucket.outputTokens; }
  }
  return { ...summary, soloId, buckets: [...groups.values()] };
}

/** Legacy log format for consumers of the fixed-seat game endpoint. */
export function createSoloGameUsage(soloId: string, report?: (summary: SoloGameUsageSummary) => void) {
  const usage = createRoomGameUsage(soloId, soloId, summary => report?.(legacyUsageSummary(soloId, summary)));
  return { ...usage, onRequest: usage.observe('solo', 0) };
}
export type SoloGameUsage = ReturnType<typeof createSoloGameUsage>;
