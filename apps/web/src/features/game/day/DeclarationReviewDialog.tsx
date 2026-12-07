import { playerName } from '../text/playerName';
import { useEffect, useState, type ReactNode } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import { isStoryteller, remoteWriteBlocked, type Command, type NightAction, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { CharacterToken } from '../selection/SelectionTokens';
import { declarationOwner } from './useDeclarationReview';
import { ActionCard } from '../night/ActionCard';
import type { BeginSelection } from '../selection/types';
import './public-declaration.css';

type Props = {
  snapshot: RoomSnapshot;
  review?: RoomSnapshot['pendingDeclarationReview'];
  outcome?: RoomSnapshot['declarationReviewResult'];
  send: SendCommand;
  error?: string;
  onAdjudicate?(): void;
  onContinue(): void;
  processingAction?: NightAction;
  begin?: BeginSelection;
  picker?: ReactNode;
  now?: number;
};

export function DeclarationReviewDialog({ snapshot, review, outcome, send, error, onContinue, onAdjudicate, processingAction, begin, picker, now = Date.now() }: Props) {
  const host = isStoryteller(snapshot);
  const details = host ? snapshot.declarationReviewDetails : undefined;
  const plan = details?.registrationPlan;
  const planKey = plan ? `${plan.id}:${plan.revision}:${plan.authorityRevision}` : '';
  const [draft, setDraft] = useState<{ key: string; picks: Record<string, number> }>({key:planKey,picks:{}});
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => { setSubmitted(false); }, [planKey, review?.id]);
  useEffect(() => { if (error || snapshot.network.error) setSubmitted(false); }, [error, snapshot.network.error]);
  useEffect(() => { setSubmitted(false); }, [snapshot.network.commandFailure]);
  useEffect(() => { if (snapshot.network.connection === 'connected') setSubmitted(false); }, [snapshot.network.connection]);
  const seatName = (number: number) => playerName(number, snapshot.seats.find(seat => seat.number === number)?.name);
  const claim = review?.claim;
  const blocked = submitted || remoteWriteBlocked(snapshot);
  const preparing = details?.stage === 'preparing';
  const settling = details?.stage === 'settling';
  const sameIdentity = (a: {seat:number;role:string;team:string;alignment:string}, b: {seat:number;role:string;team:string;alignment:string}) => a.seat === b.seat && a.role === b.role && a.team === b.team && a.alignment === b.alignment;
  const choices = plan?.queries.map(query => {
    const index = draft.key === planKey ? draft.picks[query.id] : undefined;
    const identity = index === undefined ? query.candidates.find(candidate => sameIdentity(candidate,query.actual)) : query.candidates[index];
    return {queryId:query.id,identity};
  });
  const registration: Command['registration'] = plan && choices?.every(choice => !!choice.identity) ? {
    planId:plan.id,revision:plan.revision,authorityRevision:plan.authorityRevision,
    choices:choices.map(choice => ({queryId:choice.queryId,identity:choice.identity!})),
  } : undefined;
  function answer(allow: boolean) {
    if (!review || blocked || settling || allow && (preparing || !!plan && !registration)) return;
    setSubmitted(true);
    if (!send({ type: 'reviewDeclaration', id: review.id, actorId: String(review.actor), value: review.day, yes: allow, ...(allow && registration ? {registration} : {}) })) setSubmitted(false);
  }
  return <Modal title="处理公开声明" dismissible={false} onClose={() => {}}
    footer={outcome ? !outcome.allowed && <button type="button" className="button button--primary" onClick={onContinue}>继续</button>
      : host && review && !settling ? <><button type="button" className="button button--secondary" disabled={blocked} onClick={() => answer(false)}>驳回</button>
        <button type="button" className="button button--primary" disabled={blocked || preparing || !!plan && !registration} onClick={() => answer(true)}>公开并公布结果</button></> : undefined}>
    <div className="public-declaration">
      {review && <div className="public-declaration__summary">
        <p><strong>{declarationOwner(snapshot, review.actor) ? '你' : seatName(review.actor)}</strong>提交了公开声明。</p>
        {claim?.type === 'slayer' ? <><div className="public-declaration__role"><CharacterToken roleId="Slayer" /><strong>猎手</strong></div><p>声明对 <strong>{seatName(claim.target)}</strong> 使用猎手能力。</p></>
          : claim?.type === 'moonchild' ? <><div className="public-declaration__role"><CharacterToken roleId="Moonchild" /><strong>月之子</strong></div><p>公开选择 <strong>{seatName(claim.target)}</strong>。</p></>
          : claim?.type === 'statement' ? <p className="game-callout public-declaration__text">{claim.text}</p>
          : claim?.type === 'roleGuess' ? <div>{claim.guesses.map((guess, index) => <p key={index}>{seatName(Number(guess.target))}：{snapshot.roles.find(role => role.id === guess.role)?.name ?? guess.role}</p>)}</div>
          : claim?.type === 'teamGuess' ? <div>{claim.guesses.map((guess,index)=><p key={index}>{seatName(Number(guess.target))}：{guess.team === 'demon' ? '恶魔' : '爪牙'}</p>)}</div>
          : claim?.type === 'custom' ? (() => {
              const klutzSeat = claim.tag === 'klutz' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0 ? Number(claim.text) : undefined;
              if (klutzSeat !== undefined) return <><div className="public-declaration__role"><CharacterToken roleId="Klutz" /><strong>呆瓜</strong></div><p>公开选择 <strong>{seatName(klutzSeat)}</strong>。</p></>;
              if (claim.tag === 'gossip' && claim.text) return <><div className="public-declaration__role"><CharacterToken roleId="Gossip" /><strong>造谣者</strong></div><p className="game-callout public-declaration__text">{claim.text}</p></>;
              return <p className="game-callout public-declaration__text">{claim.tag}{claim.text ? `：${claim.text}` : ''}</p>;
            })() : null}
      </div>}
      {details && !settling && <div className="game-callout public-declaration__eligibility"><p>真实角色：{snapshot.roles.find(role => role.id === details.actualRole)?.name ?? details.actualRole}</p><p>{details.alive ? '存活' : '已死亡'} · {details.drunk ? '醉酒' : '未醉酒'} · {details.poisoned ? '中毒' : '未中毒'}{details.remaining !== undefined && ` · 剩余 ${details.remaining} 次`}</p>{details.eligible !== undefined && <p>{details.eligible ? '当前符合能力使用条件。' : '当前不符合能力使用条件；仍可批准该公开声明。'}</p>}</div>}
      {host && plan && !settling && <div className="public-declaration__registration"><p>本次登记依据仅说书人可见，随最终批准一并提交。</p>{plan.queries.map(query => <fieldset key={query.id} className="action-radio-list"><legend>{seatName(query.targetSeat)} · {query.reading === 'alignment' ? '阵营登记' : query.reading === 'team' ? '队伍登记' : '角色登记'}</legend>{query.candidates.map((identity,index) => <label key={index}><input type="radio" name={`${review?.id}:${query.id}`} disabled={blocked || preparing} checked={!!choices?.some(choice => choice.queryId === query.id && choice.identity && sameIdentity(choice.identity,identity))} onChange={() => setDraft(current => ({key:planKey,picks:{...(current.key === planKey ? current.picks : {}),[query.id]:index}}))} /><span>{query.reading === 'team' ? ({ townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇' }[identity.team] ?? identity.team) : query.reading === 'role' ? `${snapshot.roles.find(role => role.id === identity.role)?.name ?? identity.role} · ${identity.alignment === 'good' ? '善良' : '邪恶'}` : identity.alignment === 'good' ? '善良' : '邪恶'}</span></label>)}</fieldset>)}</div>}
      {settling && host && processingAction && begin && <><ActionCard key={processingAction.id} action={processingAction} snapshot={snapshot} host send={send} begin={begin} now={now} />{picker && <div className="public-declaration__picker game-box--selecting">{picker}</div>}</>}
      <p role="status" className={outcome ? 'game-callout' : 'muted'}>{outcome
        ? outcome.allowed ? '声明正在处理。' : '说书人已驳回该声明，不会向其他玩家公开。'
        : host ? settling ? '正在结算本次声明。' : preparing ? '正在准备本次声明的登记选项…' : submitted ? '已提交处理结果，请稍候。' : '批准后将私下处理相关能力，再统一公开结果。' : '声明已提交，等待处理。'}</p>
      {!host && review && onAdjudicate && <button type="button" className="button button--secondary" onClick={onAdjudicate}>前往说书人确认</button>}
      {host && snapshot.storytellerControl?.mode === 'automated' && <button type="button" className="button button--secondary" disabled={remoteWriteBlocked(snapshot)} onClick={() => send({type:'control',yes:false})}>切换人工处理</button>}
      {snapshot.network.connection !== 'connected' && <p role="status">连接中断，正在重连。恢复后同步处理结果。</p>}
      {(error || snapshot.network.error) && <p role="alert">{error || snapshot.network.error}</p>}
    </div>
  </Modal>;
}
