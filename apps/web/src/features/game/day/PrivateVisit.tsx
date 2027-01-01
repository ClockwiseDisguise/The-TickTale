import { useCopy } from '../../../shared/i18n';
import { useEffect } from 'react';
import { Check } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { DayForm, dayFormKey, useDayField, type DayRecording } from './DayForm';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { NightInformation } from '../night/types';
import { ChoiceResultCard } from '../night/NightInformation';
import type { PanelProps } from '../panels/types';
import { amnesiacGuess } from '../amnesiac/Guess';
import { privateVisitInputs } from './dayCommand';
import { PlayerSelection } from '../selection/SelectionChoices';
import { RoleName } from '../text/GameText';
import { useDaySubmission } from './useDaySubmission';
import './public-declaration.css';

const visits = {
  Xizi: {
    key:'xiziDeath',receipt:null,submit:'私下请求死亡',
    prompt:'剧本包含戏子。你可请求今晚死亡。多名同角色玩家需要共同确认。此入口不表示戏子在场。',summary:'已私下请求今晚死亡',
  },
  Artist: {
    key: 'artist', receipt: 'artistAnswer', submit: '向说书人提问',
    prompt: '你想问说书人哪个是非问题？', summary: '你的问题',
  },
  Amnesiac: amnesiacGuess,
  Puzzlemaster: {
    key: 'puzzlemaster', receipt: 'puzzlemasterDemon', submit: '提交醉酒猜测',
    prompt: '你猜谁因你而醉酒？', summary: '你猜测的玩家',
  },
  Shusheng: {
    key: 'shusheng', receipt: null, submit: '提交书生猜测',
    prompt: '你猜谁是书生？可以猜已死亡的玩家。所有恶魔共用一次机会，猜对后当晚可额外选择一名玩家使其死亡。', summary: '你猜测的书生',
  },
  Savant: {
    key: 'savant', receipt: 'savantStatements', submit: '私访说书人', daily: true, completed: '今天已收到两条消息',
    prompt: '今天想听说书人的两条消息吗？', summary: '今天的两条消息',
  },
  Fisherman: {
    key: 'fisherman', receipt: 'fishermanAdvice', submit: '请求建议',
    prompt: '向说书人请教一条能帮助你所在阵营获胜的建议。', summary: '给你所在阵营的建议',
  },
} as const;

const recordingPrompt = {
  Amnesiac: amnesiacGuess.recordingPrompt,
  Xizi:'记录该玩家私下请求今晚死亡。',
  Artist: '记录玩家提出的是非问题。', Puzzlemaster: '选择玩家猜测的醉酒对象。',
  Shusheng: '选择恶魔猜测的书生，可以选择已死亡的玩家。',
  Savant: '记录博学者今天的私访。', Fisherman: '记录渔夫请求建议。',
};

export type PrivateVisitKind = keyof typeof visits;
type Visit = { type: 'privateVisit'; key: typeof visits[PrivateVisitKind]['key']; text?: string; id?: string; intentId: string };
type Props = Pick<PanelProps, 'snapshot' | 'send'> & { begin?: PanelProps['begin']; kind?: PrivateVisitKind };

export function isPrivateVisit(kind?: string): kind is PrivateVisitKind {
  return !!kind && Object.hasOwn(visits, kind);
}

function readVisit(value: unknown, key: Visit['key']): Visit | undefined {
  if (!value || typeof value !== 'object' || !('type' in value) || value.type !== 'privateVisit'
    || !('key' in value) || value.key !== key || !('intentId' in value) || typeof value.intentId !== 'string') return;
  const visit: Visit = { type: 'privateVisit', key, intentId: value.intentId };
  if (privateVisitInputs[key] === 'question') {
    if (!('text' in value) || typeof value.text !== 'string' || !value.text.trim()) return;
    visit.text = value.text;
  }
  if (privateVisitInputs[key] === 'seat') {
    if (!('id' in value) || typeof value.id !== 'string' || !value.id) return;
    visit.id = value.id;
  }
  return visit;
}

export function visitCompleted(snapshot: Props['snapshot'], role: PrivateVisitKind): boolean {
  const copy = visits[role];
  const meta = snapshot.dayAbilities?.find(item => item.role === copy.key);
  const seat = snapshot.seats.find(item => item.id === snapshot.selfSeatId);
  // A renewed ability overrides receipts from earlier lifetimes. Older snapshots can
  // contain the authorized card before (or without) its journal page.
  if (meta) return meta.remaining <= 0 || !!meta.usedToday;
  if (role === 'Shusheng' || role === 'Xizi') return true;
  const daily = 'daily' in copy && copy.daily;
  const delivered = (info?: NightInformation) =>
    info?.messageType === copy.receipt && (!daily || info.round === snapshot.round);
  return delivered(snapshot.myAction?.information)
    || !!snapshot.nightInformation?.some(delivered)
    || !!snapshot.actionHistory?.some(action => delivered(action.information))
    || snapshot.journal.some(({ day, event }) =>
      event.type === 'information.received' && event.recipientSeat === seat?.number && event.actualMessage.type === copy.receipt
      && (!daily || day === snapshot.round));
}

export function visitWindow(snapshot: RoomSnapshot, role: PrivateVisitKind) {
  return snapshot.phase === 'day' && (role === 'Xizi' || ['chat', 'nominations', 'execution', 'complete'].includes(snapshot.dayStage));
}

export function PrivateVisit({ snapshot, send, begin, kind }: Props) {
  const role = kind ?? snapshot.myRole?.abilityRoleId ?? snapshot.myRole?.roleId;
  const seat = snapshot.seats.find(item => item.id === snapshot.selfSeatId);
  if (snapshot.viewer !== 'player' || snapshot.phase !== 'day' || !seat || (!seat.alive && role !== 'Xizi') || !isPrivateVisit(role)) return null;
  const copy = visits[role];
  const meta = snapshot.dayAbilities?.find(item => item.role === copy.key);
  if (role === 'Shusheng' && meta?.guessRole !== 'shusheng') return null;
  if (role === 'Xizi' && !meta) return null;
  const used = visitCompleted(snapshot, role);
  const storageKey = `private-visit:${snapshot.gameId ?? snapshot.startedAt}:${seat.id}:${snapshot.round}:${meta?.epoch ?? 'initial'}`;
  const available = visitWindow(snapshot, role);
  return <VisitForm key={`${storageKey}:${copy.key}`} storageKey={storageKey} snapshot={snapshot} send={send} begin={begin}
    kind={role} used={used} available={available} />;
}

function VisitForm({ snapshot, send, begin, kind, storageKey, used, available }: Props & {
  kind: PrivateVisitKind; storageKey: string; used: boolean; available: boolean;
}) {
  const copy = visits[kind];
  const submission = useDaySubmission(`${storageKey}:${copy.key}`, snapshot, raw => readVisit(raw, copy.key), storageKey);
  const visit = submission.payload;
  useEffect(() => {
    if (used && visit) submission.clear();
  }, [used, visit]);
  return <VisitFields snapshot={snapshot} begin={begin} kind={kind} used={used} available={available}
    visit={visit} failed={submission.failed} submitVisit={request => submission.submit(request, () => send(request))} />;
}

export function VisitFields({ snapshot, begin, kind, used, available = true, visit, failed, submitVisit, recording }: {
  snapshot: RoomSnapshot; begin?: PanelProps['begin']; kind: PrivateVisitKind; used?: boolean; available?: boolean;
  visit?: Visit; failed?: boolean; submitVisit(request: Visit): void; recording?: DayRecording;
}) {
  const { t } = useCopy();
  const form = dayFormKey(snapshot, kind);
  const [question, setQuestion] = useDayField(form + ':question', '');
  const [target, setTarget] = useDayField(form + ':target', '');
  const [last, setLast] = useDayField<Visit | undefined>(form + ':visit', undefined);
  const copy = visits[kind];
  const header = roleById(recording ? kind : snapshot.myRole?.roleId) ?? roleById(kind);
  const waiting = !available || (snapshot.resolving && (snapshot.dayStage === 'accepting' || snapshot.dayStage === 'vote'));
  const blocked = !!used || waiting || !!recording?.busy || snapshot.paused || remoteWriteBlocked(snapshot)
    || !!(snapshot.pendingDeclaration || snapshot.pendingDeclarationReview);
  const seated = snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id);
  const choosingPlayer = privateVisitInputs[copy.key] === 'seat';
  const targetLabel = kind === 'Shusheng' ? '猜测的书生' : '猜测的醉酒玩家';
  const needsText = privateVisitInputs[copy.key] === 'question';
  const ready = needsText ? !!question.trim() : !choosingPlayer || seated.includes(target);

  function submit() {
    if (blocked || (visit ? !failed : !ready)) return;
    const request: Visit = visit ?? {
      type: 'privateVisit', key: copy.key, intentId: crypto.randomUUID(),
      ...(needsText ? { text: question.trim() } : choosingPlayer ? { id: target } : {}),
    };
    if (recording) {
      if (last && last.text === request.text && last.id === request.id) request.intentId = last.intentId;
      setLast(request);
    }
    submitVisit(request);
  }

  const choice = used ? null : needsText
    ? visit ? <p className="public-declaration__text">{visit.text}</p>
      : 'Input' in copy ? <copy.Input snapshot={snapshot} question={question} setQuestion={setQuestion} disabled={blocked} />
      : <label className="game-field"><span>提问内容</span>
          <textarea rows={3} maxLength={4096} value={question} disabled={blocked} onChange={event => setQuestion(event.target.value)} />
        </label>
    : choosingPlayer && begin
      ? visit?.id ? <ChoiceResultCard seats={snapshot.seats} playerIds={[visit.id]} roleIds={[]} label={targetLabel} />
        : <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated} selected={target ? [target] : []}
            label={`选择${targetLabel}`} disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />
      : null;

  const status = used ? 'completed' in copy ? copy.completed : kind === 'Xizi' ? '已请求今晚死亡' : kind === 'Shusheng' ? '你已提交猜测' : '本局已使用这项能力'
    : visit && !failed ? kind === 'Xizi' ? '等待今晚处理' : kind === 'Shusheng' ? '正在记录猜测' : '等说书人回复'
    : waiting ? '请等这轮提名结束后再私访' : undefined;
  const prompt = recording ? recordingPrompt[kind] : <>
    {header?.id !== kind && kind !== 'Shusheng' && kind !== 'Xizi' && <span className="action-shell__ability-lead">{visit || used
      ? <><RoleName id={kind} />{t('私访')}{!used && ' · '}</> : <>你正在使用<RoleName id={kind} />的能力，</>}</span>}
    {!used && (visit ? copy.summary : copy.prompt)}
  </>;
  return <DayForm role={kind} headerRole={header?.id} recording={recording} prompt={prompt}
    timing={recording ? t('私访') : undefined}
    footer={status ? <p role="status" className="action-shell__status--muted">{status}</p>
      : <button type="button" className="button button--primary button--wide" data-selection-submit
          disabled={blocked || (!visit && !ready)} onClick={submit}>
          <Check size={16} />{recording ? '记录私访' : failed ? '重新提交' : copy.submit}
        </button>}>
    {choice}
  </DayForm>;
}
