// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FirstNightScene, type NightStage } from '../../src/features/welcome/FirstNightScene';

function Scene() {
  const [stage, setStage] = useState<NightStage>('dusk');
  return <FirstNightScene stage={stage} onAdvance={setStage} />;
}

const media = (reduce: boolean) => (query: string) => ({
  matches: reduce && query.includes('prefers-reduced-motion'),
  media: query,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => false,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', media(false));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('strikes the bell, falls into night, then greets dawn', () => {
  render(<Scene />);
  expect(screen.getByRole('status').textContent).toContain('黄昏');

  fireEvent.click(screen.getByRole('button', { name: '敲响钟声' }));
  expect(screen.getByRole('status').textContent).toContain('黄昏');

  act(() => { vi.advanceTimersByTime(800); });
  expect(screen.getByRole('status').textContent).toContain('入夜');

  fireEvent.click(screen.getByRole('button', { name: '查验 2、7 号' }));
  fireEvent.click(screen.getByRole('button', { name: '迎接天亮' }));
  const status = screen.getByRole('status').textContent ?? '';
  expect(status).toContain('天亮');
  expect(status).toContain('睁眼讨论，找出潜藏在人群中的恶魔。');
  expect(screen.queryByRole('button', { name: '敲响钟声' })).toBeNull();
});

it('settles into night immediately under reduced motion', () => {
  vi.stubGlobal('matchMedia', media(true));
  render(<Scene />);
  fireEvent.click(screen.getByRole('button', { name: '敲响钟声' }));
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('status').textContent).toContain('入夜');
});

it('does not strike twice while the bell is settling', () => {
  render(<Scene />);
  const strike = screen.getByRole('button', { name: '敲响钟声' }) as HTMLButtonElement;
  fireEvent.click(strike);
  expect(strike.disabled).toBe(true);
  fireEvent.click(strike);
  act(() => { vi.advanceTimersByTime(800); });
  expect(screen.getByRole('status').textContent).toContain('入夜');
});

it('drops a pending bell timer when unmounted', () => {
  const view = render(<Scene />);
  fireEvent.click(screen.getByRole('button', { name: '敲响钟声' }));
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(2000); });
});

it.each([['举手', '达到门槛'], ['不举手', '无人被处决']])('resolves a practice vote with %s', (choice, result) => {
  render(<Scene />);
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  click('敲响钟声');
  act(() => { vi.advanceTimersByTime(800); });
  click('查验 3、5 号');
  click('迎接天亮');
  click('提名 5 号');
  click(choice);
  expect(screen.getByRole('status').textContent).toContain(result);
  click('再练一次');
  expect(screen.getByRole('status').textContent).toContain('黄昏');
});
