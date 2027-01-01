import { useCopy } from '../../../shared/i18n';
import { useRoomTime, type RoomTime } from '../roomTime';

export function Clock({ deadline, now, paused, disconnected, label, compact }: { deadline?: number; now: RoomTime; paused?: boolean; disconnected?: boolean; label?: string; compact?: boolean }) {
  const { t } = useCopy();
  const running = !!deadline && !paused && !disconnected;
  const seconds = useRoomTime(now, time => deadline ? Math.max(0, Math.ceil((deadline - time) / 1000)) : null, running);
  return <div className={`game-clock ${seconds !== null && seconds <= 10 ? 'game-clock--urgent' : ''}`}>
    <span className={compact ? 'sr-only' : undefined}>{label ?? t('剩余时间')}</span>
    <strong>{disconnected ? (compact ? t('断线') : t('连接中断，等待同步')) : paused ? (compact ? t('暂停') : t('已暂停，等待声明裁定')) : seconds === null ? '— : —' : `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`}</strong>
  </div>;
}
