import type { ReactNode } from 'react';
import { Moon } from 'lucide-react';
import type { NightAction, RoomSnapshot } from '../model';
import { Clock } from '../panels/Clock';
import { playerName } from '../text/playerName';
import { nightActionName } from './actionNames';

/** Shared ownership, timing and feedback for role interaction cards. */
export function ActionFrame({ action, snapshot, now, title, description, notice, submitted = false, waiting, className = '', children }: {
  action: NightAction; snapshot: RoomSnapshot; now?: number; title?: string; description?: string;
  notice?: string; submitted?: boolean; waiting?: string; className?: string; children: ReactNode;
}) {
  const actor = snapshot.seats.find(seat => seat.id === action.actorId);
  const actorName = actor ? playerName(actor.number, actor.name) : '对应玩家';
  const storyteller = action.decision?.kind === 'storyteller';
  const delegated = action.status === 'delegated';
  const allowed = action.canAnswer !== false && action.decision?.canAnswer !== false;
  const pending = action.decision?.canAnswer !== false && (submitted || (action.canAnswer === false && action.decision?.canAnswer === true));
  const submittedText = action.decision && ['choosePlayer', 'chooseRole', 'bluffs'].includes(action.decision.type)
    ? '选择已提交，等待处理。' : action.decision?.type === 'pairInformation' ? '信息已提交，等待处理。' : '操作已提交，等待处理。';
  const ownership = storyteller ? `由说书人处理${actor ? ` · 对应玩家：${actorName}` : ''}`
    : delegated ? '行动已超时，当前由说书人托管选择。'
    : `由${snapshot.selfSeatId === action.actorId ? '你' : actorName}选择`;
  const waitingText = pending ? submittedText : delegated ? '行动已超时，由说书人托管选择。'
    : waiting ?? (storyteller ? '等待说书人处理…' : `等待${actorName}完成选择…`);
  return <section className={`action-card game-stack${delegated ? ' action-card--delegated' : ''}${className ? ` ${className}` : ''}`}>
    <div className="section-heading"><h3>{title ?? nightActionName(action)}</h3></div>
    <p className="action-card__ownership">{ownership}</p>
    {(description ?? action.decision?.prompt ?? action.trigger) && <p className="ability-description">{description ?? action.decision?.prompt ?? action.trigger}</p>}
    {action.deadline !== undefined && now !== undefined && <Clock deadline={action.deadline} now={now} paused={snapshot.paused} disconnected={snapshot.network.connection !== 'connected'} label="本次行动剩余" />}
    {(action.draftNotice || notice) && <p role="status">{action.draftNotice || notice}</p>}
    {allowed || (submitted && pending) ? <>{children}{submitted && <p role="status">{submittedText}</p>}</>
      : <div className="game-waiting"><Moon size={24} aria-hidden="true" /><p role="status">{waitingText}</p></div>}
  </section>;
}
