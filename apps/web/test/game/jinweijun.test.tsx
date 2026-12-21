// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { SectsDecisionAction } from '../../src/features/game/night/SectsDecisionAction';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { hostSnapshot, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const tool = { seat: 6, role: 'Jinweijun', queued: false, windowMs: 30_000,
  statements: [{ seat: 2, seq: 17, body: '大家请处决我', expiresAt: 31_000 }] };

it('offers a host-only public statement with a stable source and a separate witnessed speech entry at night', () => {
  const send = vi.fn(() => true);
  const props = { room, send, now: 1000, begin: () => {}, confirm: () => {} };
  const snapshot = hostSnapshot({ phase: 'night', immediateMadness: tool });
  const panel = render(<DecisionsPanel {...props} snapshot={snapshot} />);
  fireEvent.click(screen.getByRole('tab', { name: '禁卫军' }));
  expect(screen.getByRole('textbox', { name: '刚才的原话' })).toBeTruthy();
  const submit = screen.getByRole('button', { name: '裁定求死言论' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: /大家请处决我/ }));
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledWith({ type: 'judgeMadness', id: 's2', text: '大家请处决我',
    speech: { kind: 'public', seq: 17 }, intentId: expect.any(String) });
  panel.rerender(<DecisionsPanel {...props} snapshot={snapshot} now={31_000} />);
  expect(screen.queryByRole('radio', { name: /大家请处决我/ })).toBeNull();
  panel.rerender(<DecisionsPanel {...props} snapshot={playerSnapshot()} />);
  expect(screen.queryByText('禁卫军')).toBeNull();
});

it('timestamps an offline report on first input and requires a new record after expiry', () => {
  const send = vi.fn(() => true);
  const begin: BeginSelection = selection => selection.complete(['s2']);
  const props = { room, send, now: 1000, begin, confirm: () => {}, snapshot: hostSnapshot({ phase: 'day', immediateMadness: tool }) };
  const panel = render(<DecisionsPanel {...props} />);
  fireEvent.click(screen.getByRole('tab', { name: '禁卫军' }));
  fireEvent.click(screen.getByRole('button', { name: '选择发言玩家' }));
  const field = screen.getByRole('textbox', { name: '刚才的原话' });
  const submit = screen.getByRole('button', { name: '裁定求死言论' }) as HTMLButtonElement;
  fireEvent.change(field, { target: { value: '请投我' } });
  panel.rerender(<DecisionsPanel {...props} now={31_000} />);
  fireEvent.change(field, { target: { value: '请投我！' } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.change(field, { target: { value: '这轮请投我' } });
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledWith({ type: 'judgeMadness', id: 's2', text: '这轮请投我',
    speech: { kind: 'witness', at: 31_000, round: 1, phase: 'day' }, intentId: expect.any(String) });
});

it('shows the exact evidence to the host and sends only the bounded ruling', () => {
  const base = targetAction('Jinweijun');
  const action = { ...base, stage: 'decision' as const, decision: { ...base.decision!, kind: 'storyteller' as const,
    type: 'madness' as const, madness: { type: 'madness' as const, immediate: true as const, player: { seat: 2, alive: true }, evidence: tool.statements[0]!.body } } };
  const send = vi.fn(() => true);
  render(<SectsDecisionAction snapshot={hostSnapshot({ phase: 'day' })} action={action} send={send} begin={() => {}} />);
  expect(screen.getByText('「大家请处决我」')).toBeTruthy();
  expect(screen.getByRole('button', { name: '立即处决' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '放过' }));
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: base.id, answer: { execute: false } });
});
