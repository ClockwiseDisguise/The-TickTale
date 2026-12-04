import { playerName } from '../text/playerName';
import { useEffect, useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import { isStoryteller, remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { CharacterToken } from '../selection/SelectionTokens';
import { declarationOwner } from './useDeclarationReview';
import './public-declaration.css';

type Props = {
  snapshot: RoomSnapshot;
  review?: RoomSnapshot['pendingDeclarationReview'];
  outcome?: RoomSnapshot['declarationReviewResult'];
  send: SendCommand;
  error?: string;
  onAdjudicate?(): void;
  onContinue(): void;
};

export function DeclarationReviewDialog({ snapshot, review, outcome, send, error, onContinue, onAdjudicate }: Props) {
  const host = isStoryteller(snapshot);
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => { if (error || snapshot.network.error) setSubmitted(false); }, [error, snapshot.network.error]);
  useEffect(() => { setSubmitted(false); }, [snapshot.network.commandFailure]);
  useEffect(() => { if (snapshot.network.connection === 'connected') setSubmitted(false); }, [snapshot.network.connection]);
  const seatName = (number: number) => playerName(number, snapshot.seats.find(seat => seat.number === number)?.name);
  const claim = review?.claim;
  const blocked = submitted || remoteWriteBlocked(snapshot);
  function answer(allow: boolean) {
    if (!review || blocked) return;
    setSubmitted(true);
    if (!send({ type: 'reviewDeclaration', id: review.id, actorId: String(review.actor), value: review.day, yes: allow })) setSubmitted(false);
  }
  return <Modal title="处理公开声明" dismissible={false} onClose={() => {}}
    footer={outcome ? <button type="button" className="button button--primary" onClick={onContinue}>继续</button>
      : host && review ? <><button type="button" className="button button--secondary" disabled={blocked} onClick={() => answer(false)}>驳回</button>
        <button type="button" className="button button--primary" disabled={blocked} onClick={() => answer(true)}>公开</button></> : undefined}>
    <div className="public-declaration">
      {review && <div className="public-declaration__summary">
        <p><strong>{declarationOwner(snapshot, review.actor) ? '你' : seatName(review.actor)}</strong>提交了公开声明。</p>
        {claim?.type === 'slayer' ? <><div className="public-declaration__role"><CharacterToken roleId="Slayer" /><strong>猎手</strong></div><p>声明对 <strong>{seatName(claim.target)}</strong> 使用猎手能力。</p></>
          : claim?.type === 'moonchild' ? <><div className="public-declaration__role"><CharacterToken roleId="Moonchild" /><strong>月之子</strong></div><p>公开选择 <strong>{seatName(claim.target)}</strong>。</p></>
          : claim?.type === 'statement' ? <p className="game-callout public-declaration__text">{claim.text}</p>
          : claim?.type === 'roleGuess' ? <div>{claim.guesses.map((guess, index) => <p key={index}>{seatName(Number(guess.target))}：{snapshot.roles.find(role => role.id === guess.role)?.name ?? guess.role}</p>)}</div>
          : claim?.type === 'custom' ? (() => {
              const klutzSeat = claim.tag === 'klutz' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0 ? Number(claim.text) : undefined;
              if (klutzSeat !== undefined) return <><div className="public-declaration__role"><CharacterToken roleId="Klutz" /><strong>呆瓜</strong></div><p>公开选择 <strong>{seatName(klutzSeat)}</strong>。</p></>;
              if (claim.tag === 'gossip' && claim.text) return <><div className="public-declaration__role"><CharacterToken roleId="Gossip" /><strong>造谣者</strong></div><p className="game-callout public-declaration__text">{claim.text}</p></>;
              return <p className="game-callout public-declaration__text">{claim.tag}{claim.text ? `：${claim.text}` : ''}</p>;
            })() : null}
      </div>}
      <p role="status" className={outcome ? 'game-callout' : 'muted'}>{outcome
        ? outcome.allowed ? '说书人已通过该声明，现向全体公开。' : '说书人已驳回该声明，不会向其他玩家公开。'
        : host ? submitted ? '已提交处理结果，请稍候。' : '选择「公开」后将向全体玩家展示。' : '等待说书人确认，通过后将向全体公开。'}</p>
      {!host && review && onAdjudicate && <button type="button" className="button button--secondary" onClick={onAdjudicate}>前往说书人确认</button>}
      {snapshot.network.connection !== 'connected' && <p role="status">连接中断，正在重连。恢复后同步处理结果。</p>}
      {(error || snapshot.network.error) && <p role="alert">{error || snapshot.network.error}</p>}
    </div>
  </Modal>;
}
