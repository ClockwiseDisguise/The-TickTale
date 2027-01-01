import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { ActionCardShell } from '../actions/ActionCardShell';
import { remoteWriteBlocked, type StorytellerSnapshot } from '../model';
import { ActionIcon } from '../night/ActionIcon';
import type { PanelProps } from '../panels/types';
import { readRoomTime, useRoomTime } from '../roomTime';
import { PlayerSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';

type Props = Pick<PanelProps, 'send' | 'begin' | 'now'> & {
  snapshot: StorytellerSnapshot;
  tool: NonNullable<StorytellerSnapshot['immediateMadness']>;
};

export function ImmediateMadnessCard({ snapshot, tool, send, begin, now }: Props) {
  const { t } = useCopy();
  const [selection, setSelection] = useState<number | 'witness'>('witness');
  const [speaker, setSpeaker] = useState('');
  const [record, setRecord] = useState<{ text: string; at: number }>();
  const holder = snapshot.seats.find(seat => seat.number === tool.seat);
  const manual = snapshot.storytellerControl?.mode !== 'automated';
  const blocked = remoteWriteBlocked(snapshot) || tool.queued;
  const eligible = snapshot.seats.filter(seat => seat.alive).map(seat => seat.id);
  const observed = manual && selection === 'witness';
  const recordDeadline = observed && record ? record.at + tool.windowMs : undefined;
  // 只在有发言过期时刷新，记录首字的时间则在输入事件里读取。
  const expiredThrough = useRoomTime(now, time => {
    let latest = recordDeadline !== undefined && recordDeadline <= time ? recordDeadline : -Infinity;
    for (const { expiresAt } of tool.statements) {
      if (expiresAt <= time) latest = Math.max(latest, expiresAt);
    }
    return latest;
  }, tool.statements.length > 0 || recordDeadline !== undefined);
  const statements = tool.statements.filter(s => s.expiresAt > expiredThrough);
  const statement = statements.find(s => s.seq === selection);
  const target = observed ? snapshot.seats.find(seat => seat.id === speaker) : snapshot.seats.find(seat => seat.number === statement?.seat);
  const expired = recordDeadline !== undefined && recordDeadline <= expiredThrough;
  const text = observed ? record?.text.normalize('NFC').replace(/\s+/gu, ' ').trim() : statement?.body;
  const valid = target?.alive && text && !expired;
  function submit() {
    if (blocked || !valid || !target || (snapshot.phase !== 'day' && snapshot.phase !== 'night')) return;
    const speech = observed && record ? { kind: 'witness' as const, phase: snapshot.phase, round: snapshot.round, at: record.at }
      : statement && { kind: 'public' as const, seq: statement.seq };
    if (speech && send({ type: 'judgeMadness', id: target.id, text, speech, intentId: crypto.randomUUID() })) {
      setSpeaker(''); setRecord(undefined); setSelection('witness');
    }
  }
  return <div data-selection-form><ActionCardShell viewer="storyteller" abilityRoleId={tool.role}
    header={<div className="action-shell__role">
      <ActionIcon roleId={tool.role} size={56} />
      <div className="action-shell__identity"><h3>禁卫军</h3>
        <span className="action-shell__source">{holder ? playerName(holder.number, holder.name) : t('说书人')}</span>
      </div>
    </div>}
    prompt={`谁刚向其他玩家表达了想死的意愿？请在 ${tool.windowMs / 1000} 秒内裁定，改口求生后放过。`}
    choice={<>
      {statements.length > 0 && <fieldset className="action-radio-list">
        <legend>当前公开发言</legend>
        {statements.map(s => <label key={s.seq} className="public-declaration__text">
          <input type="radio" name="immediate-speech" disabled={blocked} checked={selection === s.seq} onChange={() => setSelection(s.seq)} />
          {s.seat} 号「{s.body}」
        </label>)}
      </fieldset>}
      {manual && <label className="checkbox-row">
        <input type="radio" name="immediate-speech" disabled={blocked} checked={observed} onChange={() => setSelection('witness')} />
        记录亲耳听到的言论
      </label>}
      {observed && <>
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={speaker ? [speaker] : []}
          disabled={blocked} label="选择发言玩家" onChange={([id]) => setSpeaker(id ?? '')} />
        <div className="savant-information__field">
          <textarea aria-label="刚才的原话" placeholder="记录刚才的原话" rows={2} maxLength={300} disabled={blocked}
            value={record?.text ?? ''} onChange={event => setRecord(event.target.value ? { text: event.target.value, at: record?.at ?? readRoomTime(now) } : undefined)} />
          {expired && <small role="status">这条记录已过时。请清空后再记录新的发言。</small>}
        </div>
      </>}
      {!manual && !statements.length && <p role="status">暂无可裁定的公开发言。</p>}
    </>}
    effects={<p>{snapshot.phase === 'night' ? '本次夜间行动后插入裁定。处决不占用白天名额。' : '处决后，今天无法再处决其他玩家。'}</p>}
    footer={<button type="button" className="button button--primary" data-selection-submit disabled={blocked || !valid} onClick={submit}>裁定求死言论</button>}
  /></div>;
}
