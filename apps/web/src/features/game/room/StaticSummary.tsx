import { useCopy } from '../../../shared/i18n';
import { baseSetupComposition, SETUP_TEAMS } from '@ticktale/core';
import { CATEGORY_NAMES } from '../../../shared/roles/catalog';
import type { RoomSnapshot } from '../model';
import { regularSeats } from '../table-extras/table';

export function StaticSummary({ snapshot, tab }: { snapshot: RoomSnapshot; tab: 'status' | 'script' | 'members' }) {
  const { t, label } = useCopy();
  const regular = regularSeats(snapshot);
  const travelers = snapshot.extras?.travelers.length;
  const composition = baseSetupComposition(regular.length);
  if (tab === 'script' && (!snapshot.script || !composition)) return null;
  const members = snapshot.roomMembers;
  const occupied = members.filter(member => member.seat !== null).length;
  const metrics: { label: string; title?: string; value: number }[] = tab === 'script' && composition
    ? SETUP_TEAMS.map(team => ({ label: CATEGORY_NAMES[team], value: composition[team] }))
    : tab === 'members' ? [
      { label: t('成员'), value: members.length },
      { label: t('已落座'), value: occupied },
      { label: t('未落座'), value: members.length - occupied },
      { label: t('空座位'), value: Math.max(0, snapshot.seats.length - occupied) },
    ] : [
      { label: travelers ? t('普通') : t('座位'), value: regular.length },
      travelers ? { label: t('旅行者'), value: travelers } : { label: t('已落座'), value: regular.filter(seat => seat.playerId).length },
      { label: t('存活'), value: snapshot.seats.filter(seat => seat.playerId && seat.alive).length },
      { label: t('死亡票'), title: t('剩余死亡票'), value: snapshot.seats.filter(seat => seat.playerId && !seat.alive && !seat.deadVoteUsed).length },
    ];
  return <dl className="game-panel-summary" aria-label={tab === 'script' ? t('剧本人数配置') : tab === 'members' ? t('房间成员概况') : t('对局人数概况')}>{metrics.map(metric => <div key={metric.label}><dt title={metric.title}>{label(metric.label)}</dt><dd>{metric.value}</dd></div>)}</dl>;
}
