import { compactViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { CompactGroup } from '../../../shared/ui/CompactControls';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Dices, Moon, Pause, RotateCcw, X } from 'lucide-react';
import { useLive } from '../../single-player/live-storytelling/context';
import { useGuestExit } from '../../single-player/guest';
import { GuestHelp } from '../../single-player/GuestGuide';
import { PresentationButton } from '../../single-player/live-storytelling/PresentationButton';
import type { ScriptDto } from '@ticktale/protocol';
import { canEditAiSpeech, isStoryteller, remoteWriteBlocked, type Faction, type RoomSnapshot } from '../model';
import type { AskConfirm, PanelProps } from '../panels/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { hasSeatRoleChoice } from '../seats/perceivedRole';
import { FirstNightControl } from './FirstNightControl';
import { AllocationCounts, SetupIssues, readyToDistribute } from './SetupFeedback';
import { DeliveryDelayField } from './DeliveryDelayField';
import { AiSpeechField } from './AiSpeechField';
import { ExtraSettings, ScriptSelectorSection, SeatCountField, StorytellerModeSection, TimeConfigSection, getSeatBounds, type StorytellerSwitchProps } from './SetupControls';
import { playerName } from '../text/playerName';

type OutsiderAdjustmentItem = NonNullable<RoomSnapshot['outsiderAdjustments']>[number];
interface MergedOutsiderOption {
  total: number;
  assignments: { seat: number; value: number }[];
}

function mergeOutsiderOptions(items: readonly OutsiderAdjustmentItem[]): MergedOutsiderOption[] {
  if (!items.length) return [];
  let combos: { total: number; assignments: { seat: number; value: number }[] }[] = [{ total: 0, assignments: [] }];
  for (const item of items) {
    const next: typeof combos = [];
    for (const combo of combos) {
      for (const option of item.options) {
        next.push({ total: combo.total + option, assignments: [...combo.assignments, { seat: item.seat, value: option }] });
      }
    }
    combos = next;
  }
  const byTotal = new Map<number, MergedOutsiderOption>();
  for (const combo of combos) {
    if (!byTotal.has(combo.total)) byTotal.set(combo.total, combo);
  }
  return [...byTotal.values()].sort((a, b) => a.total - b.total);
}

function OutsiderAdjustmentPills({ snapshot, disabled, send }: {
  snapshot: RoomSnapshot;
  disabled: boolean;
  send: PanelProps['send'];
}) {
  const items = snapshot.outsiderAdjustments ?? [];
  const merged = useMemo(() => mergeOutsiderOptions(items), [items]);
  const allSelected = items.length > 0 && items.every(item => item.value !== undefined);
  const appliedSum = items.reduce((sum, item) => sum + (item.value ?? 0), 0);
  const activeTotal = allSelected ? appliedSum : undefined;
  const currentOutsiders = snapshot.distribution?.current?.outsider;
  const targetOutsiders = snapshot.distribution?.target?.outsider;
  const lastSnapKey = useRef<string | undefined>(undefined);

  const applyOption = (option: MergedOutsiderOption) => {
    for (const { seat, value } of option.assignments) {
      const current = items.find(item => item.seat === seat)?.value;
      if (current !== value) {
        send({ type: 'outsiderAdjustment', id: String(seat), value });
      }
    }
  };

  // Auto-snap to the matching legal delta when the storyteller places/changes outsiders directly.
  useEffect(() => {
    if (disabled || !merged.length || currentOutsiders === undefined || targetOutsiders === undefined) return;
    const baseOutsiders = targetOutsiders - appliedSum;
    const neededDelta = currentOutsiders - baseOutsiders;
    const snapKey = `${items.map(i => `${i.seat}:${i.options.join(',')}`).join('|')}@${currentOutsiders}`;
    if (lastSnapKey.current === snapKey) return;
    lastSnapKey.current = snapKey;
    if (activeTotal === neededDelta) return;
    const match = merged.find(option => option.total === neededDelta);
    if (match && allSelected) {
      applyOption(match);
    }
  }, [disabled, merged, currentOutsiders, targetOutsiders, appliedSum, activeTotal, allSelected, items]);

  if (!merged.length) return null;

  return <div className="outsider-adjust-bar" role="radiogroup" aria-label="调整外来者数量">
    <span className="outsider-adjust-bar__label">外来者调整</span>
    <div className="outsider-adjust-bar__pills">
      {merged.map(option => {
        const selected = activeTotal === option.total;
        const label = option.total === 0 ? '0' : option.total > 0 ? `+${option.total}` : String(option.total);
        return <button key={option.total} type="button" role="radio" aria-checked={selected}
          disabled={disabled}
          className={`outsider-adjust-pill${selected ? ' is-active' : ''}`}
          onClick={() => applyOption(option)}>
          {label}
        </button>;
      })}
    </div>
  </div>;
}

function SetupChoice({ choice, snapshot, begin, send }: Pick<PanelProps, 'snapshot' | 'begin' | 'send'> & { choice: RoomSnapshot['setupChoices'][number] }) {
  const blocked = remoteWriteBlocked(snapshot);
  const value = choice.value && choice.candidates.includes(choice.value) ? choice.value : undefined;
  const Selection = choice.kind === 'seat' ? PlayerSelection : RoleSelection;
  return <div data-selection-form>
    <Selection snapshot={snapshot} begin={begin} eligible={choice.candidates} selected={value ? [value] : []}
      currentCandidates={state => isStoryteller(state) && state.phase === 'setup' && !state.rolesDealt
        ? state.setupChoices.find(item => item.seat === choice.seat && item.id === choice.id)?.candidates ?? [] : []}
      label={`${playerName(choice.seat, snapshot.seats.find(seat => seat.number === choice.seat)?.name)} · ${choice.prompt}`} disabled={blocked}
      onChange={([id]) => { if (id && id !== choice.value) send({ type: 'roleChoice', id: String(choice.seat), key: choice.id, text: id }); }} />
  </div>;
}

export function SettingsPanel({ snapshot, send, begin, confirm, distribute, onRestart, onClose, onGuestGuide, canTakeStoryteller, canUseAiStoryteller, onTakeStoryteller, onUseAiStoryteller }: PanelProps & StorytellerSwitchProps & { confirm: AskConfirm; distribute(): void; onRestart?(): void; onClose?(): void; onGuestGuide?(): void }) {
  const live = useLive();
  const guest = !!useGuestExit();
  const compact = useViewportMatch(compactViewportQuery);
  const [seatsDirty, setSeatsDirty] = useState(false);
  const [delayDirty, setDelayDirty] = useState(false);
  const [speechDirty, setSpeechDirty] = useState(false);
  const [forcedWinner, setForcedWinner] = useState<Faction>('good');
  if (!isStoryteller(snapshot)) return null;
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt;
  const ended = snapshot.phase === 'finished';
  const writeBlocked = remoteWriteBlocked(snapshot);
  const hasPresets = snapshot.secretSeats.some(seat => seat.presetRole);
  const { min: seatFloor, max: seatMax } = getSeatBounds(snapshot);
  function randomize() {
    const apply = () => send({ type: 'randomize' });
    if (live && hasPresets) confirm('随机预设角色', '将覆盖已填写的角色和开局选择，是否继续？', apply);
    else apply();
  }
  // 座位右上角已提供的角色选择不在设置面板重复。
  const cornerChoiceSeats = snapshot.secretSeats.filter(secret => hasSeatRoleChoice(secret.presetRole)).map(secret => snapshot.seats.find(seat => seat.id === secret.id)?.number);
  const changeScript = (script: ScriptDto) => {
    const action = () => send({ type: 'script', script });
    if (hasPresets) confirm('更换剧本', '更换剧本将清空所有已预设角色，是否继续？', action);
    else action();
  };

  const tools = live && <div className={guest ? 'guest-tools' : 'button-row'}>
    {!ended && <button type="button" className={guest ? undefined : 'button button--secondary'} onClick={live.shield}><Pause size={16} />暂停并遮屏</button>}
    <button type="button" className={guest ? undefined : 'button button--ghost'} disabled={live.busy || writeBlocked} onClick={onRestart}><RotateCcw size={16} />重新开始</button>
    {guest && <GuestHelp start={onGuestGuide} />}
  </div>;
  return <div className="game-panel-body game-stack settings-panel">
    {onClose ? <div className="section-heading"><h2>对局设置</h2><button className="icon-button" aria-label="关闭对局设置" onClick={onClose}><X size={18} /></button></div> : <h2 className="sr-only">对局设置</h2>}
    {(!guest || locked) && tools}
    <StorytellerModeSection snapshot={snapshot} disabled={writeBlocked} send={send}
      canTakeStoryteller={canTakeStoryteller} canUseAiStoryteller={canUseAiStoryteller}
      onTakeStoryteller={onTakeStoryteller} onUseAiStoryteller={onUseAiStoryteller} />
    <ScriptSelectorSection snapshot={snapshot} mode="storyteller" locked={locked} disabled={writeBlocked} onSelect={changeScript} />
    <section className="game-section setup-seats">
      {(!compact || locked) && <div className="section-heading"><h3>座位与角色</h3><span className="muted">{compact ? `已入座 ${snapshot.seats.filter(seat => seat.playerId).length} / ${snapshot.seats.length}` : `${snapshot.seats.length} / ${seatMax} 个座位`}</span></div>}
      {(!locked || !compact) && <div className="button-row">
        <SeatCountField onDirty={setSeatsDirty} count={snapshot.seats.length} min={live ? snapshot.script?.minPlayers ?? 5 : seatFloor} max={seatMax} disabled={writeBlocked || locked} send={send} />
        <button className={compact ? 'text-button setup-tool' : 'button button--secondary'} disabled={writeBlocked || seatsDirty || locked || !snapshot.scriptId || snapshot.canRandomize === false} onClick={randomize}><Dices size={16} />随机预设角色</button>
      </div>}
      {(!guest || snapshot.script) && <AllocationCounts snapshot={snapshot} />}
      {!locked && <OutsiderAdjustmentPills snapshot={snapshot} disabled={writeBlocked} send={send} />}
      {!locked && snapshot.setupChoices.filter(choice => !cornerChoiceSeats.includes(choice.seat)).map(choice => <SetupChoice key={`${snapshot.scriptId}:${choice.seat}:${choice.id}`} choice={choice} snapshot={snapshot} begin={begin} send={send} />)}
    </section>
    {!live && <><TimeConfigSection snapshot={snapshot} disabled={writeBlocked} send={send}
      statusText={locked ? '自动保存' : '分发时应用'}
      isFieldDisabled={key => ended || snapshot.lifecycle === 'starting' || (snapshot.phase !== 'setup' && key !== 'night' && !(snapshot.phase === 'day' && (
        key === 'chat' && snapshot.dayStage === 'chat' || key === 'vote' && snapshot.dayStage !== 'vote' ||
        (key === 'nomination' || key === 'debate') && snapshot.dayStage === 'chat'
      )))} />
    <ExtraSettings snapshot={snapshot} dirty={delayDirty || speechDirty}>
      <DeliveryDelayField value={snapshot.deliveryDelay} disabled={writeBlocked || locked} send={send} onDirty={setDelayDirty} />
      <AiSpeechField value={snapshot.aiSpeech} editable={canEditAiSpeech(snapshot)} disabled={writeBlocked} send={send} onDirty={setSpeechDirty} />
    </ExtraSettings></>}
    {!locked && (!guest || snapshot.script) && <section className="setup-readiness">
      {(!guest || hasPresets || snapshot.canRandomize === false) && <SetupIssues snapshot={snapshot} />}
      <button className="button button--primary button--wide" disabled={writeBlocked || seatsDirty || delayDirty || speechDirty || !readyToDistribute(snapshot)} onClick={distribute}>核对并分发角色<ChevronRight size={17} /></button>
    </section>}
    {guest && !locked && tools}
    {snapshot.phase === 'setup' && snapshot.rolesDealt && <>
      {live && <PresentationButton snapshot={snapshot} />}
      <FirstNightControl snapshot={snapshot} send={send} />
    </>}
    {!live && snapshot.phase === 'day' && <section className="game-section setup-phase"><h3>阶段控制</h3><div className="button-row">{snapshot.dayStage === 'chat' && <><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'nominations' })}>进入提名</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>延长 60 秒</button></>}{snapshot.dayStage === 'debate' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>}{snapshot.dayStage === 'nominations' && <><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后一次提名（3 秒）</button><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'endNominations' })}>结束提名</button></>}{snapshot.dayStage === 'complete' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={17} />进入夜晚</button>}{snapshot.dayStage === 'execution' && <p className="muted">请前往「能力决策」完成处决裁定。</p>}</div></section>}
    {(snapshot.phase === 'night' || snapshot.phase === 'day') && <CompactGroup title="异常结束对局" className="setup-danger"><section className="game-section">
      <h3>异常结束对局</h3>
      <p className="muted settings-hint">选定获胜阵营后提前结束本局并保存结算。</p>
      <div className="force-finish-row">
        <div className="button-row">
          <label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'good'} onChange={() => setForcedWinner('good')} />善良</label>
          <label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'evil'} onChange={() => setForcedWinner('evil')} />邪恶</label>
        </div>
        <button type="button" className="button button--danger button--small" disabled={writeBlocked} onClick={() => confirm('强制结束游戏', `仅用于异常情况。结束对局并记录${forcedWinner === 'good' ? '善良' : '邪恶'}阵营获胜，是否继续？`, () => send({ type: 'forceFinish', faction: forcedWinner, text: '说书人手动结束对局' }))}>强制结束本局</button>
      </div>
    </section></CompactGroup>}
  </div>;
}
