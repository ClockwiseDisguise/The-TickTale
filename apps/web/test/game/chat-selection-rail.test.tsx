// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatViewDto } from '@ticktale/protocol';
import { ChatPanel } from '../../src/features/game/panels/ChatPanel';
import { hostSnapshot, room } from '../fixtures/snapshots';

beforeEach(() => {
  vi.stubGlobal('fetch', async (path: string) => Response.json(path === '/api/avatar-frames' ? { frames: [] } : { themes: [] }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const hidden = !!this.closest('nav[hidden]');
    const top = this.tagName === 'BUTTON' ? this.classList.contains('chat-channel-public') ? 108 : 164 : 100;
    const height = hidden ? 0 : this.tagName === 'BUTTON' ? this.classList.contains('chat-channel-public') ? 48 : 64 : 300;
    const left = this.tagName === 'BUTTON' ? 48 : 40;
    return { x: left, y: top, left, top, right: left + 160, bottom: top + height, width: 160, height, toJSON() {} } as DOMRect;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(compact = false) {
  vi.stubGlobal('matchMedia', () => ({ matches: compact, addEventListener() {}, removeEventListener() {} }));
  const chat = { history: vi.fn(async (peer: string | null): Promise<ChatViewDto> => ({
    ...(peer === null ? { channel: 'public' as const } : { channel: 'direct' as const, peerAccountId: peer }),
    entries: [], head: 0, hasMore: false })), send: vi.fn(async () => {}), subscribe: () => () => {} };
  return render(<ChatPanel room={room} snapshot={hostSnapshot({ gameId: 'selection-rail' })} chat={chat} now={1000} />);
}

it('moves one rail from public chat to a direct conversation and follows list scrolling', async () => {
  const view = open();
  await screen.findByText('还没有人发言');
  const marker = view.container.querySelector<HTMLElement>('.chat-selection-rail');
  expect(marker).not.toBeNull();
  expect(marker?.style.transform).toBe('translate(8px, 14px)');
  expect(marker?.style.height).toBe('36px');
  fireEvent.click(screen.getByRole('button', { name: /玩家1/ }));
  expect(marker?.style.transform).toBe('translate(8px, 70px)');
  expect(marker?.style.height).toBe('52px');
  const list = screen.getByRole('navigation', { name: '聊天频道' });
  list.scrollTop = 40;
  act(() => { fireEvent.scroll(list); });
  expect(marker?.style.transform).toBe('translate(8px, 110px)');
  expect(view.container.querySelectorAll('.chat-selection-rail')).toHaveLength(1);
});

it('restores the rail to the selected mobile conversation after returning to the list', async () => {
  const view = open(true);
  const marker = view.container.querySelector<HTMLElement>('.chat-selection-rail');
  expect(marker).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '进入对话：玩家1' }));
  await screen.findByRole('textbox', { name: '发给玩家1' });
  expect(marker?.style.opacity).toBe('0');
  fireEvent.click(screen.getByRole('button', { name: '返回对话列表' }));
  expect(marker?.style.transform).toBe('translate(8px, 70px)');
  expect(marker?.style.opacity).toBe('1');
});
