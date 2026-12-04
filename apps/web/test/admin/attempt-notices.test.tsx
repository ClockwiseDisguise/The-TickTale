// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { AttemptDetail } from '../../src/features/admin/AttemptDetail';
import { render } from './renderWithToast';

const detail = {
  attemptId: 'try1', requestId: 'req1', kind: 'initial', gameId: 'g1', roomId: 'r1', actorId: 'actor1',
  actorKind: 'player', roleId: null, seat: 1, day: 1, task: 'speak', model: 'test-model', provider: 'ustc', startedAt: 100,
  completedAt: 102, durationMs: 2, promptDigest: null, contentDigest: null, status: 'failed', usage: null,
  parseStatus: 'skipped', executionStatus: 'unknown', expired: false,
  requestBody: '保留的请求正文', responseBody: null, responseText: null, parsedResult: null, executionResult: null, error: null,
};

afterEach(() => vi.unstubAllGlobals());

it('shows a failed JSON download in an error toast and retains the loaded request', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path.endsWith('/export')
    ? Response.json({}, { status: 503 }) : Response.json(detail)));
  render(<AttemptDetail id="try1" back={vi.fn()} onGame={vi.fn()} onDenied={vi.fn()} authorized={() => true} />);
  await screen.findByText('保留的请求正文');
  fireEvent.click(screen.getByRole('button', { name: '下载 JSON' }));
  expect((await screen.findByText('下载失败，请重试。')).closest('.toast--error')).not.toBeNull();
  expect(screen.getByText('保留的请求正文')).toBeTruthy();
  expect((screen.getByRole('button', { name: '下载 JSON' }) as HTMLButtonElement).disabled).toBe(false);
});
