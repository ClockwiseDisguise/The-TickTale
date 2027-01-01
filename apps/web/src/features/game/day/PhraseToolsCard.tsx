import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { useLive } from '../../single-player/live-storytelling/context';
import { isStoryteller, remoteWriteBlocked, type RoomSnapshot, type StorytellerPhraseTool } from '../model';
import { ActionCardShell } from '../actions/ActionCardShell';
import { formatActionCopy } from '../actions/actionCopy';
import { ActionIcon } from '../night/ActionIcon';
import { PlayerSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';
import type { PanelProps } from '../panels/types';
import './public-declaration.css';

function seatedPlayers(snapshot: RoomSnapshot): string[] {
  if (!isStoryteller(snapshot) || !['day', 'night'].includes(snapshot.phase)) return [];
  return snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id);
}

function livingPlayers(snapshot: RoomSnapshot): string[] {
  if (!isStoryteller(snapshot) || !['day', 'night'].includes(snapshot.phase)) return [];
  return snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id);
}

export function MezephelesToolCard({ tool, snapshot, begin, send }: PanelProps & { tool: StorytellerPhraseTool }) {
  const { t } = useCopy();
  const live = useLive();
  const [target, setTarget] = useState('');
  const [channel, setChannel] = useState<'public' | 'private'>('public');
  const eligible = seatedPlayers(snapshot);
  const selected = eligible.includes(target) ? snapshot.seats.find(seat => seat.id === target) : undefined;
  const blocked = remoteWriteBlocked(snapshot);
  const holder = snapshot.seats.find(seat => seat.id === tool.seatId);

  function submit() {
    if (!selected || blocked) return;
    if (send({ type: 'recordPhraseTrigger', id: selected.id, phraseKey: tool.phraseKey, channel, intentId: crypto.randomUUID() })) {
      setTarget('');
    }
  }

  return <div data-selection-form><ActionCardShell viewer="storyteller" abilityRoleId="Mezepheles"
    header={<div className="action-shell__role">
      <ActionIcon roleId="Mezepheles" size={56} />
      <div className="action-shell__identity">
        <h3>灵言师</h3>
        <span className="action-shell__source">{holder ? playerName(holder.number, holder.name) : `${tool.seatId}号`}</span>
      </div>
    </div>}
    prompt={live ? '谁说出了秘密词？是在公开场合还是私下交谈时？' : '谁说出了秘密词？是在公开场合还是私聊时？'}
    choice={<>
      {tool.text && <p>秘密词「{tool.text}」</p>}
      <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={seatedPlayers}
        selected={selected ? [selected.id] : []} label="选择说出秘密词的玩家" disabled={blocked}
        onChange={([id]) => setTarget(id ?? '')} />
      <div className="button-row" role="radiogroup" aria-label="发言场合">
        <label className="checkbox-row"><input type="radio" name={`mezepheles-ch-${tool.seatId}`} checked={channel === 'public'} disabled={blocked} onChange={() => setChannel('public')} />公开场合</label>
        <label className="checkbox-row"><input type="radio" name={`mezepheles-ch-${tool.seatId}`} checked={channel === 'private'} disabled={blocked} onChange={() => setChannel('private')} />{live ? '私下场合' : '私聊场合'}</label>
      </div>
    </>}
    hasEffects={false}
    effects={<p>{formatActionCopy('host.no.effects')}</p>}
    footer={<button type="button" className="button button--primary" data-selection-submit disabled={blocked || !selected} onClick={submit}>{t('记录发言')}</button>}
  /></div>;
}

export function YaggababbleToolCard({ tool, snapshot, begin, send }: PanelProps & { tool: StorytellerPhraseTool }) {
  const { t } = useCopy();
  const [targets, setTargets] = useState<string[]>([]);
  const blocked = remoteWriteBlocked(snapshot);
  const eligible = livingPlayers(snapshot);
  const counted = (tool.triggeredToday ?? 0) > 0;
  const maximum = counted ? Math.max(0, Math.min(eligible.length, tool.triggeredToday! - (tool.killsUsedToday ?? 0))) : eligible.length;
  const validTargets = targets.filter(id => eligible.includes(id));
  const holder = snapshot.seats.find(seat => seat.id === tool.seatId);
  const source = isStoryteller(snapshot) ? snapshot.secretSeats.find(seat => seat.id === tool.seatId) : undefined;
  const state = source?.poisoned ? t('中毒') : source?.drunk ? t('醉酒') : undefined;
  const disabled = blocked || !maximum || validTargets.length > maximum;
  return <div data-selection-form><ActionCardShell viewer="storyteller" abilityRoleId="Yaggababble"
    header={<div className="action-shell__role">
      <ActionIcon roleId="Yaggababble" size={56} />
      <div className="action-shell__identity">
        <h3>牙噶巴卜</h3>
        <span className="action-shell__source">{holder ? playerName(holder.number, holder.name) : `${tool.seatId}号`}</span>
      </div>
    </div>}
    prompt={`根据今天公开说出${tool.text ? `「${tool.text}」` : '秘密短语'}的次数，选择死亡玩家，可不选。`}
    choice={<PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={livingPlayers}
      selected={validTargets} count={Math.max(1, maximum)} min={0} label="选择牙噶巴卜死亡目标" disabled={disabled}
      onChange={setTargets} />}
    hasEffects={!!state}
    effects={state ? <p>牙噶巴卜{state}，选中的玩家不会因此死亡。</p> : null}
    footer={<button type="button" className="button button--primary" data-selection-submit disabled={disabled}
      onClick={() => {
        if (send({ type: 'useStorytellerAbility', id: tool.seatId, abilityId: 'yaggababble.kill',
          ids: validTargets, instanceId: tool.instanceId, intentId: crypto.randomUUID() })) setTargets([]);
      }}>{validTargets.length ? `确认死亡（${validTargets.length}）` : '本次无人死亡'}</button>}
  /></div>;
}
