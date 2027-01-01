import { useCopy } from '../../../shared/i18n';
import { compactViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, Dices, Moon, Users, X } from 'lucide-react';
import { useLive } from '../../single-player/live-storytelling/context';
import type { ScriptDto } from '@ticktale/protocol';
import { canEditAiSpeech, guestAiRestricted, isStoryteller, remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { AskConfirm, PanelProps } from '../panels/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { hasSeatRoleChoice } from '../seats/perceivedRole';
import { FirstNightControl } from './FirstNightControl';
import { AllocationCounts, SetupIssues, readyToDistribute } from './SetupFeedback';
import { DeliveryDelayField } from './DeliveryDelayField';
import { AiSpeechField } from './AiSpeechField';
import { AiPlayersLink, ExtraSettings, ScriptSelectorSection, SeatCountField, StorytellerModeSection, TimeConfigSection, getSeatBounds, type StorytellerSwitchProps } from './SetupControls';
import { playerName } from '../text/playerName';
import { regularSeats } from '../table-extras/table';
import { mergeOutsiderOptions, type MergedOutsiderOption } from './outsiderAdjustments';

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

  const applyOption = (option: MergedOutsiderOption) => {
    if (activeTotal === option.total) return;
    // Pin the whole combination, including seats that matched their automatic value.
    for (const { seat, value } of option.assignments) {
      send({ type: 'outsiderAdjustment', id: String(seat), value });
    }
  };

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

function MarionettePills({ reserved, disabled, send }: { reserved: boolean; disabled: boolean; send: PanelProps['send'] }) {
  return <div className="outsider-adjust-bar" role="radiogroup" aria-label="提线木偶">
    <span className="outsider-adjust-bar__label">提线木偶</span>
    <div className="outsider-adjust-bar__pills">
      {[false, true].map(enabled => <button key={String(enabled)} type="button" role="radio" aria-checked={enabled === reserved}
        disabled={disabled} className={`outsider-adjust-pill${enabled === reserved ? ' is-active' : ''}`}
        onClick={() => { if (enabled !== reserved) send({ type: 'reserveMarionette', enabled }); }}>
        {enabled ? '预留' : '常规'}
      </button>)}
    </div>
    {reserved && <small className="outsider-adjust-bar__label">多发一张镇民牌。恶魔确定后，从其善良邻座中指定提线木偶。</small>}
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

export function SettingsPanel({ simulation, snapshot, send, begin, confirm, distribute, onClose, onOpenSeats, onOpenMembers, canTakeStoryteller, canUseAiStoryteller, onTakeStoryteller, onUseAiStoryteller, notice }: PanelProps & StorytellerSwitchProps & { simulation?: boolean; notice?: ReactNode; confirm: AskConfirm; distribute(): void; onClose?(): void; onOpenSeats?(): void; onOpenMembers?(): void }) {
  const { t, english } = useCopy();
  const live = useLive();
  const showSetup = !live || !!snapshot.script;
  const compact = useViewportMatch(compactViewportQuery);
  const [seatsDirty, setSeatsDirty] = useState(false);
  const [delayDirty, setDelayDirty] = useState(false);
  const [speechDirty, setSpeechDirty] = useState(false);
  if (!isStoryteller(snapshot)) return null;
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt;
  const ended = snapshot.phase === 'finished';
  const writeBlocked = remoteWriteBlocked(snapshot);
  const presetsDisabled = writeBlocked || seatsDirty || locked || !snapshot.scriptId;
  const hasPresets = snapshot.secretSeats.some(seat => seat.presetRole);
  const { min: seatFloor, max: seatMax } = getSeatBounds(snapshot, simulation || !!live);
  const seats = regularSeats(snapshot);
  function randomize() {
    const apply = () => send({ type: 'randomize' });
    if (live && hasPresets) confirm(t('随机预设角色'), '将覆盖已填写的角色和开局选择，是否继续？', apply);
    else apply();
  }
  // 座位右上角已提供的角色选择不在设置面板重复。
  const cornerChoiceSeats = snapshot.secretSeats.filter(secret => hasSeatRoleChoice(secret.presetRole)).map(secret => snapshot.seats.find(seat => seat.id === secret.id)?.number);
  const changeScript = (script: ScriptDto) => {
    const action = () => send({ type: 'script', script });
    if (hasPresets) confirm('更换剧本', '更换剧本将清空所有已预设角色，是否继续？', action);
    else action();
  };

  const randomPreset = <button type="button" className={compact ? 'text-button setup-tool' : 'button button--secondary'}
    disabled={presetsDisabled || snapshot.canRandomize === false} onClick={randomize}>
    <Dices size={16} aria-hidden="true" />{t('随机预设角色')}
  </button>;
  const manualPreset = !locked && onOpenSeats && <button type="button" className={compact ? 'text-button setup-tool' : 'button button--secondary button--wide'}
    disabled={presetsDisabled} onClick={onOpenSeats}>
    <Users size={17} aria-hidden="true" /><span>{t('点击座位预设角色')}</span><ChevronRight size={16} aria-hidden="true" />
  </button>;
  return <div className="game-panel-body game-stack settings-panel">
    {onClose ? <div className="section-heading"><h2>{t('对局设置')}</h2><button className="icon-button" aria-label="关闭对局设置" onClick={onClose}><X size={18} /></button></div> : <h2 className="sr-only">{t('对局设置')}</h2>}
    <StorytellerModeSection snapshot={snapshot} disabled={writeBlocked} send={send}
      canTakeStoryteller={canTakeStoryteller} canUseAiStoryteller={canUseAiStoryteller}
      onTakeStoryteller={onTakeStoryteller} onUseAiStoryteller={onUseAiStoryteller} />
    <ScriptSelectorSection snapshot={snapshot} mode="storyteller" locked={locked} disabled={writeBlocked} onSelect={changeScript} />
    <section className="game-section setup-seats">
      {(!compact || locked) && <div className="section-heading"><h3>{t('座位与角色')}</h3><span className="muted">{english ? compact ? `Seated ${seats.filter(seat => seat.playerId).length} / ${seats.length}` : `${seats.length} / ${seatMax} seats` : compact ? `已入座 ${seats.filter(seat => seat.playerId).length} / ${seats.length}` : `${seats.length} / ${seatMax} 个座位`}</span></div>}
      {(!locked || !compact) && <div className="button-row">
        <SeatCountField onDirty={setSeatsDirty} count={seats.length} min={seatFloor} max={seatMax} disabled={writeBlocked || locked} send={send} />
        {compact ? <div className="setup-preset-actions">{randomPreset}{manualPreset}</div>
          : <>{manualPreset}{randomPreset}</>}
      </div>}
      {!locked && onOpenMembers && <AiPlayersLink snapshot={snapshot} onOpen={onOpenMembers} disabled={seatsDirty} />}
      {showSetup && <AllocationCounts snapshot={snapshot} />}
      {!locked && <OutsiderAdjustmentPills snapshot={snapshot} disabled={writeBlocked} send={send} />}
      {!locked && snapshot.canReserveMarionette && <MarionettePills reserved={snapshot.reservedMinion === 'marionette'} disabled={presetsDisabled} send={send} />}
      {!locked && snapshot.setupChoices.filter(choice => !cornerChoiceSeats.includes(choice.seat)).map(choice => <SetupChoice key={`${snapshot.scriptId}:${choice.seat}:${choice.id}`} choice={choice} snapshot={snapshot} begin={begin} send={send} />)}
    </section>
    {!live && <><TimeConfigSection snapshot={snapshot} disabled={writeBlocked} send={send}
      statusText={locked ? t('自动保存') : t('分发时应用')}
      isFieldDisabled={key => ended || snapshot.lifecycle === 'starting' || (snapshot.phase !== 'setup' && key !== 'night' && !(snapshot.phase === 'day' && (
        key === 'chat' && snapshot.dayStage === 'chat' || key === 'vote' && snapshot.dayStage !== 'vote' ||
        (key === 'nomination' || key === 'debate') && snapshot.dayStage === 'chat'
      )))} />
    <ExtraSettings snapshot={snapshot} dirty={delayDirty || speechDirty}>
      <DeliveryDelayField value={snapshot.deliveryDelay} disabled={writeBlocked || locked} send={send} onDirty={setDelayDirty} />
      {!guestAiRestricted(snapshot) && <AiSpeechField value={snapshot.aiSpeech} editable={canEditAiSpeech(snapshot)} disabled={writeBlocked} send={send} onDirty={setSpeechDirty} />}
    </ExtraSettings></>}
    {!locked && showSetup && <section className="setup-readiness">
      <SetupIssues snapshot={snapshot} seatsDirty={seatsDirty} />
      {notice}
      <button className="button button--primary button--wide" disabled={writeBlocked || seatsDirty || delayDirty || speechDirty || !readyToDistribute(snapshot)} onClick={distribute}>{t('核对并分发角色')}<ChevronRight size={17} /></button>
    </section>}
    {snapshot.phase === 'setup' && snapshot.rolesDealt && <FirstNightControl snapshot={snapshot} send={send} />}
    {!live && snapshot.phase === 'day' && <section className="game-section setup-phase"><h3>阶段控制</h3><div className="button-row">{snapshot.dayStage === 'chat' && <><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'nominations' })}>进入提名</button><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'extend' })}>{t('延长 60 秒')}</button></>}{snapshot.dayStage === 'debate' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'startVote' })}>结束对话，进入投票</button>}{snapshot.dayStage === 'nominations' && <><button className="button button--secondary" disabled={writeBlocked} onClick={() => send({ type: 'lastCall' })}>最后一次提名（3 秒）</button><button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'endNominations' })}>{t('结束提名')}</button></>}{snapshot.dayStage === 'complete' && <button className="button button--primary" disabled={writeBlocked} onClick={() => send({ type: 'night' })}><Moon size={17} />{t('进入夜晚')}</button>}{snapshot.dayStage === 'execution' && <p className="muted">请前往「能力决策」完成处决裁定。</p>}</div></section>}
  </div>;
}
