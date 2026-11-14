import { GrimoireControls } from './GrimoirePanel';
import { roleIdle } from './night/roleIdle';
import { ReceivedNightInformation } from './night/NightInformation';
import { useEffect, useState } from 'react';
import { TIME_FIELDS } from '@ticktale/protocol';
import { AllocationCounts, SetupIssues, readyToDistribute } from './SetupFeedback';
import { BookOpen, Check, ChevronRight, Dices, MessageCircle, Moon, Sun, Trophy } from 'lucide-react';
import type { RoomEntry } from '../../shared/types';
import { EmptyState, Field } from '../../shared/ui';
import { CATEGORY_NAMES, SCRIPTS, roleById, scriptById } from './catalog';


import type { Faction, RoomSnapshot, Seat } from './model';
import type { JournalEntry } from '@ticktale/core';
import { JOURNAL_CATEGORIES, JOURNAL_CATEGORY_NAMES, JOURNAL_EVENT_NAMES, journalAudience, journalPhase, personalJournalEntries, renderJournalEntry } from './journalRendering';
import { isStoryteller, remoteWriteBlocked } from './model';
import { ActionCard } from './ActionCard';
import { NightQueue } from './night/NightQueue';
import type { SendCommand } from './ActionCard';
import { RoleIcon } from './RoleIcon';
import { VotingPanel } from './VotingPanel';
export { VotingPanel } from './VotingPanel';
import type { BeginSelection } from './StaticPanels';
import { PlayerSelection, RoleSelection } from './SelectionChoices';

export interface PanelProps { room: RoomEntry; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection; now: number }
export type AskConfirm = (title: string, body: string, action: () => void) => void;

export function SettingsPanel({ snapshot, send, begin, confirm, distribute }: PanelProps & { confirm: AskConfirm; distribute(): void }) {
  const [forcedWinner, setForcedWinner] = useState<Faction>('good');
  if (!isStoryteller(snapshot)) return null;
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt; const ended = snapshot.phase === 'finished';
  const writeBlocked = remoteWriteBlocked(snapshot);
  const hasPresets = snapshot.secretSeats.some(seat => seat.presetRole);
  const selectedScriptId = scriptById(snapshot.scriptId)?.id;
  const seatMin = snapshot.script?.minPlayers ?? 5;
  const seatMax = snapshot.script?.maxPlayers ?? 15;
  // 缩小座位不能裁掉已入座的玩家，输入框下限随最高已坐座位抬高。
  const occupiedSeats = snapshot.seats.flatMap(seat => seat.playerId ? [seat.number] : []);
  const seatFloor = Math.max(seatMin, ...occupiedSeats);
  const changeScript = (id: string) => { const action = () => send({ type: 'script', id }); if (hasPresets) confirm('更换剧本', '更换剧本将清空所有已预设角色，是否继续？', action); else action(); };
  return <div className="game-panel-body game-stack settings-panel">
    <h2 className="sr-only">对局设置</h2>
    <section className="game-section"><div className="section-heading"><h3>选择剧本</h3>{locked && <span className="pill">本局已锁定</span>}</div><div className="script-choices">{SCRIPTS.map(script => <button key={script.id} className={`script-choice ${selectedScriptId === script.id ? 'is-selected' : ''}`} disabled={locked || writeBlocked || !snapshot.roles.some(role => role.enabled && script.roles.includes(role.icon))} onClick={() => changeScript(script.id)}><img src={script.icon} alt="" /><strong>{script.name}</strong><small>{selectedScriptId === script.id ? '当前剧本' : '选择剧本'}</small></button>)}</div></section>
    <section className="game-section"><div className="section-heading"><h3>座位与角色</h3><span className="muted">{snapshot.seats.length} / {seatMax} 个座位</span></div>
      <div className="button-row"><SeatCountField count={snapshot.seats.length} min={seatFloor} max={seatMax} disabled={writeBlocked || locked} send={send} /><button className="button button--secondary" disabled={writeBlocked || locked || !snapshot.scriptId || snapshot.canRandomize === false} onClick={() => send({ type: 'randomize' })}><Dices size={16} />随机预设角色</button></div>
      <AllocationCounts snapshot={snapshot} />
      {!locked && snapshot.setupChoices.filter(choice => !(choice.id === 'disguise' && snapshot.secretSeats.find(seat => snapshot.seats.find(item => item.id === seat.id)?.number === choice.seat)?.presetRole === 'Drunk')).map(choice => <RoleSelection key={`${choice.seat}:${choice.id}`} snapshot={snapshot} begin={begin} eligible={choice.candidates} selected={choice.value ? [choice.value] : []} label={`${choice.seat}号 · ${choice.prompt}`} disabled={writeBlocked} onChange={ids => send({ type: 'roleChoice', id: String(choice.seat), key: choice.id, text: ids[0] })} />)}
    </section>
    <section className="game-section"><div className="section-heading"><h3>时间配置</h3><span className="muted">{locked ? '自动保存' : '分发时生效'}</span></div><div className="time-fields">{TIME_FIELDS.map(field => {
      const disabled = writeBlocked || ended || snapshot.lifecycle === 'starting' || (snapshot.phase !== 'setup' && field.key !== 'night' && !(snapshot.phase === 'day' && (
        field.key === 'chat' && snapshot.dayStage === 'chat' || field.key === 'vote' && snapshot.dayStage !== 'vote' ||
        (field.key === 'nomination' || field.key === 'debate') && snapshot.dayStage === 'chat'
      )));
      return <TimeField key={field.key} field={field} value={snapshot.times[field.key]} disabled={disabled} send={send} />;
    })}</div></section>
    {!locked && <section className="setup-readiness"><h3>开场检查</h3><SetupIssues snapshot={snapshot} /><ul>{snapshot.checklist.map(item => <li key={item.text} className={item.done ? 'complete' : ''}><span>{item.done ? <Check size={13} /> : <span />}</span>{item.text}</li>)}</ul><button className="button button--primary button--wide" disabled={writeBlocked || !readyToDistribute(snapshot)} onClick={distribute}>核对并分发角色<ChevronRight size={17} /></button><p className="muted">确认后私密分发角色，入夜时机由说书人决定。</p></section>}
    {snapshot.phase === 'setup' && snapshot.rolesDealt && <FirstNightControl snapshot={snapshot} send={send} />}
    {snapshot.phase === 'day' && <section className="game-section"><h3>阶段控制</h3><div className="button-row">{snapshot.dayStage === 'chat' && <><button className="button button--primary" disabled={writeBlocked} onClick={() => confirm('结束公聊', '确认结束公聊，进入提名阶段？', () => send({ type: 'nominations' }))}>结束公聊，进入提名</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>延长 60 秒</button></>}{snapshot.dayStage === 'debate' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>}{snapshot.dayStage === 'nominations' && <><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后一次提名（3 秒）</button><button className="button button--primary" disabled={writeBlocked} onClick={() => confirm('结束提名', '确认结束今日全部提名并进入处决裁定？', () => send({ type: 'endNominations' }))}>结束提名阶段</button></>}{snapshot.dayStage === 'complete' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={17} />进入夜晚</button>}{snapshot.dayStage === 'execution' && <p className="muted">请前往「能力决策」完成处决裁定。</p>}</div></section>}
    {locked && !ended && <details className="game-section"><summary>异常结束对局</summary><p className="muted">选择裁定胜方后结束；由服务器记录本局结算。</p><div className="button-row"><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'good'} onChange={() => setForcedWinner('good')} />善良</label><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'evil'} onChange={() => setForcedWinner('evil')} />邪恶</label></div><button className="button button--danger" disabled={writeBlocked} onClick={() => confirm('强制结束游戏', `仅用于异常情况。结束对局并记录${forcedWinner === 'good' ? '善良' : '邪恶'}阵营获胜，是否继续？`, () => send({ type: 'forceFinish', faction: forcedWinner, text: '说书人手动结束对局' }))}>强制结束本局</button></details>}
  </div>;
}

function FirstNightControl({ snapshot, send }: Pick<PanelProps, 'snapshot' | 'send'>) {
  if (snapshot.lifecycle === 'starting') return <section className="game-section"><h3>正在分发角色</h3><p className="muted">如有待处理的发牌选择，请在「能力决策」中完成。</p></section>;
  return <section className="game-section"><h3>角色已分发</h3><p className="muted">玩家可以查看自己的角色。准备就绪后，由说书人开始首夜。</p><button className="button button--primary" disabled={remoteWriteBlocked(snapshot)} onClick={() => send({ type: 'night' })}><Moon size={17} />进入首夜</button></section>;
}

function TimeField({ field, value, disabled, send }: { field: typeof TIME_FIELDS[number]; value: number; disabled: boolean; send: SendCommand }) {
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState('');
  useEffect(() => { setDraft(String(value)); setError(''); }, [value]);
  const commit = () => {
    if (disabled) return;
    const next = Number(draft);
    if (!Number.isInteger(next) || next < field.min || next > field.max) { setError(`请输入 ${field.min}–${field.max} 之间的整数`); return; }
    setError('');
    if (next !== value) send({ type: 'time', key: field.key, value: next });
    setDraft(String(value));
  };
  return <Field label={field.label} error={error} hint={`${field.min}–${field.max} 秒`}><input aria-label={field.label} type="number" min={field.min} max={field.max} step={1} value={draft} disabled={disabled} onChange={event => setDraft(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} /></Field>;
}

/** 人数编辑保留在本地，只有确认或回车才提交。 */
function SeatCountField({ count, min, max, disabled, send }: { count: number; min: number; max: number; disabled: boolean; send: SendCommand }) {
  const [draft, setDraft] = useState(String(count));
  useEffect(() => setDraft(String(count)), [count]);
  const next = Number(draft);
  const canCommit = !disabled && Number.isInteger(next) && next !== count && next >= min && next <= max;
  const commit = () => {
    if (canCommit) send({ type: 'setSeatCount', value: next });
  };
  return <div className="seat-count-control"><label className="field seat-count-field"><span>座位人数</span><input type="number" inputMode="numeric" min={min} max={max} step={1} value={draft} disabled={disabled} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} /></label><button type="button" className="button button--secondary" aria-label="确认座位人数" disabled={!canCommit} onClick={commit}>确认</button></div>;
}

export function MyRolePanel({ room, snapshot, send, begin, now }: PanelProps) {
  const role = roleById(snapshot.myRole?.roleId);
  if (room.viewer === 'spectator' && snapshot.phase !== 'setup') return <EmptyState title="观众席" description="你可以查看公开对局状态、剧本与公开事件。角色和技能内容对观众保密。" icon={<BookOpen />} />;
  if (!role) return <div className="game-panel-body"><EmptyState title="角色尚未分发" description={snapshot.selfSeatId ? '你已落座。等待说书人完成配置并分发角色。' : '选择左侧一个空座位，加入即将开始的故事。'} icon={<Moon size={38} />} /></div>;
  const action = snapshot.myAction;
  return <div className="game-panel-body"><div className="my-role-heading"><RoleIcon role={role} size={94} /><div><h2>{role.name}</h2><span className={`faction-label faction-label--${snapshot.myRole?.faction}`}>{snapshot.myRole?.faction === 'good' ? '善良阵营' : '邪恶阵营'} · {CATEGORY_NAMES[role.category]}</span></div></div>
    <section className="game-section"><h3>你的能力</h3><p className="ability-description">{role.text}</p>{snapshot.myRole?.abilityRoleId && <div className="game-callout"><span>已获得{roleById(snapshot.myRole.abilityRoleId)?.name}的能力：{roleById(snapshot.myRole.abilityRoleId)?.text}</span></div>}{snapshot.myRole?.remaining !== undefined && <p className="remaining-uses">剩余次数 <strong>{snapshot.myRole.remaining}</strong></p>}</section>
    <section className="game-section"><h3>技能操作</h3>{snapshot.phase === 'night' ? snapshot.grimoire ? <GrimoireControls snapshot={snapshot} send={send} now={now} /> : action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host={false} now={now} /> : <div className="game-waiting"><Moon size={29} /><p>{snapshot.grimoireCompleted ? '本夜魔典展示已结束，等待黎明。' : snapshot.nightInformation?.some(info => info.channel === 'ability' && info.round === snapshot.round && info.sourceRoleId === role.id) ? '本夜信息已送达，可在下方回看。' : roleIdle(role.id, snapshot.round, snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive)}</p></div> : <p className="muted">{snapshot.phase === 'finished' ? '本局已结束，技能操作已冻结。' : '夜晚技能将在轮到你的行动时开启。'}</p>}
    </section>
    {snapshot.network.connection !== 'connected' && <p role="status">连接中断，恢复后同步当前行动。</p>}
    {snapshot.actionHistory?.some(action => action.targets.length || action.roleTargets.length) && <section className="game-section"><h3>已提交选择</h3>
      {snapshot.actionHistory.filter(action => action.targets.length || action.roleTargets.length).map(action => <article key={action.id}>
        <p className="muted">第 {action.round} 夜 · {roleById(action.roleId)?.name}</p>
        <p>已选择：{action.targets.map(id => { const seat = snapshot.seats.find(seat => seat.id === id); return `${seat?.number ?? id}号 · ${seat?.name ?? '玩家'}`; }).concat(action.roleTargets.map(id => roleById(id)?.name ?? id)).join('、')}</p>
      </article>)}
    </section>}
    <ReceivedNightInformation information={snapshot.nightInformation ?? []} seats={snapshot.seats} />
    <section className="game-section"><h3>能力日志</h3><JournalList entries={personalJournalEntries(snapshot.journal, snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number)} seats={snapshot.seats} /></section>
  </div>;
}

export function JournalList({ entries, seats }: { entries: JournalEntry[]; seats: Seat[] }) {
  if (!entries.length) return <p className="empty-log">暂无记录</p>;
  const name = (number: number) => `${number}号${seats.find(seat => seat.number === number)?.name ? ` ${seats.find(seat => seat.number === number)!.name}` : ''}`;
  return <ol className="game-timeline">{entries.map(entry => <li key={entry.id}><span className="timeline-dot" /><div><span className="log-meta"><b>{JOURNAL_EVENT_NAMES[entry.event.type]}</b><span>{journalPhase(entry)}</span><span>{JOURNAL_CATEGORY_NAMES[entry.category]}</span><span>{journalAudience(entry)}</span>{entry.actionId && <span>行动 {entry.actionId}</span>}</span><p>{renderJournalEntry(entry, name)}</p></div></li>)}</ol>;
}
export function LogsPanel({ snapshot }: { snapshot: RoomSnapshot }) {
  const [filter, setFilter] = useState('all');
  return <div className="game-panel-body"><p className="muted">{snapshot.phase === 'finished' ? '对局已结束，按服务器授权展示完整历史。' : isStoryteller(snapshot) ? '包含公开事件、所有能力细节及状态变化。' : '仅显示服务器授权的公开事件与私人记录。'}</p><div className="log-filters"><button className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>全部</button>{JOURNAL_CATEGORIES.map(category => <button key={category} className={filter === category ? 'is-active' : ''} onClick={() => setFilter(category)}>{JOURNAL_CATEGORY_NAMES[category]}</button>)}</div><JournalList entries={snapshot.journal.filter(entry => filter === 'all' || entry.category === filter)} seats={snapshot.seats} /></div>;
}

export function ChatPanel(_props: PanelProps) {
  return <div className="game-panel-body"><EmptyState title="聊天暂不可用" description="当前服务尚未提供聊天，请使用同伴约定的语音方式交流。" icon={<MessageCircle size={26} />} /></div>;
}
export { DeclarationPanel } from './DeclarationPanel';

export function DecisionsPanel(props: PanelProps & { confirm: AskConfirm }) {
  const { snapshot, send, begin, now, confirm } = props;
  if (!isStoryteller(snapshot)) return null;
  const action = snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status));
  return <div className="game-panel-body game-stack">
    {snapshot.phase === 'setup' && (action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /> : snapshot.rolesDealt ? <FirstNightControl snapshot={snapshot} send={send} /> : <EmptyState title="暂无待决策行动" description="分发角色并进入首夜后，行动队列和决策卡片会出现在这里。" icon={<Moon size={30} />} />)}
    {snapshot.phase === 'night' && <><NightQueue snapshot={snapshot} />{snapshot.grimoire?.id ? <GrimoireControls snapshot={snapshot} send={send} now={now} /> : action ? <><ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /></> : <section className="dawn-review"><Sun size={30} /><h3>黎明结算</h3><p>夜晚队列已完成。审核死亡、复活与状态变化后，迎接白天。</p><JournalList entries={snapshot.journal.filter(entry => entry.phase === 'night' && entry.day + 1 === snapshot.round && (entry.category === 'state' || entry.category === 'ruling' || entry.event.type === 'death.resolved'))} seats={snapshot.seats} /><button className="button button--primary button--wide" disabled={remoteWriteBlocked(snapshot)} onClick={() => confirm('确认黎明结算', '公开本夜死亡与复活结果，并进入白天。', () => send({ type: 'dawn' }))}>确认结算，进入白天</button></section>}</>}
    {snapshot.phase === 'day' && <>{action && <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} />}<VotingPanel {...props} /></>}
    {(snapshot.phase === 'night' || snapshot.phase === 'day') && <details className="game-section"><summary>说书人裁定死亡</summary><p className="muted">由服务器处理死亡与角色效果。</p><PlayerSelection snapshot={snapshot} begin={begin} eligible={snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id)} label="选择裁定死亡的玩家" disabled={remoteWriteBlocked(snapshot)} onChange={ids => { const seat = snapshot.seats.find(seat => seat.id === ids[0]); if (seat) confirm('裁定死亡', `确认裁定 ${seat.name} 死亡？`, () => send({ type: 'storytellerKill', id: seat.id })); }} /></details>}
    {snapshot.storytellerControl && <section className="game-section"><h3>说书人控制</h3><p>{snapshot.storytellerControl.mode === 'automated' ? '自动处理' : '人工处理'} · {snapshot.storytellerControl.status}</p><button className="button button--secondary" disabled={remoteWriteBlocked(snapshot) || (!snapshot.storytellerControl.available && snapshot.storytellerControl.mode === 'human')} onClick={() => send({ type: 'control', yes: snapshot.storytellerControl?.mode !== 'automated' })}>{snapshot.storytellerControl.mode === 'automated' ? '切换人工处理' : '切换自动处理'}</button></section>}

  </div>;
}

export function SettlementPanel({ snapshot, leave }: { snapshot: RoomSnapshot; send: SendCommand; confirm: AskConfirm; leave(): void }) {
  return <div className="game-panel-body game-stack"><div className={`settlement-heading settlement-heading--${snapshot.winner}`}><Trophy size={44} strokeWidth={1} /><h2>{snapshot.winner === 'good' ? '善良' : '邪恶'}阵营获胜</h2><p>{snapshot.winnerReason}</p></div><div className="settlement-stats"><span>剧本<strong>{snapshot.script?.name}</strong></span><span>回合<strong>{snapshot.round} 夜</strong></span></div><p className="muted">真实角色已在座位圆环揭示。日志按服务器授权显示。</p><button className="button button--secondary" onClick={leave}>返回大厅</button><section className="game-section"><h3>关键事件</h3><JournalList entries={snapshot.journal.filter(entry => entry.audience.kind === 'public')} seats={snapshot.seats} /></section></div>;
}
