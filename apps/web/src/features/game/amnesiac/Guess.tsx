import { useId } from 'react';
import type { RoomSnapshot } from '../model';
import { AbilityRolePicker } from './AbilityRolePicker';

function GuessInput({ snapshot, question, setQuestion, disabled }: {
  snapshot: RoomSnapshot; question: string; setQuestion(text: string): void; disabled: boolean;
}) {
  const field = useId();
  return <div className="game-field amnesiac-guess">
    <div>
      <label htmlFor={field}>能力猜测</label>
      <AbilityRolePicker snapshot={snapshot} label="选择猜测的能力" disabled={disabled}
        onChange={role => setQuestion(role.name)} />
    </div>
    <textarea id={field} rows={3} maxLength={4096} placeholder="输入角色名或能力描述"
      value={question} disabled={disabled} onChange={event => setQuestion(event.target.value)} />
  </div>;
}

export const amnesiacGuess = {
  key: 'amnesiac', receipt: 'amnesiacFeedback', daily: true, Input: GuessInput,
  prompt: '每天可私下猜测一次，也可以只猜能力的一部分。',
  submit: '猜测能力', summary: '你的能力猜测', completed: '今天已猜测能力',
  recordingPrompt: '记录失忆者今天对自己能力的猜测。',
} as const;
