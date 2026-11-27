import { BookOpen, Moon } from 'lucide-react';
import { CATEGORY_NAMES, roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { Disclosure } from '../../../shared/ui/Disclosure';
import { JournalList } from '../journal/JournalList';
import { journalPhase, journalRoleId, journalRoleName, personalJournalEntries } from '../journal/journalRendering';
import { ActionCard } from '../night/ActionCard';
import { ChoiceResultCard, ReceivedNightInformation } from '../night/NightInformation';
import { roleIdle } from '../night/roleIdle';
import { GrimoireControls } from './GrimoirePanel';
import type { PanelProps } from './types';
import { GameText, RoleName } from '../text/GameText';

export function MyRolePanel({ room, snapshot, send, begin, now }: PanelProps) {
  const role = roleById(snapshot.myRole?.roleId);
  if (room.viewer === 'spectator' && snapshot.phase !== 'setup') return <EmptyState title="观众席" description="你可以查看公开对局状态、剧本与公开事件。角色和技能内容对观众保密。" icon={<BookOpen />} />;
  if (!role) return <div className="game-panel-body"><EmptyState title="角色尚未分发" description={snapshot.selfSeatId ? '你已落座。等待说书人完成配置并分发角色。' : '选择左侧一个空座位，加入即将开始的故事。'} icon={<Moon size={38} />} /></div>;
  const action = snapshot.myAction;
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const personalEntries = personalJournalEntries(snapshot.journal, selfSeat);
  const identities = personalEntries.flatMap(entry => {
    if (entry.event.type !== 'information.received' || entry.event.channel !== 'setup' || entry.event.actualMessage.type !== 'identity') return [];
    return [{ id: entry.id, phase: journalPhase(entry), ...entry.event.actualMessage }];
  }).filter((identity, index, all) => index === 0 || identity.role !== all[index - 1]!.role || identity.alignment !== all[index - 1]!.alignment);
  const displayedActionId = snapshot.phase === 'night' && !snapshot.grimoire && action?.stage === 'complete' ? action.id : undefined;
  const history = snapshot.actionHistory?.filter(entry => entry.roleId !== 'Fortuneteller' && entry.id !== displayedActionId && (entry.targets.length || entry.roleTargets.length) &&
    !personalEntries.some(item => item.event.type === 'choice.made' && journalRoleId(item.event.displayRole) === journalRoleId(entry.roleId) && item.day + 1 === entry.round)) ?? [];
  return <div className="game-panel-body"><div className="my-role-heading"><RoleIcon role={role} size={94} /><div><h2><RoleName id={role.id} /></h2><span className={`faction-label faction-label--${snapshot.myRole?.faction}`}><GameText text={snapshot.myRole?.faction === 'good' ? '善良阵营' : '邪恶阵营'} /> · {CATEGORY_NAMES[role.category]}</span></div></div>
    {identities.length > 1 && <section className="game-section" aria-label="身份历程"><h3>身份历程</h3><ol>{identities.map((identity, index) => <li key={identity.id}>
      <span className="game-text--muted">{identity.phase}</span> · <GameText text={`${index === 0 ? '初始身份：' : `${journalRoleName(identities[index - 1]!.role)} → `}${journalRoleName(identity.role)} · ${identity.alignment === 'good' ? '善良阵营' : '邪恶阵营'}`} />
    </li>)}</ol></section>}
    <section className="game-section"><h3>你的能力</h3><p className="ability-description">{role.text}</p>{snapshot.myRole?.abilityRoleId && <div className="game-callout"><span>已获得{roleById(snapshot.myRole.abilityRoleId)?.name}的能力：{roleById(snapshot.myRole.abilityRoleId)?.text}</span></div>}{snapshot.myRole?.remaining !== undefined && <p className="remaining-uses">剩余次数 <strong>{snapshot.myRole.remaining}</strong></p>}</section>
    <section className="game-section"><h3>技能操作</h3>{snapshot.phase === 'night' ? snapshot.grimoire ? <GrimoireControls snapshot={snapshot} send={send} now={now} /> : action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host={false} now={now} /> : <div className="game-waiting"><Moon size={29} /><p>{snapshot.grimoireCompleted ? '本夜魔典展示已结束，等待黎明。' : snapshot.nightInformation?.some(info => info.channel === 'ability' && info.round === snapshot.round && info.sourceRoleId === role.id) ? '本夜信息已送达，可在下方回看。' : roleIdle(role.id, snapshot.round, snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive)}</p></div> : <p className="muted">{snapshot.phase === 'finished' ? '本局已结束，技能操作已冻结。' : '夜晚技能将在轮到你的行动时开启。'}</p>}
    </section>
    {snapshot.network.connection !== 'connected' && <p role="status">连接中断，恢复后同步当前行动。</p>}
    {history.length > 0 && <section className="game-section"><h3>已提交选择</h3>
      {history.map(action => <article key={action.id}>
        <p className="muted">{action.round !== undefined && `第 ${action.round} 夜 · `}<RoleName id={action.roleId} /></p>
        <ChoiceResultCard playerIds={action.targets} roleIds={action.roleTargets} seats={snapshot.seats} />
      </article>)}
    </section>}
    <section className="game-section"><h3>能力日志</h3><JournalList entries={personalEntries} seats={snapshot.seats} reader={{ selfSeat }} /></section>
    {!!snapshot.nightInformation?.some(info => info.messageType !== 'identity') && <Disclosure title="信息卡片" className="game-section journal-information-cards"><ReceivedNightInformation information={snapshot.nightInformation} seats={snapshot.seats} embedded /></Disclosure>}
  </div>;
}
