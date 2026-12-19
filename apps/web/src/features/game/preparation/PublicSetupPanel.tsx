import { useState } from 'react';
import { Check, ChevronRight, Users } from 'lucide-react';
import { canEditAiSpeech, remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { DeliveryDelayField } from './DeliveryDelayField';
import { AiSpeechField } from './AiSpeechField';
import { AiConfigAlert, ExtraSettings, ScriptSelectorSection, SeatCountField, StorytellerModeSection, TimeConfigSection, getSeatBounds, type AiConfigIssue, type StorytellerSwitchProps } from './SetupControls';

export function PublicSetupPanel({ snapshot, send, onFillSeats, onOpenMembers, canTakeStoryteller, onTakeStoryteller, aiConfigIssue, aiTrialMaxSeats, aiSourceSummary, onConfigureAi, onStartGame }: StorytellerSwitchProps & {
  snapshot: RoomSnapshot;
  send: SendCommand;
  onOpenMembers?(): void;
  onFillSeats?(): void;
  aiConfigIssue?: AiConfigIssue;
  aiTrialMaxSeats?: number;
  aiSourceSummary?: string;
  onConfigureAi?(): void;
  onStartGame?(): void;
}) {
  const [seatsDirty, setSeatsDirty] = useState(false);
  const [delayDirty, setDelayDirty] = useState(false);
  const [speechDirty, setSpeechDirty] = useState(false);
  const writeBlocked = remoteWriteBlocked(snapshot);
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt;
  const canConfigure = snapshot.isRoomHost === true && !locked;
  const editableSpeech = canEditAiSpeech(snapshot);
  const { min: seatFloor, max: seatMax } = getSeatBounds(snapshot);
  const seatedCount = snapshot.seats.filter(seat => seat.playerId).length;
  const hasEmptySeats = seatedCount < snapshot.seats.length;
  const checklist = [
    ...(aiConfigIssue ? [{ text: '房主已配置可用 AI 模型', done: false }] : []),
    { text: '已选择剧本', done: !!snapshot.scriptId },
    { text: `所有座位已入座（${seatedCount} / ${snapshot.seats.length}）`, done: !hasEmptySeats },
    { text: '延迟与发言设置已保存', done: !delayDirty && !speechDirty },
  ];

  return <div className="game-panel-body game-stack settings-panel" aria-label="AI 主持与公开设置">
    <h2 className="sr-only">AI 主持设置</h2>
    <StorytellerModeSection snapshot={snapshot} disabled={writeBlocked} send={send}
      canTakeStoryteller={canTakeStoryteller} onTakeStoryteller={onTakeStoryteller} />
    {canConfigure && aiConfigIssue && <AiConfigAlert issue={aiConfigIssue} maxAiSeats={aiTrialMaxSeats} onConfigure={onConfigureAi} />}
    {canConfigure && !aiConfigIssue && aiSourceSummary && <div className="game-callout storyteller-mode__alert" role="status">
      <p>{aiSourceSummary}</p>
      {onConfigureAi && <button type="button" className="button button--ghost button--small" onClick={onConfigureAi}>切换来源</button>}
    </div>}
    <ScriptSelectorSection snapshot={snapshot} mode="ai" locked={locked} disabled={writeBlocked || !canConfigure}
      onSelect={script => send({ type: 'script', script })} />
    <section className="game-section setup-seats">
      <div className="section-heading">
        <h3>座位与入座</h3>
        <span className="muted">已入座 {seatedCount} / {snapshot.seats.length}</span>
      </div>
      {canConfigure && <div className="button-row">
        <SeatCountField onDirty={setSeatsDirty} count={snapshot.seats.length} min={seatFloor} max={seatMax} disabled={writeBlocked} send={send} />
        {onFillSeats ? <button type="button" className="button button--secondary" disabled={writeBlocked || seatsDirty} onClick={onFillSeats}>用 AI 补齐空位</button> : onOpenMembers && hasEmptySeats && <button type="button" className="button button--secondary" onClick={onOpenMembers}>
          <Users size={15} aria-hidden="true" />前往房间成员添加 AI
        </button>}
      </div>}
      <div className="ai-setup-seats__summary">
        <p className="muted">角色将在开局时由 AI 随机秘密分发，玩家无需提前分配角色。</p>
      </div>
    </section>
    <TimeConfigSection snapshot={snapshot} disabled={writeBlocked} send={send}
      statusText={locked ? '本局已锁定' : canConfigure ? '开局时应用' : '仅房主可调整'}
      isFieldDisabled={() => !canConfigure} />
    <ExtraSettings snapshot={snapshot} dirty={delayDirty || speechDirty}>
      {canConfigure
        ? <DeliveryDelayField value={snapshot.deliveryDelay} disabled={writeBlocked} send={send} onDirty={setDelayDirty} />
        : <section className="game-section">
          <div className="section-heading">
            <h3>裁决结果随机延迟</h3>
            <span className="muted">{snapshot.deliveryDelay.minSeconds}–{snapshot.deliveryDelay.maxSeconds} 秒</span>
          </div>
          <p className="muted">裁定完成后将在该秒数范围内随机等待再发送。</p>
        </section>}
      <AiSpeechField value={snapshot.aiSpeech} editable={editableSpeech} disabled={writeBlocked} send={send} onDirty={setSpeechDirty} />
    </ExtraSettings>
    {canConfigure && <section className="setup-readiness">
      <h3>开场检查</h3>
      <ul>{checklist.map(item => <li key={item.text} className={item.done ? 'complete' : ''}><span>{item.done ? <Check size={13} /> : <span />}</span>{item.text}</li>)}</ul>
      <button type="button" className="button button--primary button--wide"
        disabled={writeBlocked || seatsDirty || delayDirty || speechDirty || !snapshot.canStartGame}
        onClick={() => (onStartGame ? onStartGame() : send({ type: 'distribute' }))}>
        开始对局<ChevronRight size={17} />
      </button>
      <p className="muted">确认后将由 AI 私密分发角色并自动开启首夜。</p>
    </section>}
  </div>;
}
