// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WikiPage } from '../../src/features/wiki/WikiPage';

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('Network disabled'); }));
  history.replaceState({}, '', '#wiki/Investigator?section=bluff');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); history.replaceState({}, '', '/'); });

it('loads local paragraphs offline and identifies where the original has only a source reference', async () => {
  render(<WikiPage onHome={() => {}} />);
  const play = screen.getByRole('region', {name:'游玩建议'});
  expect((await within(play).findByText(/在第一天尽早公布你的信息/)).textContent).toContain('爪牙');
  const bluff = screen.getByRole('region', {name:'伪装成调查员'});
  await within(bluff).findByText(/此版本未收录本节全文/);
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
