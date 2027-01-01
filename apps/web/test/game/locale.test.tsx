// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ActionDeck } from '../../src/features/game/actions/ActionDeck';
import { formatActionCopy } from '../../src/features/game/actions/actionCopy';
import { getCopy, setLocale } from '../../src/shared/i18n';

afterEach(() => {
  cleanup();
  setLocale('zh-CN');
});

it('keeps the selected action and its draft when switching languages', () => {
  const groups = [
    { id: 'N1', label: '第1夜', cards: [{ id: 'first' }, { id: 'second' }] },
    { id: 'D1', label: '第1天', cards: [{ id: 'day' }] },
  ];
  render(<ActionDeck groups={groups} current={{ groupId: 'D1', cardId: 'day' }}
    render={card => <input aria-label={card.id} />} />);
  fireEvent.click(screen.getByRole('tab', { name: '第1夜' }));
  const draft = screen.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(draft, { target: { value: '说书人' } });
  act(() => setLocale('en'));
  expect(screen.getByRole('tab', { name: 'Night 1', selected: true })).toBeTruthy();
  expect(screen.getByRole('textbox')).toBe(draft);
  expect(draft.value).toBe('说书人');
  fireEvent.click(screen.getByRole('button', { name: 'Current phase' }));
  act(() => setLocale('zh-CN'));
  expect(screen.getByRole('tab', { name: '第1天', selected: true })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'day' })).toBeTruthy();
});

it('translates action templates and keeps player names and custom content intact', () => {
  const variables = { actor: '占卜师' };
  setLocale('en');
  expect(getCopy().label('占卜师')).toBe('Fortune Teller');
  expect(formatActionCopy('host.wait.player', variables)).toBe('Waiting for 占卜师 to choose…');
  expect(getCopy().scriptName('custom', '暗流涌动')).toBe('暗流涌动');
  expect(getCopy().ability({ id: 'custom', text: '自定义描述' })).toBe('自定义描述');
  setLocale('zh-CN');
  expect(formatActionCopy('host.wait.player', variables)).toBe('等待占卜师选择…');
});
