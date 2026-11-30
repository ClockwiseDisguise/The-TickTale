import { Disclosure } from '../../../shared/ui/Disclosure';
import { useEffect, useState } from 'react';
import { TIME_FIELDS } from '@ticktale/protocol';
import { Check, ChevronRight, Dices, Moon } from 'lucide-react';
import { SCRIPTS, scriptById } from '../../../shared/roles/catalog';
import { Field } from '../../../shared/ui/Field';
import { canEditAiSpeech, isStoryteller, remoteWriteBlocked, type Faction, type RoomSnapshot } from '../model';
import type { AskConfirm, PanelProps, SendCommand } from '../panels/types';
import { RoleSelection } from '../selection/SelectionChoices';
import { isPerceivedRole } from '../seats/perceivedRole';
import { FirstNightControl } from './FirstNightControl';
import { AllocationCounts, SetupIssues, readyToDistribute } from './SetupFeedback';
import { DeliveryDelayField } from './DeliveryDelayField';
import { AiSpeechField } from './AiSpeechField';
import { playerName } from '../text/playerName';

function SetupChoice({ choice, snapshot, begin, send }: Pick<PanelProps, 'snapshot' | 'begin' | 'send'> & { choice: RoomSnapshot['setupChoices'][number] }) {
  const blocked = remoteWriteBlocked(snapshot);
  const value = choice.value && choice.candidates.includes(choice.value) ? choice.value : undefined;
  return <div data-selection-form>
    <RoleSelection snapshot={snapshot} begin={begin} eligible={choice.candidates} selected={value ? [value] : []}
      currentCandidates={state => isStoryteller(state) && state.phase === 'setup' && !state.rolesDealt
        ? state.setupChoices.find(item => item.seat === choice.seat && item.id === choice.id)?.candidates ?? [] : []}
      label={`${playerName(choice.seat, snapshot.seats.find(seat => seat.number === choice.seat)?.name)} · ${choice.prompt}`} disabled={blocked}
      onChange={([id]) => { if (id && id !== choice.value) send({ type: 'roleChoice', id: String(choice.seat), key: choice.id, text: id }); }} />
  </div>;
}

export function SettingsPanel({ snapshot, send, begin, confirm, distribute }: PanelProps & { confirm: AskConfirm; distribute(): void }) {
  const [forcedWinner, setForcedWinner] = useState<Faction>('good');
  const [delayDirty, setDelayDirty] = useState(false);
  const [speechDirty, setSpeechDirty] = useState(false);
  if (!isStoryteller(snapshot)) return null;
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt; const ended = snapshot.phase === 'finished';
  const writeBlocked = remoteWriteBlocked(snapshot);
  const hasPresets = snapshot.secretSeats.some(seat => seat.presetRole);
  const selectedScriptId = scriptById(snapshot.scriptId)?.id;
  const seatMin = snapshot.script?.minPlayers ?? 5;
  const seatMax = snapshot.script?.maxPlayers ?? 15;
  const aiIds = new Set(snapshot.roomMembers.filter(member => member.aiControlled).map(member => member.id));
  const humanSeats = snapshot.seats.flatMap(seat => seat.playerId && !aiIds.has(seat.playerId) ? [seat.number] : []);
  // 酒鬼/疯子的认知角色在座位环入口设置，设置面板不再重复。
  const perceivedSeats = snapshot.secretSeats.filter(secret => isPerceivedRole(secret.presetRole)).map(secret => snapshot.seats.find(seat => seat.id === secret.id)?.number);
  const seatFloor = Math.max(seatMin, ...humanSeats);
  const changeScript = (id: string) => { const action = () => send({ type: 'script', id }); if (hasPresets) confirm('更换剧本', '更换剧本将清空所有已预设角色，是否继续？', action); else action(); };
  return <div className="game-panel-body game-stack settings-panel">
    <h2 className="sr-only">对局设置</h2>
    <section className="game-section"><div className="section-heading"><h3>选择剧本</h3>{locked && <span className="pill">本局已锁定</span>}</div><div className="script-choices">{SCRIPTS.map(script => {
      const available = snapshot.roles.some(role => role.enabled && (script.requiredEnabledRole
        ? role.icon === script.requiredEnabledRole : script.roles.includes(role.icon)));
      const selected = selectedScriptId === script.id;
      return <button key={script.id} className={`script-choice ${selected ? 'is-selected' : ''}`} disabled={locked || writeBlocked || !available}
        onClick={() => changeScript(script.id)}><img src={script.icon} alt="" /><strong>{script.name}</strong>
        <small>{selected ? '当前剧本' : script.experimental ? script.subtitle : '选择剧本'}</small></button>;
    })}</div></section>
    <section className="game-section"><div className="section-heading"><h3>座位与角色</h3><span className="muted">{snapshot.seats.length} / {seatMax} 个座位</span></div>
      <div className="button-row"><SeatCountField count={snapshot.seats.length} min={seatFloor} max={seatMax} disabled={writeBlocked || locked} send={send} /><button className="button button--secondary" disabled={writeBlocked || locked || !snapshot.scriptId || snapshot.canRandomize === false} onClick={() => send({ type: 'randomize' })}><Dices size={16} />随机预设角色</button></div>
      <AllocationCounts snapshot={snapshot} />
      {!locked && snapshot.setupChoices.filter(choice => !perceivedSeats.includes(choice.seat)).map(choice => <SetupChoice key={`${snapshot.scriptId}:${choice.seat}:${choice.id}`} choice={choice} snapshot={snapshot} begin={begin} send={send} />)}
      {!locked && snapshot.outsiderAdjustments?.map(({ seat, options, value }) => <Field key={seat}
        label={`${playerName(seat, snapshot.seats.find(item => item.number === seat)?.name)} · 调整外来者数量`}>
        <select value={value ?? ''} disabled={writeBlocked} onChange={event => {
          if (event.target.value !== '') send({ type: 'outsiderAdjustment', id: String(seat), value: Number(event.target.value) });
        }}>
          <option value="" disabled>请选择调整量</option>
          {options.map(option => <option key={option} value={option}>{option === 0 ? '不调整（0）' : option > 0 ? `+${option}` : option}</option>)}
        </select>
      </Field>)}
    </section>
    <section className="game-section"><div className="section-heading"><h3>时间配置</h3><span className="muted">{locked ? '自动保存' : '分发时生效'}</span></div><div className="time-fields">{TIME_FIELDS.map(field => {
      const disabled = writeBlocked || ended || snapshot.lifecycle === 'starting' || (snapshot.phase !== 'setup' && field.key !== 'night' && !(snapshot.phase === 'day' && (
        field.key === 'chat' && snapshot.dayStage === 'chat' || field.key === 'vote' && snapshot.dayStage !== 'vote' ||
        (field.key === 'nomination' || field.key === 'debate') && snapshot.dayStage === 'chat'
      )));
      return <TimeField key={field.key} field={field} value={snapshot.times[field.key]} disabled={disabled} send={send} />;
    })}</div></section>
    <DeliveryDelayField value={snapshot.deliveryDelay} disabled={writeBlocked || locked} send={send} onDirty={setDelayDirty} />
    <AiSpeechField value={snapshot.aiSpeech} editable={canEditAiSpeech(snapshot)} disabled={writeBlocked} send={send} onDirty={setSpeechDirty} />
    {!locked && <section className="setup-readiness"><h3>开场检查</h3><SetupIssues snapshot={snapshot} /><ul>{snapshot.checklist.map(item => <li key={item.text} className={item.done ? 'complete' : ''}><span>{item.done ? <Check size={13} /> : <span />}</span>{item.text}</li>)}</ul><button className="button button--primary button--wide" disabled={writeBlocked || delayDirty || speechDirty || !readyToDistribute(snapshot)} onClick={distribute}>核对并分发角色<ChevronRight size={17} /></button><p className="muted">确认后将私密分发角色，随后由说书人开启首夜。</p></section>}
    {snapshot.phase === 'setup' && snapshot.rolesDealt && <FirstNightControl snapshot={snapshot} send={send} />}
    {snapshot.phase === 'day' && <section className="game-section"><h3>阶段控制</h3><div className="button-row">{snapshot.dayStage === 'chat' && <><button className="button button--primary" disabled={writeBlocked} onClick={() => confirm('结束公聊', '确认结束公聊，进入提名阶段？', () => send({ type: 'nominations' }))}>结束公聊，进入提名</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>延长 60 秒</button></>}{snapshot.dayStage === 'debate' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>}{snapshot.dayStage === 'nominations' && <><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后一次提名（3 秒）</button><button className="button button--primary" disabled={writeBlocked} onClick={() => confirm('结束提名', '确认结束今日全部提名并进入处决裁定？', () => send({ type: 'endNominations' }))}>结束提名阶段</button></>}{snapshot.dayStage === 'complete' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={17} />进入夜晚</button>}{snapshot.dayStage === 'execution' && <p className="muted">请前往「能力决策」完成处决裁定。</p>}</div></section>}
        {locked && !ended && <Disclosure title="异常结束对局" className="game-section"><p className="muted">选定获胜阵营后提前结束本局并保存结算。</p><div className="button-row"><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'good'} onChange={() => setForcedWinner('good')} />善良</label><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'evil'} onChange={() => setForcedWinner('evil')} />邪恶</label></div><button className="button button--danger" disabled={writeBlocked} onClick={() => confirm('强制结束游戏', `仅用于异常情况。结束对局并记录${forcedWinner === 'good' ? '善良' : '邪恶'}阵营获胜，是否继续？`, () => send({ type: 'forceFinish', faction: forcedWinner, text: '说书人手动结束对局' }))}>强制结束本局</button></Disclosure>}
  </div>;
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
