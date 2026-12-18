// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { knownExtraAbilities } from '../../src/features/game/adapter/knownExtraAbilities';
import { DayAbilityCard, ownDayAbilityKinds } from '../../src/features/game/day/DayAbilityCard';
import { DeclarationReviewCard } from '../../src/features/game/day/DeclarationReviewCard';
import { DeclarationSummary } from '../../src/features/game/day/DeclarationContent';
import { PublicClaimModal, canOpenPublicClaim } from '../../src/features/game/day/PublicClaimModal';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, playerSnapshot, setup } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

beforeEach(mockDialogMethods);
afterEach(cleanup);

function day() {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'complete', executedToday: true,
    script: { ...setup.script, roles: ['Alchemist', 'Spy', 'Widow', 'Imp'] } });
  snapshot.seats[2]!.alive = false;
  return snapshot;
}

it('offers both script formulas to a bluff, sends a seat number and blocks repeat guesses on reconnect', () => {
  const snapshot = day();
  expect(ownDayAbilityKinds(snapshot)).toEqual([]);
  expect(canOpenPublicClaim({ ...snapshot, script: { ...setup.script, roles: ['Alchemist', 'Imp'] } })).toBe(false);
  const send = vi.fn(() => true);
  const modal = (patch = {}) => <PublicClaimModal snapshot={{ ...snapshot, ...patch }} onClose={() => {}} send={send} />;
  const { rerender } = render(modal({ executedToday: false }));
  expect(screen.getByRole('button', { name: '公开猜测' })).toHaveProperty('disabled', true);
  rerender(modal());
  fireEvent.click(screen.getByRole('radio', { name: '寡妇' }));
  expect(screen.getByRole('radio', { name: /3号/ })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('radio', { name: /4号/ }));
  fireEvent.click(screen.getByRole('button', { name: '公开猜测' }));
  expect(send).toHaveBeenCalledWith({ type: 'customClaim', key: 'alchemist-widow', text: '4', intentId: expect.any(String) });
  rerender(modal({ usedDeclarationsToday: ['alchemist'] }));
  expect(screen.getByRole('button', { name: '公开猜测' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('radio', { name: '间谍' })).toHaveProperty('disabled', true);
});

it.each([['spy', '间谍'], ['widow', '寡妇'], ['wraith', '幽魂']])('uses the delivered %s prompt without granting its ability', (role, name) => {
  const receipt = journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability',
    displayRole: 'alchemist', actualMessage: { type: 'roleInPlay', role } });
  expect(knownExtraAbilities([receipt], 1, 'alchemist')).toEqual([]);
  const snapshot = day();
  if (role === 'wraith') snapshot.script = { ...setup.script, roles: ['Alchemist', 'Wraith', 'Imp'] };
  snapshot.myRole = { roleId: 'Alchemist', faction: 'good' };
  expect(ownDayAbilityKinds(snapshot)).toEqual([]);
  snapshot.dayAbilities = [{ role: 'alchemist', guessRole: role, epoch: 'execution', remaining: 1 }];
  expect(ownDayAbilityKinds({ ...snapshot, dayStage: 'chat' })).toEqual([]);
  expect(ownDayAbilityKinds(snapshot)).toEqual(['Alchemist']);
  const send = vi.fn(() => true);
  render(<DayAbilityCard snapshot={snapshot} kind="Alchemist" send={send} begin={selection => {
    expect(selection.eligible).not.toContain('s3');
    selection.complete(['s4']);
  }} />);
  expect(screen.getByText(`请选择一名你认为是${name}的存活玩家。`)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '选择一名存活玩家' }));
  fireEvent.click(screen.getByRole('button', { name: '公开猜测' }));
  expect(send).toHaveBeenCalledWith({ type: 'customClaim', key: 'alchemist-' + role, text: '4', intentId: expect.any(String) });
});

it('魔术师仅在幽魂剧本的处决后猜测，不使用炼金术士的配方或次数', () => {
  const snapshot = day();
  snapshot.myRole = { roleId: 'Magician', faction: 'good' };
  snapshot.dayAbilities = [{ role: 'magician', guessRole: 'wraith', epoch: 'execution', remaining: 1 }];
  expect(ownDayAbilityKinds(snapshot)).toEqual([]);
  snapshot.script = { ...setup.script, roles: ['Magician', 'Alchemist', 'Wraith', 'Imp'] };
  expect(ownDayAbilityKinds({ ...snapshot, usedDeclarationsToday: ['alchemist'] })).toEqual(['Magician']);
  const send = vi.fn(() => true);
  render(<DayAbilityCard snapshot={snapshot} kind="Magician" send={send} begin={selection => selection.complete(['s4'])} />);
  fireEvent.click(screen.getByRole('button', { name: '选择一名存活玩家' }));
  fireEvent.click(screen.getByRole('button', { name: '公开猜测' }));
  expect(send).toHaveBeenCalledWith({ type: 'customClaim', key: 'magician-wraith', text: '4', intentId: expect.any(String) });
});

it('keeps the private effect out of public results and does not invent an extra ruling or an impairment for a miss', () => {
  const claim = { type: 'custom' as const, tag: 'alchemist-spy', text: '4' };
  const review = { id: 'guess', actor: 1, day: 1, claim };
  const details = { id: 'guess', actor: 1, day: 1, stage: 'review' as const, ability: claim.tag,
    actualRole: 'alchemist', alive: true, eligible: true, drunk: false, poisoned: false };
  const card = (patch = {}) => <DeclarationReviewCard snapshot={hostSnapshot({ declarationReviewDetails: { ...details, ...patch } })}
    review={review} send={() => true} begin={() => {}} now={0} />;
  const note = '4 号是间谍，恶魔今晚必须选择这名玩家。';
  const { rerender } = render(card({ reviewEffect: note }));
  expect(screen.getByLabelText('特殊提示').textContent).not.toContain(note);
  expect(screen.getByText(note)).toBeTruthy();
  expect(screen.getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['技能说明', '驳回', '确认猜测']);
  const blocked = '炼金术士已中毒，猜对也不会限制恶魔今晚的选择。';
  rerender(card({ poisoned: true, reviewEffect: blocked }));
  expect(screen.getByLabelText('特殊提示').textContent).toBe(blocked);
  rerender(card({ poisoned: true }));
  expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
  rerender(<DeclarationSummary actor={1} claim={claim} snapshot={day()} />);
  expect(screen.getByText(/公开猜测以下玩家是间谍/)).toBeTruthy();
  expect(screen.getByLabelText('选择的玩家').textContent).toContain('4号 玩家4');
  expect(screen.queryByText(/恶魔今晚/)).toBeNull();
});
