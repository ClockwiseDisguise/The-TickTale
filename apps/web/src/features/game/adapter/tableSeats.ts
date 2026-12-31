import type { RoomViewDto } from '@ticktale/protocol';
import type { NightInformation } from '../night/types';

/** 规则和日志都使用座号，界面用稳定标识引用当前圆桌上的人。 */
export function tableSeats(room?: RoomViewDto) {
  const travelers = new Map(room?.extras?.travelers.map(traveler => [traveler.seat, traveler]));
  const id = (seat: number) => travelers.get(seat)?.id ?? String(seat);
  const number = (value: number | string | undefined) =>
    room?.extras?.travelers.find(traveler => traveler.id === value)?.seat ?? Number(value);
  const order = room?.extras?.order ?? Array.from({ length: room?.seatCount ?? 0 }, (_, i) => i + 1);
  const info = (receipt: NightInformation): NightInformation => {
    if (!travelers.size) return receipt;
    const resolve = (value: string) => travelers.get(Number(value))?.id ?? value;
    const team = receipt.recognition;
    return {
      ...receipt, playerIds: receipt.playerIds.map(resolve),
      ...(team && { recognition: {
        ...team, demonId: resolve(team.demonId), demonIds: team.demonIds?.map(resolve),
        minionIds: team.minionIds.map(resolve), marionetteIds: team.marionetteIds?.map(resolve),
      } }),
    };
  };
  return { id, number, travelers, order, info };
}
