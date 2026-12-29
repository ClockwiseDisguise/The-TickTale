import { amnesiacFeedback, isGuessFeedback } from '@ticktale/characters/reference';
import type { GameInformation } from '@ticktale/core';
import { BookOpen, MessageSquareText } from 'lucide-react';
import { ROLES } from '../../../shared/roles/catalog';
import { journalRoleName } from '../journal/journalRendering';
import './amnesiac.css';
export { guessFeedbackType, isGuessFeedback } from '@ticktale/characters/reference';

type Feedback = Extract<GameInformation, { type: 'amnesiacFeedback' }>;

function FeedbackOptions({ label, values, selected, disabled, onChange }: {
  label: string; values: GameInformation[]; selected?: GameInformation; disabled: boolean; onChange(key: string): void;
}) {
  const choices = values.filter(isGuessFeedback);
  return <section className="amnesiac-options" aria-label={label}>
    <strong>{label}</strong>
    <div>
      {/* Keep both scales aligned. Only a server-supplied answer can be selected. */}
      {Object.entries(amnesiacFeedback).map(([level, copy]) => {
        const choice = choices.find(value => value.feedback === level);
        const active = !!choice && choice === selected;
        return <button type="button" key={level} disabled={disabled || !choice}
          aria-pressed={active} title={copy.description}
          onClick={() => choice && !active && onChange(JSON.stringify(choice))}>{copy.label}</button>;
      })}
    </div>
  </section>;
}

/** Only the storyteller gets the assigned ability alongside the player's guess. */
export function GuessRuling({ references, messages, evidence, reference, message, split, disabled, setReference, setMessage }: {
  references: GameInformation[]; messages: GameInformation[]; evidence: Record<string, unknown>;
  reference?: GameInformation; message?: GameInformation; split: boolean; disabled: boolean;
  setReference(key: string): void; setMessage(key: string): void;
}) {
  const guess = references[0];
  if (guess?.type !== 'amnesiacFeedback') return null;
  const guessedRole = ROLES.find(role => role.name === guess.question);
  return <div className="amnesiac-ruling">
    <div className="amnesiac-comparison">
      <div>
        <strong><MessageSquareText size={15} aria-hidden="true" />玩家猜测{guessedRole && ' · ' + guessedRole.name}</strong>
        <p>{guessedRole?.text ?? guess.question}</p>
      </div>
      {typeof evidence.amnesiacRole === 'string' && <div>
        <strong><BookOpen size={15} aria-hidden="true" />实际能力 · {journalRoleName(evidence.amnesiacRole)}</strong>
        {typeof evidence.amnesiacAbility === 'string' && <p>{evidence.amnesiacAbility}</p>}
      </div>}
    </div>
    <FeedbackOptions label={split ? '实际接近程度' : '猜测反馈'} disabled={disabled}
      values={references} selected={reference} onChange={key => { setReference(key); setMessage(''); }} />
    {split && <FeedbackOptions label="给失忆者的反馈" disabled={disabled || !reference}
      values={messages} selected={message} onChange={setMessage} />}
  </div>;
}

export function GuessResult({ message, held }: { message: Feedback; held?: boolean }) {
  const { label, description } = amnesiacFeedback[message.feedback];
  return held ? <>
    <span>您的能力猜测</span><span className="held-quote">{message.question}</span>
    <strong className="held-conclusion">{label}</strong>
    <span>{description}</span>
  </> : <section className="amnesiac-result" aria-label="猜测反馈">
    <strong>{label}</strong>
    <p>{description}</p>
  </section>;
}
