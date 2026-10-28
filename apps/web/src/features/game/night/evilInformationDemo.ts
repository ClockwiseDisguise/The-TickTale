import { roleById } from '../catalog';
import type { NightAction, Seat, SecretSeat } from '../model';

/** Local service stand-in. Recognition payloads are supplied to the host, never inferred by UI. */
export function demoRecognition(roleId: string, seats: (Seat & SecretSeat)[]): NightAction['recognition'] {
  if (!['__minions', '__demon'].includes(roleId)) return;
  const minions = seats.filter(item => roleById(item.trueRole)?.category === 'minion');
  const demons = seats.filter(item => roleById(item.trueRole)?.category === 'demon');
  const recipients = roleId === '__minions' ? minions : demons;
  const players = roleId === '__minions' ? demons : minions;
  const names = players.map(item => `${item.number}号 ${item.name}`).join('、') || '无';
  return { recipientIds: recipients.map(item => item.id), playerIds: players.map(item => item.id), text: `${roleId === '__minions' ? '恶魔' : '爪牙'}：${names}。` };
}
