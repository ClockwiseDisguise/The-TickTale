import { seatIdsSchema, startConfigurationSchema } from '@ticktale/protocol';
import type { SnapshotDto } from '@ticktale/protocol';
import type { PreparationDraft } from './rules';

const draftSchema = startConfigurationSchema.extend({
  script: startConfigurationSchema.shape.script.nullable(),
  rolePresets: startConfigurationSchema.shape.rolePresets.min(0),
  seatIds: seatIdsSchema.optional(),
}).refine(draft => !draft.seatIds || draft.seatIds.length === draft.seatCount);
const key = (snapshot: SnapshotDto, accountId: string) => `ticktale:preparation:v1:${snapshot.room.id}:${snapshot.room.createdAt}:${accountId}`;

/** Tab-local, room-incarnation/account isolated. Cache is only a draft: restored
 * values are rechecked against current roles, seating and final server rules. */
export function readPreparationCache(snapshot: SnapshotDto, accountId: string): PreparationDraft | undefined {
  try {
    const parsed = draftSchema.safeParse(JSON.parse(sessionStorage.getItem(key(snapshot, accountId)) ?? 'null'));
    return parsed.success ? parsed.data : undefined;
  } catch { return undefined; }
}
export function writePreparationCache(snapshot: SnapshotDto, accountId: string, draft: PreparationDraft): void {
  try { sessionStorage.setItem(key(snapshot, accountId), JSON.stringify(draft)); } catch { /* Storage can be disabled; memory draft remains usable. */ }
}
export function clearPreparationCache(snapshot: SnapshotDto, accountId: string): void {
  try { sessionStorage.removeItem(key(snapshot, accountId)); } catch { /* Storage can be disabled. */ }
}
