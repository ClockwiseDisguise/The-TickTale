import type { TableExtras, TableUpdate } from '@ticktale/core';
import { RoomError } from '../errors.js';
import type { SessionJournal } from '../session/journal.js';
import type { SessionRuntime } from '../session/types.js';

type Reservation = NonNullable<TableExtras['reservations']>[number];
type Admit = (update: TableUpdate) => void;
type Job = { reservation: Reservation; run: (admit: Admit) => Promise<void> };

/** 预约只保存在当前会话。只有夜间管线能消费，回答某个问题本身不触发入座。 */
export function createNightReservations(runtime: SessionRuntime, journal: SessionJournal) {
  const pending = new Map<string, Job>();
  let settling = false;
  const available = () => !runtime.disposed && !settling && runtime.operation === 'enterNight'
    && !runtime.declaring && runtime.engine.canInterruptNight;

  async function settle(admit: (update: TableUpdate, seat: number) => void) {
    settling = true;
    try {
      for (const [id, job] of pending) {
        await job.run(update => {
          const { seat } = job.reservation;
          admit(update, seat);
          journal.publishArrival(seat);
        });
        pending.delete(id);
      }
    } finally {
      pending.clear();
      settling = false;
      runtime.changed();
    }
  }

  return {
    get available() { return available(); },
    get list() { return Array.from(pending.values(), job => ({ ...job.reservation })); },
    reserve(reservation: Reservation, run: Job['run']) {
      if (!available()) throw new RoomError('game-busy', '当前行动已结束，请重新确认入座');
      if (pending.has(reservation.accountId)) throw new RoomError('role-conflict', '已为这名玩家预约入座');
      pending.set(reservation.accountId, { reservation, run });
      runtime.changed();
    },
    cancel(accountId: string) { pending.delete(accountId); },
    onBoundary: (admit: Parameters<typeof settle>[0]) => pending.size ? settle(admit) : undefined,
  };
}
