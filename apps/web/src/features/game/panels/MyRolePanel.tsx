import { BookOpen, Moon } from 'lucide-react';
import { useId, useState } from 'react';
import { CATEGORY_NAMES, roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { JournalList } from '../journal/JournalList';
import { journalRoleId, journalRoleName, personalJournalEntries } from '../journal/journalRendering';
import { ActionCard } from '../night/ActionCard';
import { ChoiceResultCard, ReceivedNightInformation } from '../night/NightInformation';
import { roleIdle } from '../night/roleIdle';
import { GrimoireControls } from './GrimoirePanel';
import type { PanelProps } from './types';
import { GameText, RoleName } from '../text/GameText';

export function MyRolePanel({ room, snapshot, send, begin, now }: PanelProps) {
  const abilityId = useId();
  const timelineId = useId();
  const [expandedAction, setExpandedAction] = useState<string>();
  const role = roleById(snapshot.myRole?.roleId);
  if (room.viewer === 'spectator' && snapshot.phase !== 'setup') return <EmptyState title="观众席" description="你可以查看公开对局状态、剧本与公开事件。角色和技能内容对观众保密。" icon={<BookOpen />} />;
  if (!role) return <div className="game-panel-body"><EmptyState title="角色尚未分发" description={snapshot.selfSeatId ? '你已落座。等待说书人完成配置并分发角色。' : '选择左侧一个空座位，加入即将开始的故事。'} icon={<Moon size={38} />} /></div>;
  const action = snapshot.myAction;
  const hasUrgentAction = snapshot.phase === 'night' && (!!snapshot.grimoire || (!!action && action.stage !== 'complete' && action.canAnswer !== false));
  const abilityContext = `${snapshot.round}:${role.id}:${snapshot.grimoire ? 'grimoire' : action?.id}`;
  const abilityExpanded = !hasUrgentAction || expandedAction === abilityContext;
  const seat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const selfSeat = seat?.number;
  const inheritedAbility = roleById(snapshot.myRole?.abilityRoleId);
  const personalEntries = personalJournalEntries(snapshot.journal, selfSeat);
  const identities = personalEntries.flatMap(entry => {
    if (entry.event.type !== 'information.received' || entry.event.channel !== 'setup' || entry.event.actualMessage.type !== 'identity') return [];
    return [{ id: entry.id, ...entry.event.actualMessage }];
  }).filter((identity, index, all) => index === 0 || identity.role !== all[index - 1]!.role || identity.alignment !== all[index - 1]!.alignment);
  const identityText = identities.length > 1 ? new Map(identities.map((identity, index) => {
    const previous = identities[index - 1];
    const prefix = previous ? `${journalRoleName(previous.role)} → ` : '初始身份：';
    return [identity.id, `${prefix}${journalRoleName(identity.role)} · ${identity.alignment === 'good' ? '善良阵营' : '邪恶阵营'}`];
  })) : undefined;
  const displayedActionId = snapshot.phase === 'night' && !snapshot.grimoire && action?.stage === 'complete' ? action.id : undefined;
  const history = snapshot.actionHistory?.filter(entry => entry.roleId !== 'Fortuneteller' && entry.id !== displayedActionId && (entry.targets.length || entry.roleTargets.length) &&
    !personalEntries.some(item => item.event.type === 'choice.made' && journalRoleId(item.event.displayRole) === journalRoleId(entry.roleId) && item.day + 1 === entry.round)) ?? [];
  return <div className="game-panel-body game-stack">
    <header className="my-role-card">
      <RoleIcon role={role} size={64} />
      <div className="my-role-card__copy">
        <div className="my-role-card__identity">
          <h2><RoleName id={role.id} /></h2>
          <span className={`faction-label faction-label--${snapshot.myRole?.faction}`}><GameText text={snapshot.myRole?.faction === 'good' ? '善良阵营' : '邪恶阵营'} /> · {CATEGORY_NAMES[role.category]}</span>
          {snapshot.myRole?.remaining !== undefined && <span className="remaining-uses">剩余次数 <strong>{snapshot.myRole.remaining}</strong></span>}
        </div>
        <div className="my-role-card__ability">
          <p id={abilityId} className={`ability-description${abilityExpanded ? '' : ' ability-description--truncated'}`}>{role.text}</p>
          {hasUrgentAction && <button type="button" className="text-button" aria-expanded={abilityExpanded} aria-controls={abilityId} onClick={() => setExpandedAction(abilityExpanded ? undefined : abilityContext)}>{abilityExpanded ? '收起能力说明' : '展开能力说明'}</button>}
        </div>
        {abilityExpanded && inheritedAbility && <div className="game-callout">已获得{inheritedAbility.name}的能力：{inheritedAbility.text}</div>}
      </div>
    </header>
    <section className="game-section"><h3>技能操作</h3>{snapshot.phase === 'night' ? snapshot.grimoire ? <GrimoireControls snapshot={snapshot} send={send} now={now} /> : action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host={false} now={now} /> : <div className="game-waiting"><Moon size={20} aria-hidden="true" /><p>{snapshot.grimoireCompleted ? '本夜魔典展示已结束，等待黎明。' : snapshot.nightInformation?.some(info => info.channel === 'ability' && info.round === snapshot.round && info.sourceRoleId === role.id) ? '本夜信息已送达，可在下方回看。' : roleIdle(role.id, snapshot.round, seat?.alive)}</p></div> : <p className="muted">{snapshot.phase === 'finished' ? '本局已结束，技能操作已冻结。' : '夜晚技能将在轮到你的行动时开启。'}</p>}
      {snapshot.network.connection !== 'connected' && <p role="status">连接中断，恢复后同步当前行动。</p>}
    </section>
    <ReceivedNightInformation information={snapshot.nightInformation ?? []} seats={snapshot.seats} />
    <section className="game-section" aria-labelledby={timelineId}><h3 id={timelineId}>能力与身份记录</h3>
      <JournalList entries={personalEntries} seats={snapshot.seats} reader={{ selfSeat }} textByEntryId={identityText}
        nightHistory={history.map(entry => ({ id: entry.id, round: entry.round, content: <>
          <p className="muted">{entry.round !== undefined && `第 ${entry.round} 夜 · `}<RoleName id={entry.roleId} /></p>
          <ChoiceResultCard playerIds={entry.targets} roleIds={entry.roleTargets} seats={snapshot.seats} />
        </> }))} />
    </section>
  </div>;
}
