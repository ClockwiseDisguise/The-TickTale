// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WikiPage } from '../../src/features/wiki/WikiPage';

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('Network disabled'); }));
  history.replaceState({}, '', '#wiki/Investigator?section=bluff');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); history.replaceState({}, '', '/'); });

it('reads the published bluff advice and complete role article without external requests', async () => {
  render(<WikiPage onHome={() => {}} />);
  const play = screen.getByRole('region', {name:'游玩建议'});
  expect((await within(play).findByText(/在第一天尽早公布你的信息/)).textContent).toContain('爪牙');
  const bluff = screen.getByRole('region', { name: '伪装成调查员' });
  await waitFor(() => expect(bluff.querySelector('[data-source-revision="6197"] li')?.textContent?.trim()).toBeTruthy());
  expect(screen.queryByText('完整角色原文')).toBeNull();
  const examples = screen.getByRole('region', { name: '范例' });
  expect((await within(examples).findAllByText(/男爵/)).length).toBeGreaterThan(0);
  expect(await screen.findByText(/散步的好夜晚/)).toBeTruthy();
  expect(within(bluff).getByRole('link',{name:'查看伪装建议原文'}).getAttribute('href')).toContain(encodeURIComponent('伪装成调查员'));
  expect(within(bluff).getByRole('link',{name:'查看伪装建议原文'}).getAttribute('href')).toContain('oldid=6197');
  expect(within(bluff).queryByText(/在第一天尽早公布你的信息/)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('switches between pinned roles without mixing sections or issuing external requests', async () => {
  render(<WikiPage onHome={() => {}} />);
  history.replaceState({}, '', '#wiki/Saint?section=play');
  fireEvent(window, new HashChangeEvent('hashchange'));
  await screen.findByText(/保证善良阵营知道你是圣徒/);
  expect(screen.queryByText(/在第一天尽早公布你的信息/)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
