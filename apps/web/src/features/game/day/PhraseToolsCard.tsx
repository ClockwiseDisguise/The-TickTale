import { useState } from 'react';
import { isStoryteller, remoteWriteBlocked, type RoomSnapshot, type StorytellerPhraseTool } from '../model';
import { ActionCardShell } from '../actions/ActionCardShell';
import { formatActionCopy } from '../actions/actionCopy';
import { ActionIcon } from '../night/ActionIcon';
import { PlayerSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';
import type { AskConfirm, PanelProps } from '../panels/types';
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

  return <div data-selection-form><ActionCardShell viewer="storyteller"
    header={<div className="action-shell__role">
      <ActionIcon roleId="Mezepheles" size={56} />
      <div className="action-shell__identity">
        <h3>灵言师</h3>
        <span className="action-shell__source">{holder ? playerName(holder.number, holder.name) : `${tool.seatId}号`}</span>
      </div>
    </div>}
    prompt="谁说出了秘密词？是在公开场合还是私聊时？"
    choice={<>
      {tool.text && <p className="public-declaration__text">秘密词「{tool.text}」</p>}
      <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={seatedPlayers}
        selected={selected ? [selected.id] : []} label="选择说出秘密词的玩家" disabled={blocked}
        onChange={([id]) => setTarget(id ?? '')} />
      <div className="button-row" role="radiogroup" aria-label="发言场合">
        <label className="checkbox-row"><input type="radio" name={`mezepheles-ch-${tool.seatId}`} checked={channel === 'public'} disabled={blocked} onChange={() => setChannel('public')} />公开场合</label>
        <label className="checkbox-row"><input type="radio" name={`mezepheles-ch-${tool.seatId}`} checked={channel === 'private'} disabled={blocked} onChange={() => setChannel('private')} />私聊场合</label>
      </div>
    </>}
    hasEffects={false}
    effects={<p>{formatActionCopy('host.no.effects')}</p>}
    footer={<button type="button" className="button button--primary" data-selection-submit disabled={blocked || !selected} onClick={submit}>记录发言</button>}
  /></div>;
}

export function YaggababbleToolCard({ tool, snapshot, begin, send, confirm }: PanelProps & { tool: StorytellerPhraseTool; confirm: AskConfirm }) {
  const [count, setCount] = useState(1);
  const [targets, setTargets] = useState<string[]>([]);
  const blocked = remoteWriteBlocked(snapshot);
  const eligible = livingPlayers(snapshot);
  const validTargets = targets.filter(id => eligible.includes(id));
  const triggeredToday = tool.triggeredToday ?? 0;
  const killsUsedToday = tool.killsUsedToday ?? 0;
  const remaining = Math.max(0, triggeredToday - killsUsedToday);
  const holder = snapshot.seats.find(seat => seat.id === tool.seatId);
  const isDay = snapshot.phase === 'day';
  const source = isDay && isStoryteller(snapshot) ? snapshot.secretSeats.find(seat => seat.id === tool.seatId) : undefined;
  const state = source?.poisoned ? '中毒' : source?.drunk ? '醉酒' : undefined;
  const effect = state && remaining > 0 && validTargets.length > 0
    ? `牙噶巴卜${state}，选中的玩家不会因此死亡。` : undefined;

  function recordPhrase() {
    if (blocked || !isDay || count < 1) return;
    if (send({ type: 'recordPhraseTrigger', id: tool.seatId, phraseKey: tool.phraseKey, channel: 'public', value: count, intentId: crypto.randomUUID() })) {
      setCount(1);
    }
  }

  function triggerKill() {
    if (blocked || !validTargets.length || validTargets.length > remaining) return;
    const names = validTargets.map(id => {
      const seat = snapshot.seats.find(item => item.id === id);
      return seat ? playerName(seat.number, seat.name) : `${id}号`;
    }).join('、');
    confirm('牙噶巴卜死亡结算', isDay ? `确认选择 ${names} 作为死亡目标？` : `确认消耗 ${validTargets.length} 点额度，令 ${names} 死亡？`, () => {
      if (send({
        type: 'useStorytellerAbility',
        id: tool.seatId,
        abilityId: 'yaggababble.kill',
        ids: validTargets,
        instanceId: tool.instanceId,
        intentId: crypto.randomUUID(),
      })) setTargets([]);
    });
  }

  const kill = <button type="button" className="button button--danger" data-selection-submit
    disabled={blocked || !validTargets.length || validTargets.length > remaining} onClick={triggerKill}
    aria-label={remaining > 0 ? `发动牙噶巴卜死亡（${validTargets.length}/${remaining}）` : undefined}>
    {isDay ? `裁定死亡（${validTargets.length}/${remaining}）`
      : remaining > 0 ? `发动牙噶巴卜死亡（${validTargets.length}/${remaining}）` : '今日暂无可用额度'}
  </button>;

  return <div data-selection-form><ActionCardShell viewer="storyteller"
    header={<div className="action-shell__role">
      <ActionIcon roleId="Yaggababble" size={56} />
      <div className="action-shell__identity">
        <h3>{isDay ? '牙噶巴卜' : '牙噶巴卜 · 短语与死亡'}</h3>
        <span className="action-shell__source">{holder ? playerName(holder.number, holder.name) : `${tool.seatId}号`}
          {!isDay && <>{tool.text ? ` · 短语「${tool.text}」` : ''} · 剩余额度 {remaining}</>}</span>
      </div>
    </div>}
    prompt={isDay ? remaining ? '牙噶巴卜又公开说了几次短语？要让谁死亡？' : '牙噶巴卜公开说了几次短语？'
      : '记录牙噶巴卜白天公开说出秘密短语的次数，并按今日剩余额度随时裁定死亡：'}
    choice={<>
      {isDay && tool.text && <p className="public-declaration__text">短语「{tool.text}」</p>}
      <div className="phrase-tool__row">
        {isDay ? <>
          <span className="muted">今天已说 <strong>{triggeredToday}</strong> 次 · 还可用 <strong>{remaining}</strong> 次</span>
          <label className="phrase-tool__count">
            <span>新增次数</span>
            <input type="number" min={1} max={10} value={count} disabled={blocked} onChange={event => setCount(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} />
          </label>
        </> : <span className="muted">今日已触发 <strong>{triggeredToday}</strong> 次 · 已用 <strong>{killsUsedToday}</strong> 次 · 剩余额度 <strong>{remaining}</strong></span>}
      </div>
      {(!isDay || remaining > 0) && <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={livingPlayers}
        selected={validTargets} count={Math.max(1, remaining)} min={1}
        label="选择牙噶巴卜死亡目标" disabled={blocked || remaining <= 0}
        onChange={ids => setTargets(ids.slice(0, Math.max(1, remaining)))} />}
    </>}
    hasEffects={!!effect}
    effects={isDay ? <p>{effect ?? formatActionCopy('host.no.effects')}</p>
      : <p className="muted">仅白天公开说出秘密短语会累加今日额度；消耗额度可在白天或当夜随时触发死亡。</p>}
    footer={isDay ? <div className="action-shell__footer-actions">
      <button type="button" className="button button--secondary" disabled={blocked} onClick={recordPhrase}>记录次数</button>
      {remaining > 0 && kill}
    </div> : kill}
  /></div>;
}
