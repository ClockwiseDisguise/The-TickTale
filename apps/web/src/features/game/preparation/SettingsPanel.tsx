import { Disclosure } from '../../../shared/ui/Disclosure';
import { useEffect, useState } from 'react';
import { Check, ChevronRight, Dices } from 'lucide-react';
import { SCRIPTS, scriptById } from '../../../shared/roles/catalog';
import { isStoryteller, remoteWriteBlocked, type Faction, type RoomSnapshot } from '../model';
import type { AskConfirm, PanelProps } from '../panels/types';
import { RoleSelection } from '../selection/SelectionChoices';
import { FirstNightControl } from './FirstNightControl';
import { AllocationCounts, SetupIssues, readyToDistribute } from './SetupFeedback';
import { SeatCountField } from './SeatCountField';
import { TimeSettings } from './TimeSettings';
import { playerName } from '../text/playerName';

function SetupChoice({ choice, snapshot, begin, send }: Pick<PanelProps, 'snapshot' | 'begin' | 'send'> & { choice: RoomSnapshot['setupChoices'][number] }) {
  const [draft, setDraft] = useState<string>();
  const value = draft === undefined ? choice.value : choice.candidates.includes(draft) ? draft : '';
  const blocked = remoteWriteBlocked(snapshot);
  useEffect(() => { if (draft && !choice.candidates.includes(draft)) setDraft(current => current === draft ? undefined : current); }, [draft, choice.candidates]);
  return <div data-selection-form>
    <RoleSelection snapshot={snapshot} begin={begin} eligible={choice.candidates} selected={value ? [value] : []}
      currentCandidates={state => isStoryteller(state) && state.phase === 'setup' && !state.rolesDealt
        ? state.setupChoices.find(item => item.seat === choice.seat && item.id === choice.id)?.candidates ?? [] : []}
      label={`${playerName(choice.seat, snapshot.seats.find(seat => seat.number === choice.seat)?.name)} · ${choice.prompt}`} disabled={blocked} onChange={([id]) => setDraft(id ?? '')} onCancel={() => setDraft(draft)} />
    <button type="button" className="button button--secondary" data-selection-submit aria-label={`保存设置选项 · ${playerName(choice.seat, snapshot.seats.find(seat => seat.number === choice.seat)?.name)} ${choice.prompt}`}
      disabled={blocked || !value || value === choice.value} onClick={() => send({ type: 'roleChoice', id: String(choice.seat), key: choice.id, text: value })}>保存设置选项</button>
  </div>;
}
export function SettingsPanel({ snapshot, send, begin, confirm, distribute }: PanelProps & { confirm: AskConfirm; distribute(): void }) {
  const [forcedWinner, setForcedWinner] = useState<Faction>('good');
  const [delayDirty, setDelayDirty] = useState(false);
  if (!isStoryteller(snapshot)) return null;
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt; const ended = snapshot.phase === 'finished';
  const writeBlocked = remoteWriteBlocked(snapshot);
  const hasPresets = snapshot.secretSeats.some(seat => seat.presetRole);
  const selectedScriptId = scriptById(snapshot.scriptId)?.id;
  const seatMin = snapshot.script?.minPlayers ?? 5;
  const seatMax = snapshot.script?.maxPlayers ?? 15;
  const aiIds = new Set(snapshot.roomMembers.filter(member => member.aiControlled).map(member => member.id));
  const humanSeats = snapshot.seats.flatMap(seat => seat.playerId && !aiIds.has(seat.playerId) ? [seat.number] : []);
  const seatFloor = Math.max(seatMin, ...humanSeats);
  const changeScript = (id: string) => { const action = () => send({ type: 'script', id }); if (hasPresets) confirm('更换剧本', '更换剧本将清空所有已预设角色，是否继续？', action); else action(); };
  return <div className="game-panel-body game-stack settings-panel">
    <h2 className="sr-only">对局设置</h2>
    <section className="game-section"><div className="section-heading"><h3>选择剧本</h3>{locked && <span className="pill">本局已锁定</span>}</div><div className="script-choices">{SCRIPTS.map(script => <button key={script.id} className={`script-choice ${selectedScriptId === script.id ? 'is-selected' : ''}`} disabled={locked || writeBlocked || !snapshot.roles.some(role => role.enabled && script.roles.includes(role.icon))} onClick={() => changeScript(script.id)}><img src={script.icon} alt="" /><strong>{script.name}</strong><small>{selectedScriptId === script.id ? '当前剧本' : '选择剧本'}</small></button>)}</div></section>
    <section className="game-section"><div className="section-heading"><h3>座位与角色</h3><span className="muted">{snapshot.seats.length} / {seatMax} 个座位</span></div>
      <div className="button-row"><SeatCountField count={snapshot.seats.length} min={seatFloor} max={seatMax} disabled={writeBlocked || locked} send={send} /><button className="button button--secondary" disabled={writeBlocked || locked || !snapshot.scriptId || snapshot.canRandomize === false} onClick={() => send({ type: 'randomize' })}><Dices size={16} />随机预设角色</button></div>
      <AllocationCounts snapshot={snapshot} />
      {!locked && snapshot.setupChoices.filter(choice => !(choice.id === 'disguise' && snapshot.secretSeats.find(seat => snapshot.seats.find(item => item.id === seat.id)?.number === choice.seat)?.presetRole === 'Drunk')).map(choice => <SetupChoice key={`${snapshot.scriptId}:${choice.seat}:${choice.id}:${choice.value ?? ''}`} choice={choice} snapshot={snapshot} begin={begin} send={send} />)}
    </section>
    <TimeSettings snapshot={snapshot} send={send} hint={locked ? '自动保存' : '分发时生效'}
      delayDisabled={writeBlocked || locked} delayDirty={delayDirty} onDelayDirty={setDelayDirty}
      disabled={key => writeBlocked || ended || snapshot.lifecycle === 'starting' || (snapshot.phase !== 'setup' && key !== 'night' && !(snapshot.phase === 'day' && (
        key === 'chat' && snapshot.dayStage === 'chat' || key === 'vote' && snapshot.dayStage !== 'vote' ||
        (key === 'nomination' || key === 'debate') && snapshot.dayStage === 'chat'
      )))} />
    {!locked && <section className="setup-readiness"><h3>开场检查</h3><SetupIssues snapshot={snapshot} /><ul>{snapshot.checklist.map(item => <li key={item.text} className={item.done ? 'complete' : ''}><span>{item.done ? <Check size={13} /> : <span />}</span>{item.text}</li>)}</ul><button className="button button--primary button--wide" disabled={writeBlocked || delayDirty || !readyToDistribute(snapshot)} onClick={distribute}>核对并分发角色<ChevronRight size={17} /></button><p className="muted">确认后私密分发角色，入夜时机由说书人决定。</p></section>}
    {snapshot.phase === 'setup' && snapshot.rolesDealt && <FirstNightControl snapshot={snapshot} send={send} />}
    {locked && !ended && <Disclosure title="异常结束对局" className="game-section"><p className="muted">选择裁定胜方后结束；由服务器记录本局结算。</p><div className="button-row"><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'good'} onChange={() => setForcedWinner('good')} />善良</label><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'evil'} onChange={() => setForcedWinner('evil')} />邪恶</label></div><button className="button button--danger" disabled={writeBlocked} onClick={() => confirm('强制结束游戏', `仅用于异常情况。结束对局并记录${forcedWinner === 'good' ? '善良' : '邪恶'}阵营获胜，是否继续？`, () => send({ type: 'forceFinish', faction: forcedWinner, text: '说书人手动结束对局' }))}>强制结束本局</button></Disclosure>}
  </div>;
}
