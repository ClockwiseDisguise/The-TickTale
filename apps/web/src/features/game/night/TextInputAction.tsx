import type { RoomTime } from '../roomTime';
import { useId, useState, type ChangeEvent } from 'react';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { ActionFrame } from './ActionFrame';
import { useActionSubmission } from './useActionDraft';

export function TextInputAction({ action, snapshot, send, now }: {
  action: NightAction; snapshot: RoomSnapshot; send: SendCommand; now: RoomTime;
}) {
  const [value, setValue] = useState('');
  const countId = useId();
  const { blocked, submit, submitted } = useActionSubmission(action, snapshot);
  const input = action.decision?.textInput;
  if (snapshot.viewer !== 'storyteller' || action.decision?.kind !== 'storyteller' || !input) return null;

  const answer = value.trim();
  const valid = answer.length > 0 && value.length <= input.maxLength;
  const field = {
    value, maxLength: input.maxLength, disabled: blocked, autoComplete: 'off', spellCheck: false,
    'aria-describedby': countId,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValue(event.target.value),
  };
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submitted} description={action.decision.prompt}
    contentMode={input.multiline ? 'editor' : 'standard'}
    footer={<button type="button" className="button button--primary" disabled={blocked || !valid}
      onClick={() => submit(() => send({ type: 'answer', actionId: action.id, answer }))}>{input.submitLabel}</button>}>
    <label className="game-field">
      <span>{input.label}</span>
      {input.multiline ? <textarea rows={3} {...field} /> : <input type="text" {...field} />}
    </label>
    <small id={countId} className="muted">{value.length} / {input.maxLength} 字</small>
  </ActionFrame>;
}
