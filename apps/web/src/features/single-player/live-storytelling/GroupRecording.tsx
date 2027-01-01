import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { useLive, type LiveControls } from './context';
import { ActionFrame } from '../../game/night/ActionFrame';
import { RoundOptions } from '../../game/night/RoundOptions';
import type { SelectionActionProps } from '../../game/night/SelectionAction';
import { DaySeats } from '../../game/day/DaySeats';
import { PlayerSelection } from '../../game/selection/SelectionChoices';
import { remoteWriteBlocked } from '../../game/model';
import { playerName } from '../../game/text/playerName';
import { useRoomTime } from '../../game/roomTime';
import { notify } from '../../../shared/ui/useToast';

type Picks = Record<string, string | null>;

export function GroupRecording({ action, snapshot, begin, now, send }: SelectionActionProps) {
  const { t } = useCopy();
  const live = useLive()!;
  const decision = action.decision!;
  const group = decision.group!;
  const questions = live.state.snapshot.game?.decisions.filter(q => q.group?.id === group.id) ?? [];
  const [answers, setAnswers] = useState<Picks>({});
  const [hostCommitted, setHostCommitted] = useState(false);
  const [markMissing, setMarkMissing] = useState(false);
  const [unanimous, setUnanimous] = useState(true);
  const [target, setTarget] = useState('');
  const [common, setCommon] = useState('');
  const blocked = live.busy || remoteWriteBlocked(snapshot);
  const remaining = useRoomTime(now, time => Math.max(0, Math.ceil(((group.deadlineAt ?? 0) - time) / 1000)));
  const timed = !!group.mutableUntilDeadline;
  const options = decision.options ?? [];
  const binary = group.visibility === 'public' && decision.type === 'chooseOption' && options.length === 2;
  const roster = binary && options.some(o => o.id === 'attend') ? { yes: 'attend', no: 'skipShow', verb: '报名' }
    : binary && options.some(o => o.id === 'join') ? { yes: 'join', no: 'decline', verb: '加入' } : undefined;
  const duel = group.visibility === 'sealed' && options.some(o => o.id === 'rock');
  const hostFist = duel && questions.find(q => q.ownerSeat === 0);
  const relay = group.visibility === 'public' && !timed && decision.type === 'choosePlayer'
    && questions.length === 1 && (decision.choiceContext ?? action.choiceContext) === '暴乱提名';
  const byTarget = timed && decision.type === 'choosePlayer';
  const name = (n: number) => n ? playerName(n, snapshot.seats.find(s => s.number === n)?.name) : t('说书人');
  const entries = questions.map(q => {
    const owner = q.ownerSeat ?? 0;
    let value = answers[q.id];
    if (group.shareDrafts && unanimous) value = common || undefined;
    if (roster && value === undefined) value = roster.no;
    return { q, owner, value };
  });
  const ready = entries.length > 0 && entries.every(({ value, q }) => value === null ? group.visibility === 'public'
    : q.type === 'choosePlayer' ? q.candidates.includes(Number(value)) : q.options?.some(o => o.id === value));
  const pick = (id: string, value: string | null) => setAnswers(old => ({ ...old, [id]: value }));
  const picker = (eligible: number[], value: string, update: (value: string) => void, title: string) =>
    <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible.map(n => seat(n)?.id ?? String(n))} selected={value ? [seat(Number(value))?.id ?? value] : []}
      count={1} min={1} label={title} title={title} decisionId={action.id} disabled={blocked}
      onChange={ids => update(String(snapshot.seats.find(s => s.id === ids[0])?.number ?? ''))} />;
  async function commit() {
    if (!ready || blocked || live.isShielded() || (hostFist && !hostCommitted)) return;
    const rows: Parameters<LiveControls['group']>[0] = entries.map(({ q, value }) => ({
      decisionId: q.id, answer: value == null ? null : q.type === 'choosePlayer' ? [Number(value)] : value,
    }));
    try { await live.group(rows); }
    catch (error) { notify(error instanceof Error ? error.message : '提交失败，请核对剩余选择。', 'error'); }
  }
  const counting = timed && (!group.deadlineAt || remaining > 0);
  const missing = entries.filter(row => row.value === null);
  const prompt = counting ? group.deadlineAt ? '请让玩家在倒数结束前保持指向。' : '请玩家指向一名存活玩家，倒数结束前可改指。'
    : byTarget ? '先选被指认者，再点选指向他的玩家。'
    : roster ? `点选${roster.verb}的玩家，其余视为不${roster.verb}。死者也可${roster.verb}。`
    : relay ? `请记录${entries[0]!.owner}号的提名。3 秒内未提名则由说书人代提名。`
    : hostFist ? hostCommitted ? '说书人已锁定出拳，请记录对方的选择。' : '先锁定说书人的出拳，再记录对方的选择。'
    : duel ? '双方同时出拳，分别记录结果。' : decision.prompt;
  const source = 'queue' in snapshot && action.actionId ? snapshot.queue.find(item =>
    item.actionId === action.actionId && !item.parallelChoiceId && item.actorId && item.roleId) : undefined;
  // A parallel question belongs to the originating action, not the first respondent.
  const declaration = snapshot.declarationReviewDetails;
  const initiator = roster && declaration?.stage === 'settling'
    ? snapshot.seats.find(s => s.number === declaration.actor) : undefined;
  const header = { ...action, actorId: initiator?.id ?? source?.actorId ?? '', roleId: source?.roleId ?? action.roleId };
  const seat = (owner: number) => snapshot.seats.find(s => s.number === owner);
  const seats = entries.flatMap(row => seat(row.owner) ?? []);
  const selected = (value: string | null) => entries.flatMap(row => row.value === value ? seat(row.owner)?.id ?? [] : []);
  const picked = roster ? selected(roster.yes) : [];
  const unrecorded = entries.filter(row => row.value === undefined).length;
  const label = roster ? picked.length ? `确认${roster.verb}（${picked.length}人）` : `确认无人${roster.verb}`
    : relay ? entries[0]?.value === null ? '确认超时，交给说书人' : '记录提名'
    : duel ? '确认猜拳结果'
    : byTarget && unrecorded ? `还有 ${unrecorded} 人待记录` : '确认结果';
  return <ActionFrame action={header} snapshot={snapshot} now={now} description={prompt} allowHostInspect className={roster ? 'day-roster' : ''}
    eventTitle={source || initiator ? undefined : action.choiceContext ?? decision.choiceContext ?? '全体选择'}
    footer={counting ? <button className="button button--primary button--wide" disabled={blocked || !!group.deadlineAt}
      onClick={() => send({ type: 'groupChoiceClock', id: group.id, value: live.state.clockNow + 10000 })}>
      {group.deadlineAt ? '请保持指向' : '开始倒数'}</button>
      : hostFist && !hostCommitted
        ? <button className="button button--primary button--wide" disabled={blocked || !answers[hostFist.id]}
            onClick={() => setHostCommitted(true)}>锁定说书人出拳</button>
        : <button className="button button--primary button--wide" disabled={blocked || !ready} onClick={() => void commit()}>{label}</button>}>
    {counting ? <div className="action-shell__waiting" role="status">{group.deadlineAt ? remaining + ' 秒' : '10 秒'}</div>
      : roster ? <>
        <DaySeats label={'选择' + roster.verb + '玩家'} seats={seats} selected={picked} disabled={blocked} missing={selected(null)}
          onPick={id => {
            const row = entries.find(item => seat(item.owner)?.id === id)!;
            pick(row.q.id, markMissing ? row.value === null ? roster.no : null : row.value === roster.yes ? roster.no : roster.yes);
          }} />
        <div className="day-roster-tools">
          <span role="status">未答 {missing.length} {t('人')}</span>
          <button type="button" className="button button--ghost" disabled={blocked} aria-pressed={markMissing}
            onClick={() => setMarkMissing(!markMissing)}>{markMissing ? '完成标记' : '标记未答'}</button>
        </div>
      </> : relay ? <>
        <DaySeats label="选择下一位被提名者" seats={snapshot.seats.filter(s => decision.candidates.includes(s.number))}
          single selected={snapshot.seats.filter(s => String(s.number) === entries[0]?.value).map(s => s.id)}
          disabled={blocked} onPick={id => pick(entries[0]!.q.id, String(snapshot.seats.find(s => s.id === id)!.number))} />
        <button type="button" disabled={blocked} className="button button--ghost" aria-pressed={entries[0]?.value === null}
          onClick={() => pick(entries[0]!.q.id, null)}>未及时提名</button>
      </> : <div className="game-stack group-choice">
        {group.shareDrafts && <RoundOptions label="选择方式" options={[{id:'all',label:'全体同意'},{id:'each',label:'分别记录'}]}
          selected={unanimous ? 'all' : 'each'} disabled={blocked} onChange={id => setUnanimous(id === 'all')} />}
        {byTarget && <DaySeats seats={snapshot.seats.filter(s => decision.candidates.includes(s.number))}
          label="选择被指认者" single selected={snapshot.seats.filter(s => String(s.number) === target).map(s => s.id)}
          disabled={blocked} onPick={id => setTarget(String(snapshot.seats.find(s => s.id === id)!.number))} />}
        {group.shareDrafts && unanimous
          ? picker(decision.candidates.filter(n => questions.every(q => q.candidates.includes(n))), common, setCommon, '选择照看者')
          : byTarget ? <>
            <div className="button-row">{entries.map(({ q, owner, value }) => {
              const selected = !!target && value === target;
              return <button key={q.id} type="button" className={'button ' + (selected ? 'button--primary' : 'button--secondary')}
                disabled={blocked || !q.candidates.includes(Number(target))}
                aria-pressed={selected} onClick={() => pick(q.id, selected ? null : target)}>
                {name(owner)} {value === null ? '未答' : value ? '→ ' + value + '号' : ''}</button>;
            })}</div>
            <button type="button" className="button button--ghost" disabled={blocked || !unrecorded}
              onClick={() => setAnswers(Object.fromEntries(entries.map(({ q, value }) => [q.id, value ?? null])))}>
              其余玩家未指认</button>
          </> : entries.filter(({ owner }) => !hostFist || (owner === 0) !== hostCommitted).map(({ q, owner, value }) =>
          <div key={q.id} className="game-stack">
            <strong>{name(owner)}</strong>
            {q.type === 'chooseOption'
              ? <RoundOptions label={name(owner)} options={q.options!} selected={value ?? undefined} disabled={blocked} onChange={v => pick(q.id, v)} />
              : picker(q.candidates, value ?? '', v => pick(q.id, v), '选择玩家')}
          </div>)}
      </div>}
  </ActionFrame>;
}
