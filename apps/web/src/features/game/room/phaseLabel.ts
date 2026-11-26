import { isStoryteller, type RoomSnapshot } from '../model';

export const phaseLabel = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' ? '准备阶段' : snapshot.phase === 'night' ? `第 ${snapshot.round} 夜` : snapshot.phase === 'finished' ? '对局结算' : `第 ${snapshot.round} 天`;

export function phaseDeadline(snapshot: RoomSnapshot) {
  const action = isStoryteller(snapshot) ? snapshot.queue.find(item => item.status === 'active') : snapshot.myAction;
  const acting = action?.status === 'active' || action?.status === 'delegated';
  return (acting ? action.deadline : undefined) ?? snapshot.deadline;
}
