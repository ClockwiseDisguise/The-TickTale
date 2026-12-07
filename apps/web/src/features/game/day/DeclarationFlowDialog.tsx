import type { CSSProperties, ReactNode } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { playerName } from '../text/playerName';
import { CharacterToken } from '../selection/SelectionTokens';
import { DeclarationReviewDialog } from './DeclarationReviewDialog';
import './public-declaration.css';
import { journalRoleId } from '../journal/journalRendering';
import { roleById } from '../../../shared/roles/catalog';
import type { BeginSelection } from '../selection/types';

/** Private review and server-published ceremony share one entry point. */
export function DeclarationFlowDialog({ snapshot, presentation, review, outcome, send, now, onContinue, onAdjudicate, processingAction, begin, picker }: {
  snapshot: RoomSnapshot; presentation?: RoomSnapshot['declarationPresentation']; review?: RoomSnapshot['pendingDeclarationReview'];
  outcome?: RoomSnapshot['declarationReviewResult']; send: SendCommand; now: number; onContinue(): void; onAdjudicate?(): void;
  processingAction?: NightAction; begin?: BeginSelection; picker?: ReactNode;
}) {
  if (!presentation) return <DeclarationReviewDialog snapshot={snapshot} review={review} outcome={outcome} send={send} onContinue={onContinue} onAdjudicate={onAdjudicate} processingAction={processingAction} begin={begin} picker={picker} now={now} />;
  const name = (seat: number) => playerName(seat, snapshot.seats.find(player => player.number === seat)?.name);
  const claim = presentation.claim;
  const roleId = claim.type === 'slayer' ? 'Slayer' : claim.type === 'moonchild' ? 'Moonchild' : claim.type === 'roleGuess' ? 'Juggler' : claim.type === 'statement' || claim.type === 'custom' && claim.tag === 'gossip' ? 'Gossip' : claim.type === 'custom' && claim.tag === 'klutz' ? 'Klutz' : claim.type === 'custom' && claim.tag === 'goblin' ? 'Goblin' : undefined;
  const progress = Math.max(0, Math.min(1, (now - presentation.startedAt) / (presentation.revealAt - presentation.startedAt)));
  return <Modal title="公开声明" dismissible={false} onClose={() => {}} footer={presentation.stage === 'revealed' && <button className="button button--primary" onClick={onContinue}>继续</button>}>
    <div className="public-declaration" data-publication-stage={presentation.stage}>
      <div className="public-declaration__summary"><p><strong>{name(presentation.actor)}</strong>的公开声明</p>{roleId && <CharacterToken roleId={roleId} />}
        {claim.type === 'slayer' || claim.type === 'moonchild' ? <p>{claim.type === 'slayer' ? '对' : '公开选择'} <strong>{name(claim.target)}</strong>{claim.type === 'slayer' ? ' 使用猎手能力。' : '。'}</p>
          : claim.type === 'statement' ? <p className="public-declaration__text">{claim.text}</p>
          : claim.type === 'teamGuess' ? <ol>{claim.guesses.map((guess, index) => <li key={index}>{typeof guess.target === 'number' && Number.isSafeInteger(guess.target) ? name(guess.target) : '玩家'}：{guess.team === 'demon' ? '恶魔' : '爪牙'}</li>)}</ol>
          : claim.type === 'roleGuess' ? <ol>{claim.guesses.map((guess, index) => <li key={index}>{typeof guess.target === 'number' && Number.isSafeInteger(guess.target) ? name(guess.target) : '玩家'}：{snapshot.roles.find(role => role.id === guess.role || role.icon === guess.role)?.name ?? roleById(journalRoleId(guess.role))?.name ?? '未知角色'}</li>)}</ol>
          : claim.type === 'custom' && claim.tag === 'klutz' && Number.isSafeInteger(Number(claim.text)) ? <p>公开选择 <strong>{name(Number(claim.text))}</strong>。</p>
          : claim.type === 'custom' ? <p className="public-declaration__text">{claim.text || (claim.tag === 'goblin' ? '我声明自己是哥布林。' : claim.tag)}</p> : null}
      </div>
      {presentation.stage === 'revealing' ? <div className="declaration-reveal" style={{ '--declaration-progress': progress } as CSSProperties}><span aria-hidden="true" /><p role="status">{now >= presentation.revealAt ? '正在同步结果…' : '正在揭示结果…'}</p></div>
        : <p className="game-callout" role="status">{presentation.resultText}</p>}
      {snapshot.network.connection !== 'connected' && <p role="status">连接中断，恢复后同步公开结果。</p>}
    </div>
  </Modal>;
}
