// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WikiPage } from '../../src/features/wiki/WikiPage';

let tick = 0;
const original = '这是完整保留的来源测试段落，不能被摘要替换。';
const apiResponse = (html: string) => new Response(JSON.stringify({ parse: { revid: 99, text: html } }), {status: 200});
const html = `<div class="mw-parser-output"><h2><span id="提示与技巧">提示与技巧</span></h2><p>不应误归入伪装栏的游玩建议。</p><h2><span id="伪装成调查员">伪装成调查员</span></h2><p>${original}</p><ul><li>第一层建议<ul><li>完整保留的第二层条件</li></ul></li></ul><p><a class="mw-selflink selflink">自指角色名</a><a href="/index.php?title=圣徒">正常来源链接</a><a href="javascript:alert(1)">危险链接文字</a></p><script>unexpectedSourceScript()</script><h2>角色信息</h2><p>不应混入当前章节。</p></div>`;
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(Date, 'now').mockReturnValue((++tick) * 600_000);
  history.replaceState({}, '', '#wiki/Investigator');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); history.replaceState({}, '', '/'); });

it('shows the complete official section with nested advice and no summary substitution', async () => {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => apiResponse(html));
  vi.stubGlobal('fetch', fetcher);
  render(<WikiPage onHome={() => {}} />);
  await screen.findByText(original);
  expect(screen.getByText('完整保留的第二层条件').closest('li')?.parentElement?.closest('li')?.textContent).toContain('第一层建议');
  expect(screen.queryByText('不应误归入伪装栏的游玩建议。')).toBeNull();
  expect(screen.queryByText('不应混入当前章节。')).toBeNull();
  expect(screen.queryByText(/建议摘要/)).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({credentials: 'omit', referrerPolicy: 'no-referrer'});
});

it('renders source text without executing markup or accepting unsafe link protocols', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => apiResponse(html)));
  const view = render(<WikiPage onHome={() => {}} />);
  await screen.findByText(original);
  expect(view.container.querySelector('script')).toBeNull();
  expect(view.container.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(screen.queryByRole('link', {name: '自指角色名'})).toBeNull();
  expect(view.container.textContent).toContain('危险链接文字');
  expect(view.container.textContent).toContain('自指角色名');
  expect(screen.getByRole('link', {name: '正常来源链接'}).getAttribute('href')).toContain('https://clocktower-wiki.gstonegames.com/');
});

it('offers a retry after a source error without inventing replacement advice', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error('Source unavailable')).mockImplementation(async () => apiResponse(html));
  vi.stubGlobal('fetch', fetcher);
  render(<WikiPage onHome={() => {}} />);
  fireEvent.click(await screen.findByRole('button', {name: '重新读取原文'}));
  await screen.findByText(original);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('does not treat a missing upstream section as valid play advice', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => apiResponse('<h2>提示与技巧</h2><p>只有玩法，没有伪装章节。</p>')));
  render(<WikiPage onHome={() => {}} />);
  await screen.findByRole('button', {name: '重新读取原文'});
  expect(screen.queryByText('只有玩法，没有伪装章节。')).toBeNull();
});
it('reuses a recent public page without another source request', async () => {
  const fetcher = vi.fn(async () => apiResponse(html));
  vi.stubGlobal('fetch', fetcher);
  const first = render(<WikiPage onHome={() => {}} />);
  await screen.findByText(original);
  first.unmount();
  render(<WikiPage onHome={() => {}} />);
  await screen.findByText(original);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('cancels the previous role request and ignores its late source response', async () => {
  let finish: (response: Response) => void = () => { throw new Error('Request not started'); };
  const fetcher = vi.fn(async (url: string, _options?: RequestInit) => {
    if (new URL(url).searchParams.get('page') === '调查员') {
      return new Promise<Response>(resolve => { finish = resolve; });
    }
    return apiResponse('<h2><span id="伪装成圣徒">伪装成圣徒</span></h2><p>这是另一角色的原文。</p><h2>角色信息</h2>');
  });
  vi.stubGlobal('fetch', fetcher);
  render(<WikiPage onHome={() => {}} />);
  history.replaceState({}, '', '#wiki/Saint');
  fireEvent(window, new HashChangeEvent('hashchange'));
  await screen.findByText('这是另一角色的原文。');
  expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => { finish(apiResponse(html)); });
  expect(screen.queryByText(original)).toBeNull();
});

it('bounds an unresponsive source read and offers an explicit retry', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  render(<WikiPage onHome={() => {}} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(12_001); });
  expect(screen.getByRole('button', {name: '重新读取原文'})).toBeTruthy();
});