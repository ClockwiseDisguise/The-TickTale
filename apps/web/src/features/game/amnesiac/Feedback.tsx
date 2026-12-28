import { amnesiacFeedback } from '@ticktale/characters/reference';
import type { GameInformation } from '@ticktale/core';
import { journalRoleName } from '../journal/journalRendering';
import { InformationCard, OptionResult } from '../night/NightInformation';
import { RoundOptions } from '../night/RoundOptions';
export { guessFeedbackType, isGuessFeedback } from '@ticktale/characters/reference';

type Feedback = Extract<GameInformation, { type: 'amnesiacFeedback' }>;

export const rulingPrompt = '失忆者的猜测与实际能力有多接近？';

/** Only the storyteller gets the assigned ability alongside the player's guess. */
export function GuessRuling({ references, messages, evidence, reference, message, split, disabled, setReference, setMessage }: {
  references: GameInformation[]; messages: GameInformation[]; evidence: Record<string, unknown>;
  reference?: GameInformation; message?: GameInformation; split: boolean; disabled: boolean;
  setReference(key: string): void; setMessage(key: string): void;
}) {
  const guess = references[0];
  if (guess?.type !== 'amnesiacFeedback') return null;
  const choices = (values: GameInformation[]) => values.flatMap(value => value.type === 'amnesiacFeedback'
    ? [{ id: JSON.stringify(value), label: amnesiacFeedback[value.feedback].label }] : []);
  return <>
    <div>
      <strong>玩家猜测</strong><p>{guess.question}</p>
      {typeof evidence.amnesiacRole === 'string' && <details>
        <summary>实际能力 · {journalRoleName(evidence.amnesiacRole)}</summary>
        {typeof evidence.amnesiacAbility === 'string' && <p>{evidence.amnesiacAbility}</p>}
      </details>}
    </div>
    {split && <strong>实际接近程度</strong>}
    <RoundOptions label={split ? '实际接近程度' : '猜测反馈'} compact disabled={disabled} options={choices(references)}
      selected={JSON.stringify(reference)} onChange={key => { setReference(key); setMessage(''); }} />
    {split && reference && <>
      <strong>给失忆者的反馈</strong>
      <RoundOptions label="给失忆者的反馈" compact disabled={disabled} options={choices(messages)}
        selected={JSON.stringify(message)} onChange={setMessage} />
    </>}
    {message?.type === 'amnesiacFeedback' && <p>{amnesiacFeedback[message.feedback].description}</p>}
  </>;
}

export function GuessResult({ message, held }: { message: Feedback; held?: boolean }) {
  const { label, description } = amnesiacFeedback[message.feedback];
  return held ? <>
    <span>您的能力猜测</span><span className="held-quote">{message.question}</span>
    <strong className="held-conclusion">{label}</strong>
    <span>{description}</span>
  </> : <InformationCard label="猜测反馈" description={description}>
    <OptionResult text={label} />
  </InformationCard>;
}
