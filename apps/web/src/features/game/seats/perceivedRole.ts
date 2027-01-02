import { isPreparing, isStoryteller, type RoomSnapshot } from '../model';

/** 座位预设声明的认知身份和炼金术士配方在角标编辑。预留的爪牙名额没有座位。 */
export function isSeatRoleChoice(choice: RoomSnapshot['setupChoices'][number]) {
  return choice.kind !== 'seat' && (choice.id === 'disguise' || choice.id === 'ability');
}

export function seatRoleChoice(snapshot: RoomSnapshot, seat: number) {
  if (!isStoryteller(snapshot) || !isPreparing(snapshot)) return;
  return snapshot.setupChoices.find(item => item.seat === seat && isSeatRoleChoice(item));
}
