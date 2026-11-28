// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GameAiUsage } from '../../src/features/admin/GameAiUsage';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const summary = { requestCount: 1, succeededCount: 0, failedCount: 0, cancelledCount: 0, pendingCount: 1,
  usageReportedCount: 0, inputTokens: 0, outputTokens: 0, cacheReportedCount: 0, cacheEligibleInputTokens: 0,
  cachedInputTokens: 0, models: ['model-a'] };

it('reads the terminal snapshot and waits for pending receipts before stopping automatic updates', async () => {
  let settled = false;
  const fetcher = vi.fn(async () => Response.json(settled ? { ...summary, pendingCount: 0, succeededCount: 1,
    usageReportedCount: 1, inputTokens: 120, outputTokens: 10 } : summary));
  vi.stubGlobal('fetch', fetcher);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const onDenied = vi.fn();
  const view = render(<GameAiUsage gameId="g1" live onDenied={onDenied} />);
  await screen.findByText(/成功 0 · 失败 0 · 取消 0 · 等待 1/);
  view.rerender(<GameAiUsage gameId="g1" live={false} onDenied={onDenied} />);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  settled = true;
  await act(async () => { vi.advanceTimersByTime(3000); });
  await screen.findByText('130');
  const reads = fetcher.mock.calls.length;
  await act(async () => { vi.advanceTimersByTime(6000); });
  expect(fetcher).toHaveBeenCalledTimes(reads);
});

it('keeps absent usage and cache data unknown instead of displaying zero totals', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...summary, pendingCount: 0, failedCount: 1 })));
  render(<GameAiUsage gameId="g1" live={false} onDenied={vi.fn()} />);
  await screen.findByText('输入 — · 输出 —');
  expect(screen.getByText('命中 — 输入 token')).toBeTruthy();
});
