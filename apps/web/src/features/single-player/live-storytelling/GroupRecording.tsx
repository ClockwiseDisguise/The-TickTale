import { useState } from 'react';
import { useLive, type LiveControls } from './context';
import { ActionFrame } from '../../game/night/ActionFrame';
import { RoundOptions } from '../../game/night/RoundOptions';
import type { SelectionActionProps } from '../../game/night/SelectionAction';
import { PlayerSelection } from '../../game/selection/SelectionChoices';
import { remoteWriteBlocked } from '../../game/model';
import { playerName } from '../../game/text/playerName';
import { useRoomTime } from '../../game/roomTime';
import { notify } from '../../../shared/ui/useToast';

type Picks = Record<string, string | null>;

export function GroupRecording({ action, snapshot, begin, now, send }: SelectionActionProps) {
  const live = useLive()!;
  const decision = action.decision!;
  const group = decision.group!;
  const questions = live.state.snapshot.game?.decisions.filter(q => q.group?.id === group.id) ?? [];
  const [answers, setAnswers] = useState<Picks>({});
  const [side, setSide] = useState('');
  const [markMissing, setMarkMissing] = useState(false);
  const [unanimous, setUnanimous] = useState(true);
  const [target, setTarget] = useState('');
  const [common, setCommon] = useState('');
  const blocked = live.busy || remoteWriteBlocked(snapshot);
  const remaining = useRoomTime(now, time => Math.max(0, Math.ceil(((group.deadlineAt ?? 0) - time) / 1000)));
  const timed = !!group.mutableUntilDeadline;
  const choosingSide = group.visibility === 'public' && decision.type === 'chooseOption' && decision.options?.length === 2;
  const byTarget = timed && decision.type === 'choosePlayer';
  const name = (n: number) => n ? playerName(n, snapshot.seats.find(s => s.number === n)?.name) : '说书人';
  const entries = questions.map(q => {
    const owner = q.ownerSeat ?? 0;
    let value = answers[q.id];
    if (group.shareDrafts && unanimous) value = common || undefined;
    if (choosingSide && side && value === undefined) value = decision.options?.find(o => o.id !== side)?.id;
    return { q, owner, value };
  });
  const ready = entries.length > 0 && entries.every(({ value, q }) => value === null ? group.visibility === 'public'
    : q.type === 'choosePlayer' ? q.candidates.includes(Number(value)) : q.options?.some(o => o.id === value));
  const pick = (id: string, value: string | null) => setAnswers(old => ({ ...old, [id]: value }));
  const picker = (eligible: number[], value: string, update: (value: string) => void, title: string) =>
    <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible.map(String)} selected={value ? [value] : []}
      count={1} min={1} label={title} title={title} decisionId={action.id} disabled={blocked}
      onChange={ids => update(ids[0] ?? '')} />;
  async function commit() {
    if (!ready || blocked) return;
    const rows: Parameters<LiveControls['group']>[0] = entries.map(({ q, value }) => ({
      decisionId: q.id, answer: value == null ? null : q.type === 'choosePlayer' ? [Number(value)] : value,
    }));
    try { await live.group(rows); }
    catch (error) { notify(error instanceof Error ? error.message : '提交失败，请核对剩余选择。', 'error'); }
  }
  const counting = timed && (!group.deadlineAt || remaining > 0);
  const summary = choosingSide && side ? decision.options!.map(o =>
    o.label + ' ' + entries.filter(row => row.value === o.id).length + ' 人').join('，') : '';
  const missing = entries.filter(row => row.value === null).length;
  const prompt = counting ? group.deadlineAt ? '请让玩家在倒数结束前保持指向。' : '准备好后开始倒数，请玩家在倒数结束前指向目标。'
    : byTarget ? '请选择被指认者，再记录指向他的玩家。'
    : choosingSide ? '请选择要记录的一方。' : decision.prompt;
  const source = 'queue' in snapshot && action.actionId ? snapshot.queue.find(item =>
    item.actionId === action.actionId && !item.parallelChoiceId && item.actorId && item.roleId) : undefined;
  // A parallel question belongs to the originating action, not the first respondent.
  const header = { ...action, actorId: source?.actorId ?? '', roleId: source?.roleId ?? action.roleId };
  return <ActionFrame action={header} snapshot={snapshot} now={now} description={prompt} allowHostInspect
    eventTitle={source ? undefined : action.choiceContext ?? decision.choiceContext ?? '全体选择'}
    footer={counting ? <button className="button button--primary button--wide" disabled={blocked || !!group.deadlineAt}
      onClick={() => send({ type: 'groupChoiceClock', id: group.id, value: live.state.clockNow + 10000 })}>
      {group.deadlineAt ? '请保持指向' : '开始倒数'}</button>
      : <button className="button button--primary button--wide" disabled={blocked || !ready} onClick={() => void commit()}>
        {summary ? '确认 · ' + summary : '确认结果'}{missing > 0 && '，未答 ' + missing + ' 人'}</button>}>
    {counting ? <div className="action-shell__waiting" role="status">{group.deadlineAt ? remaining + ' 秒' : '10 秒'}</div>
      : <div className="game-stack group-choice">
        {choosingSide && <RoundOptions label="记录哪一方" options={decision.options!} selected={side} disabled={blocked}
          onChange={next => {
            setMarkMissing(false);
            if (side) setAnswers(Object.fromEntries(entries.map(row => [row.q.id, row.value!])));
            setSide(next);
          }} />}
        {group.shareDrafts && <RoundOptions label="选择方式" options={[{id:'all',label:'全体同意'},{id:'each',label:'分别记录'}]}
          selected={unanimous ? 'all' : 'each'} disabled={blocked} onChange={id => setUnanimous(id === 'all')} />}
        {byTarget && picker(decision.candidates, target, setTarget, '选择被指认者')}
        {group.shareDrafts && unanimous
          ? picker(decision.candidates.filter(n => questions.every(q => q.candidates.includes(n))), common, setCommon, '选择照看者')
          : choosingSide || byTarget ? <>
            <div className="button-row">{entries.map(({ q, owner, value }) => {
              const selected = markMissing ? value === null : !!value && value === (byTarget ? target : side);
              const result = value === null ? '未答' : byTarget ? value ? '→ ' + value + '号' : ''
                : q.options?.find(o => o.id === value)?.label;
              return <button key={q.id} type="button" className={'button ' + (selected ? 'button--primary' : 'button--secondary')}
                disabled={blocked || (byTarget ? !q.candidates.includes(Number(target)) : !side)}
                aria-pressed={selected} onClick={() => {
                  if (markMissing) pick(q.id, selected ? side : null);
                  else if (byTarget) pick(q.id, selected ? null : target);
                  else pick(q.id, selected ? q.options!.find(o => o.id !== side)!.id : side);
                }}>
                {name(owner)} {result}</button>;
            })}</div>
            <button type="button" className="button button--ghost" disabled={blocked || (choosingSide && !side)}
              onClick={() => {
                if (byTarget) setAnswers(Object.fromEntries(entries.map(({ q, value }) => [q.id, value ?? null])));
                else setMarkMissing(!markMissing);
              }}>{byTarget ? '其余玩家未指认' : markMissing ? '完成标记' : '标记未答者'}</button>
          </> : entries.map(({ q, owner, value }) => <div key={q.id} className="game-stack">
            <strong>{name(owner)}</strong>
            {q.type === 'chooseOption'
              ? <RoundOptions label={name(owner)} options={q.options!} selected={value ?? undefined} disabled={blocked} onChange={v => pick(q.id, v)} />
              : picker(q.candidates, value ?? '', v => pick(q.id, v), '选择玩家')}
          </div>)}
      </div>}
  </ActionFrame>;
}
