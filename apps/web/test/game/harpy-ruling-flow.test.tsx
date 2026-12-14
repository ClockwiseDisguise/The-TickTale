// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { NightAction } from '../../src/features/game/model';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { hostSnapshot, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

it('preserves public declaration review priority when a standing role has a pending ruling', () => {
  const base = targetAction('Mutant');
  const snapshot = hostSnapshot({ phase: 'day', queue: [{ ...base, phaseKey: 'D1',
    decision: { ...base.decision!, kind: 'storyteller' } }] });
  snapshot.secretSeats[0]!.trueRole = 'Mutant';
  const declarationReview = { id: 'review', actor: 2, day: 1, claim: { type: 'statement' as const, text: '我认为三号是恶魔。' } };
  render(<DecisionsPanel room={room} snapshot={snapshot} declarationReview={declarationReview} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.getByRole('tab', { name: '造谣者' }).getAttribute('aria-selected')).toBe('true');
});

it('tells the affected player whom to accuse and the risk to both players', () => {
  const action: NightAction = { ...targetAction('Harpy'), stage: 'complete', status: 'done',
    cardStage: 'delivered', decision: undefined, targets: [], information: {
      id: 'harpy-notice', channel: 'ability', messageType: 'madnessAlignment', sourceRoleId: 'Harpy',
      round: 1, playerIds: ['s6'], text: '',
    } };
  render(<ActionCard action={action} snapshot={playerSnapshot()} host={false} send={() => true} begin={() => {}} now={0} />);
  expect(document.querySelector('.action-shell__prompt')?.textContent).toBe('你明天需要尽力证明6号 玩家6是邪恶的，否则你们有可能死亡');
});

it.each(['Harpy', 'Cerenovus', 'Mutant', 'Pixie', 'Yaggababble'])('%s keeps follow-up rulings in its existing tab and opens the new card', roleId => {
  const snapshot = hostSnapshot({ phase: 'day', queue: [{ ...targetAction('Artist'), actorId: 's4', id: 'artist', groupId: 'artist', phaseKey: 'D1' }] });
  snapshot.secretSeats[0]!.trueRole = roleId;
  snapshot.journal = [{ id: 'j1', seq: 1, day: 1, phase: 'night', category: 'ability', audience: { kind: 'seat', seat: 2 },
    event: { type: 'information.received', channel: 'ability', recipientSeat: 2, actualMessage: roleId === 'Cerenovus'
      ? { type: 'madness', source: 'cerenovus', role: 'empath', untilDawn: 2 }
      : { type: 'madnessAlignment', player: { seat: 3 }, alignment: 'evil' } } }];
  if (roleId === 'Yaggababble') snapshot.storytellerPhraseTools = [{ kind: 'yaggababble', seatId: 's1', phraseKey: 'phrase', text: '你好', triggeredToday: 1, killsUsedToday: 0 }];
  const props = { room, send: () => true, begin: () => {}, now: 0, confirm: () => {} };
  const view = render(<DecisionsPanel {...props} snapshot={snapshot} />);
  const label = { Harpy: '鹰身女妖', Cerenovus: '洗脑师', Mutant: '畸形秀演员', Pixie: '小精灵', Yaggababble: '牙噶巴卜' }[roleId]!;
  fireEvent.click(screen.getByRole('tab', { name: label }));
  const base = targetAction(roleId);
  const followUp: NightAction = { ...base, id: 'ruling', groupId: 'ruling', phaseKey: 'D1', stage: 'decision',
    targetCount: 2, eligiblePlayers: ['s2', 's3'], decision: { ...base.decision!, id: 'ruling', kind: 'storyteller',
      min: 0, max: 2, candidates: [2, 3], prompt: roleId === 'Harpy'
        ? '请选择2号和3号中零至两名存活玩家死亡，将按顺序结算死亡。'
        : '请选择2号 玩家2和3号 玩家3中零至两名存活玩家死亡，将按顺序结算死亡。',
      reference: { action: 'madness-death', targets: [2, 3] } } };
  view.rerender(<DecisionsPanel {...props} snapshot={{ ...snapshot, queue: [
    { ...snapshot.queue[0]!, stage: 'complete', status: 'done', decision: undefined }, followUp,
  ] }} />);
  expect(screen.getAllByRole('tab', { name: label })).toHaveLength(1);
  expect(screen.getByRole('tab', { name: label }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByLabelText('当前步骤与总步骤').textContent).toBe('2 / 2');
  const panel = screen.getByRole('tabpanel');
  expect(panel.querySelector('.action-shell__prompt')?.textContent).toBe(roleId === 'Harpy'
    ? '2号 玩家2和3号 玩家3中，谁要因此死亡？请按死亡顺序选择仍存活的玩家，也可以不选。'
    : followUp.decision!.prompt);
  fireEvent.click(screen.getByRole('button', { name: '上一步' }));
  expect(screen.getByLabelText('当前步骤与总步骤').textContent).toBe('1 / 2');
});
