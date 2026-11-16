import type { RoomViewDto } from '@ticktale/protocol';

export function isHumanStoryteller(room: Pick<RoomViewDto, 'storyteller'>, accountId: string): boolean {
  return room.storyteller.kind === 'human' && room.storyteller.accountId === accountId;
}
