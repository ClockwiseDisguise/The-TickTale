import { Disclosure } from '../../../shared/ui/Disclosure';
import { useState } from 'react';
import { Check, ChevronRight, Dices, Moon } from 'lucide-react';
import { Field } from '../../../shared/ui/Field';
import { canEditAiSpeech, isStoryteller, remoteWriteBlocked, type Faction, type RoomSnapshot } from '../model';
import type { AskConfirm, PanelProps } from '../panels/types';
import { RoleSelection } from '../selection/SelectionChoices';
import { isPerceivedRole } from '../seats/perceivedRole';
import { FirstNightControl } from './FirstNightControl';
import { AllocationCounts, SetupIssues, readyToDistribute } from './SetupFeedback';
import { DeliveryDelayField } from './DeliveryDelayField';
import { AiSpeechField } from './AiSpeechField';
import { ScriptSelectorSection, SeatCountField, StorytellerModeSection, TimeConfigSection, getSeatBounds, type StorytellerSwitchProps } from './SetupControls';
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

export function SettingsPanel({ snapshot, send, begin, confirm, distribute, canTakeStoryteller, canUseAiStoryteller, onTakeStoryteller, onUseAiStoryteller }: PanelProps & StorytellerSwitchProps & { confirm: AskConfirm; distribute(): void }) {
  const [forcedWinner, setForcedWinner] = useState<Faction>('good');
  const [delayDirty, setDelayDirty] = useState(false);
  const [speechDirty, setSpeechDirty] = useState(false);
  if (!isStoryteller(snapshot)) return null;
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt;
  const ended = snapshot.phase === 'finished';
  const writeBlocked = remoteWriteBlocked(snapshot);
  const hasPresets = snapshot.secretSeats.some(seat => seat.presetRole);
  const { min: seatFloor, max: seatMax } = getSeatBounds(snapshot);
  // 酒鬼/疯子的认知角色在座位环入口设置，设置面板不再重复。
  const perceivedSeats = snapshot.secretSeats.filter(secret => isPerceivedRole(secret.presetRole)).map(secret => snapshot.seats.find(seat => seat.id === secret.id)?.number);
  const changeScript = (id: string) => {
    const action = () => send({ type: 'script', id });
    if (hasPresets) confirm('更换剧本', '更换剧本将清空所有已预设角色，是否继续？', action);
    else action();
  };

  return <div className="game-panel-body game-stack settings-panel">
    <h2 className="sr-only">对局设置</h2>
    <StorytellerModeSection snapshot={snapshot} disabled={writeBlocked} send={send}
      canTakeStoryteller={canTakeStoryteller} canUseAiStoryteller={canUseAiStoryteller}
      onTakeStoryteller={onTakeStoryteller} onUseAiStoryteller={onUseAiStoryteller} />
    <ScriptSelectorSection snapshot={snapshot} mode="storyteller" locked={locked} disabled={writeBlocked} onSelect={changeScript} />
    <section className="game-section">
      <div className="section-heading"><h3>座位与角色</h3><span className="muted">{snapshot.seats.length} / {seatMax} 个座位</span></div>
      <div className="button-row">
        <SeatCountField count={snapshot.seats.length} min={seatFloor} max={seatMax} disabled={writeBlocked || locked} send={send} />
        <button className="button button--secondary" disabled={writeBlocked || locked || !snapshot.scriptId || snapshot.canRandomize === false} onClick={() => send({ type: 'randomize' })}><Dices size={16} />随机预设角色</button>
      </div>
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
    <TimeConfigSection snapshot={snapshot} disabled={writeBlocked} send={send}
      statusText={locked ? '自动保存' : '分发时生效'}
      isFieldDisabled={key => ended || snapshot.lifecycle === 'starting' || (snapshot.phase !== 'setup' && key !== 'night' && !(snapshot.phase === 'day' && (
        key === 'chat' && snapshot.dayStage === 'chat' || key === 'vote' && snapshot.dayStage !== 'vote' ||
        (key === 'nomination' || key === 'debate') && snapshot.dayStage === 'chat'
      )))} />
    <DeliveryDelayField value={snapshot.deliveryDelay} disabled={writeBlocked || locked} send={send} onDirty={setDelayDirty} />
    <AiSpeechField value={snapshot.aiSpeech} editable={canEditAiSpeech(snapshot)} disabled={writeBlocked} send={send} onDirty={setSpeechDirty} />
    {snapshot.confirmRoutineActions !== undefined && <label className="checkbox-row"><input type="checkbox" checked={snapshot.confirmRoutineActions} disabled={writeBlocked || ended} onChange={event => send({ type: 'setRoutineConfirmation', yes: event.target.checked })} />逐项确认常规行动</label>}
    {!locked && <section className="setup-readiness">
      <h3>开场检查</h3>
      <SetupIssues snapshot={snapshot} />
      <ul>{snapshot.checklist.map(item => <li key={item.text} className={item.done ? 'complete' : ''}><span>{item.done ? <Check size={13} /> : <span />}</span>{item.text}</li>)}</ul>
      <button className="button button--primary button--wide" disabled={writeBlocked || delayDirty || speechDirty || !readyToDistribute(snapshot)} onClick={distribute}>核对并分发角色<ChevronRight size={17} /></button>
      <p className="muted">确认后将私密分发角色，随后由说书人开启首夜。</p>
    </section>}
    {snapshot.phase === 'setup' && snapshot.rolesDealt && <FirstNightControl snapshot={snapshot} send={send} />}
    {snapshot.phase === 'day' && <section className="game-section"><h3>阶段控制</h3><div className="button-row">{snapshot.dayStage === 'chat' && <><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'nominations' })}>进入提名</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>延长 60 秒</button></>}{snapshot.dayStage === 'debate' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>}{snapshot.dayStage === 'nominations' && <><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后一次提名（3 秒）</button><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'endNominations' })}>结束提名</button></>}{snapshot.dayStage === 'complete' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={17} />进入夜晚</button>}{snapshot.dayStage === 'execution' && <p className="muted">请前往「能力决策」完成处决裁定。</p>}</div></section>}
    {locked && !ended && <Disclosure title="异常结束对局" className="game-section"><p className="muted">选定获胜阵营后提前结束本局并保存结算。</p><div className="button-row"><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'good'} onChange={() => setForcedWinner('good')} />善良</label><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'evil'} onChange={() => setForcedWinner('evil')} />邪恶</label></div><button className="button button--danger" disabled={writeBlocked} onClick={() => confirm('强制结束游戏', `仅用于异常情况。结束对局并记录${forcedWinner === 'good' ? '善良' : '邪恶'}阵营获胜，是否继续？`, () => send({ type: 'forceFinish', faction: forcedWinner, text: '说书人手动结束对局' }))}>强制结束本局</button></Disclosure>}
  </div>;
}
