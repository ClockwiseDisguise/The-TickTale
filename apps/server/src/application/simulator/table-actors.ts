import { createHash } from 'node:crypto';
import type { AccountProfileDto, ClientRequest, RoomViewDto } from '@ticktale/protocol';
import { SinglePlayerError } from './error.js';
import type { Simulation } from './single-player.js';

type TableRequest = Extract<ClientRequest, { type: 'room.tableAction' }>;
const prefix = 'traveler-actor-';
export const isTableActor = (id: string) => id.startsWith(prefix);

/** 使用存档中已有的请求标识，回放不会占用普通座位的虚拟账号序列。 */
export const tableActorId = (requestId: string) =>
  prefix + createHash('sha256').update(requestId).digest('hex').slice(0, 32);

export async function applyTableAction(sim: Simulation, requester: AccountProfileDto, command: TableRequest,
  addProfile: (name: string, id: string) => void) {
  const { action } = command.payload;
  let created: string | undefined;
  if (action.kind === 'admit') {
    if (requester.id !== sim.hostId) throw new SinglePlayerError(403, 'forbidden');
    if (action.accountId) {
      if (!sim.profiles.has(action.accountId)) throw new SinglePlayerError(403, 'forbidden');
    } else {
      if (!action.name) throw new SinglePlayerError(400, 'invalid-request');
      created = tableActorId(command.requestId);
      if (sim.profiles.has(created)) throw new SinglePlayerError(400, 'invalid-request');
      addProfile(action.name, created);
      command = { ...command, payload: { ...command.payload, action: { ...action, accountId: created } } };
    }
  }
  try {
    const room = await sim.runtime.application.request(requester, command) as RoomViewDto;
    for (const id of sim.profiles.keys()) {
      if (isTableActor(id) && !room.members.some(member => member.accountId === id)
        && !room.extras?.reservations?.some(booking => booking.accountId === id)) {
        sim.profiles.delete(id);
        sim.names.delete(id);
      }
    }
    return room;
  } catch (error) {
    if (created) sim.profiles.delete(created);
    throw error;
  }
}
