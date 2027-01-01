import { getCopy } from '../../../shared/i18n';
import { isStoryteller, type RoomSnapshot } from '../model';

export function phaseLabel(snapshot: RoomSnapshot) {
  const { t, phase } = getCopy();
  return snapshot.phase === 'setup' ? t('准备阶段') : snapshot.phase === 'finished'
    ? t('对局结算') : phase(snapshot.phase === 'night', snapshot.round);
}

export function phaseDeadline(snapshot: RoomSnapshot) {
  const action = isStoryteller(snapshot) ? snapshot.queue.find(item => item.status === 'active') : snapshot.myAction;
  const acting = action?.status === 'active' || action?.status === 'delegated';
  return (acting ? action.deadline : undefined) ?? snapshot.deadline;
}
