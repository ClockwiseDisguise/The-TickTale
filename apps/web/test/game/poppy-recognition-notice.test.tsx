// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it('shows the Poppy suppression notice and lets the storyteller confirm it', () => {
  const base = targetAction('__minions');
  const action = { ...base, stage: 'decision' as const, decision: { ...base.decision!, kind: 'storyteller' as const,
    type: 'confirmation' as const, prompt: '收到罂粟种植者影响，邪恶势力在本夜不会相认',
    reference: { action: 'recognition-blocked', sourceRole: 'poppygrower', manualConfirmation: true } } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} send={send} host begin={() => {}} now={0} />);
  expect(screen.getByLabelText('特殊提示').textContent).toContain('罂粟种植者在场，今晚恶魔和爪牙无法相认');
  expect(screen.getByText('今晚不相认')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: { confirmed: true } });
});

it.each(['__minions', '__demon'])('retains the death introduction on a %s recognition card', roleId => {
  const base = targetAction(roleId);
  const action = { ...base, decision: { ...base.decision!, kind: 'storyteller' as const, type: 'recognition' as const,
    prompt: '罂粟种植者死亡。请向爪牙展示恶魔与其他爪牙：', reference: { audience: 'minions', demons: [{ seat: 3 }], minions: [{ seat: 2 }] } } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} send={() => true} host begin={() => {}} now={0} />);
  expect(document.querySelector('.action-shell__prompt')?.textContent).toMatch(/^罂粟种植者死亡。/);
});

it('retains the suppression explanation after confirmation', () => {
  const base = targetAction('__minions');
  const action = { ...base, stage: 'complete' as const, status: 'done' as const, cardStage: 'settled' as const,
    decision: undefined, content: { type: 'selection' as const, seats: [], roles: [] },
    cardReference: { action: 'recognition-blocked', sourceRole: 'poppygrower', manualConfirmation: true } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} send={() => true} host begin={() => {}} now={0} />);
  expect(document.querySelector('.action-shell__prompt')?.textContent).toBe('今晚恶魔与爪牙未相认。');
});
