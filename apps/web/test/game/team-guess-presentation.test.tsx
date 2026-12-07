// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DeclarationFlowDialog } from '../../src/features/game/day/DeclarationFlowDialog';
import { playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});

it.each(['revealing', 'revealed'] as const)('shows the public guessed roster during %s without adding an action entry', stage => {
  const presentation = { id: 'team-guess', actor: 1, claim: { type: 'teamGuess' as const, guesses: [
    { target: 2, team: 'minion' as const }, { target: 3, team: 'demon' as const },
  ] }, startedAt: 0, revealAt: 2250, ...stage === 'revealing'
    ? { stage: 'revealing' as const } : { stage: 'revealed' as const, resultText: '声明已公开' } };
  render(<DeclarationFlowDialog snapshot={playerSnapshot({ phase: 'day' })} presentation={presentation}
    send={() => true} now={1000} onContinue={() => {}} />);
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
    expect.stringMatching(/2号.*爪牙/), expect.stringMatching(/3号.*恶魔/),
  ]);
});
