import type { RoomSnapshot } from '../model';
import { AbilityRolePicker } from './AbilityRolePicker';

function GuessInput({ snapshot, question, setQuestion, disabled }: {
  snapshot: RoomSnapshot; question: string; setQuestion(text: string): void; disabled: boolean;
}) {
  return <>
    <label className="game-field"><span>能力猜测</span>
      <textarea rows={3} maxLength={4096} value={question} disabled={disabled}
        onChange={event => setQuestion(event.target.value)} />
    </label>
    <AbilityRolePicker snapshot={snapshot} label="选择猜测的能力" disabled={disabled}
      onChange={role => setQuestion(role.name)} />
  </>;
}

export const amnesiacGuess = {
  key: 'amnesiac', receipt: 'amnesiacFeedback', daily: true, Input: GuessInput,
  prompt: '你认为自己的能力是什么？你可以猜测完整的能力，也可以只猜测其中一部分。',
  submit: '猜测能力', summary: '你的能力猜测', completed: '今天已猜测能力',
  recordingPrompt: '记录失忆者今天对自己能力的猜测。',
} as const;
