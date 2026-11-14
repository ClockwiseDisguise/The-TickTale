// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { networkSnapshot, profile } from '../fixtures/snapshots';
import type { SimulationOperation, SimulationState } from '@ticktale/protocol';
import { SinglePlayerPage } from '../../src/features/single-player/SinglePlayerPage';

let state: SimulationState;
let operations: SimulationOperation[];
let reads: string[];
const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  sessionStorage.clear(); history.replaceState({}, '', '#single-player');
  state = { id: 'simulation-one', hostId: 'host', clockNow: 1_000, actors: [{ id: 'host', name: '说书人', seat: null, storyteller: true }, ...Array.from({ length: 7 }, (_, i) => ({ id: `p${i + 1}`, name: `玩家${i + 1}`, seat: i + 1, storyteller: false }))], snapshot: networkSnapshot(), tasks: [{ id: 'p1:vote', actorId: 'p1', label: '玩家1 待投票', panel: 'vote' }] };
  operations = []; reads = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    reads.push(input);
    if (input === '/api/auth/me') return json({ ...profile, id: 'real-owner', displayName: '真实账号', avatar: null });
    if (input === '/api/friends/pending-count') return json({ requests: 0, invitations: 0 });
    if (input === '/api/single-player') return json({ state });
    const operation = JSON.parse(String(init!.body)) as SimulationOperation;
    operations.push(operation);
    if (operation.type === 'advance') state = { ...state, clockNow: state.clockNow + operation.seconds * 1_000 };
    if (operation.type === 'restart') state = { ...state, id: 'simulation-two', clockNow: 1_000 };
    return json({ state, result: { accepted: true } });
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('authenticates the real owner, keeps local room drafts across identities, and advances explicitly', async () => {
  render(<SinglePlayerPage onLeave={() => {}} />);
  await screen.findByRole('button', { name: '真实账号，个人菜单' });
  const count = await screen.findByRole('spinbutton', { name: '座位人数' });
  await waitFor(() => expect((count as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(count, { target: { value: '9' } });
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家1/ }));
  await waitFor(() => expect(operations.some(operation => operation.type === 'snapshot' && operation.actorId === 'p1')).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: /切换到说书人/ }));
  expect((screen.getByRole('spinbutton', { name: '座位人数' }) as HTMLInputElement).value).toBe('9');
  fireEvent.click(screen.getByRole('button', { name: '+5 秒' }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'advance', seconds: 5, actorId: 'host' }));
  expect(reads[0]).toBe('/api/auth/me');
  expect(reads.filter(path => path === '/api/friends/pending-count')).toHaveLength(1);
  expect(location.hash).toBe('#single-player/simulation-one');
});

it('restores the selected identity and jumps to the task panel', async () => {
  sessionStorage.setItem('ticktale.single-player.actor:real-owner:simulation-one', 'p2');
  render(<SinglePlayerPage onLeave={() => {}} />);
  const selected = await screen.findByRole('button', { name: /切换到玩家2/ });
  expect(selected.getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p2' }));
  fireEvent.click(screen.getByRole('button', { name: '玩家1 待投票' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: '提名投票' }).getAttribute('aria-selected')).toBe('true'));
  expect(sessionStorage.getItem('ticktale.single-player.actor:real-owner:simulation-one')).toBe('p1');
});

it('polls only the current identity after multiple identities have been visited', async () => {
  render(<SinglePlayerPage onLeave={() => {}} />);
  await screen.findByRole('button', { name: /切换到玩家1/ });
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家1/ }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p1' }));
  fireEvent.click(screen.getByRole('button', { name: /切换到玩家2/ }));
  await waitFor(() => expect(operations).toContainEqual({ type: 'snapshot', actorId: 'p2' }));
  vi.useFakeTimers();
  // Reset selection to install the one active poll on the fake clock.
  fireEvent.click(screen.getByRole('button', { name: /切换到说书人/ }));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const before = operations.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(4_500); });
  expect(operations.slice(before)).toEqual(Array.from({ length: 3 }, () => ({ type: 'snapshot', actorId: 'host' })));
});

it('requires the visible restart confirmation and replaces the simulation route', async () => {
  render(<SinglePlayerPage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '重新开始' }));
  expect(operations.some(operation => operation.type === 'restart')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认重新开始' }));
  await waitFor(() => expect(location.hash).toBe('#single-player/simulation-two'));
  expect(operations.filter(operation => operation.type === 'restart')).toHaveLength(1);
});

it('recovers the new server simulation when the restart response was lost', async () => {
  const original = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const operation = init?.body ? JSON.parse(String(init.body)) as SimulationOperation : undefined;
    if (operation?.type === 'restart') { state = { ...state, id: 'simulation-recovered' }; throw new Error('重新开始的响应丢失'); }
    if (input === '/api/single-player/simulation-one' && state.id !== 'simulation-one') return new Response(JSON.stringify({ error: { code: 'simulation-not-found', message: '旧模拟已失效' } }), { status: 404 });
    return original(input, init);
  });
  render(<SinglePlayerPage onLeave={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '重新开始' }));
  fireEvent.click(screen.getByRole('button', { name: '确认重新开始' }));
  await screen.findByText('重新开始的响应丢失');
  fireEvent.click(screen.getByRole('button', { name: '重试连接' }));
  await waitFor(() => expect(location.hash).toBe('#single-player/simulation-recovered'));
});
