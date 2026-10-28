// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../src/features/game/ActionCard';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { ReceivedNightInformation } from '../src/features/game/night/NightInformation';
import type { BeginSelection } from '../src/features/game/StaticPanels';
import type { NightAction } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

afterEach(() => { cleanup(); sessionStorage.clear(); });
const room: RoomEntry = { id: 'information-ui', title: '信息界面', viewer: 'player', demo: true, mode: 'preview', scenario: 'night', profile: { id: 'ui-user', username: 'ui', displayName: '旅人', email: '', createdAt: 1 } };
const snapshot = () => createDemoAdapter(room).getSnapshot();
function action(roleId: string): NightAction { return { ...snapshot().myAction!, roleId, mode: 'M1', stage: 'decision' }; }

it.each(['Librarian', 'Investigator'])('%s offers the supplied three-slot flow', roleId => {
  const send = vi.fn(() => true); let request: Parameters<BeginSelection>[0] | undefined;
  const item: NightAction = { ...action(roleId), informationChoice: { players: [null, null], roleId: null, eligiblePlayers: [['s2'], ['s4']], eligibleRoles: roleId === 'Librarian' ? ['Saint'] : ['Poisoner'], ready: false } };
  render(<ActionCard action={item} snapshot={snapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择第二名玩家' }));
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: ['s4'] });
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(request?.eligible).toEqual(item.informationChoice!.eligibleRoles);
  request!.complete([request!.eligible[0]!]);
  expect(send).toHaveBeenLastCalledWith({ type: 'selectInformation', actionId: item.id, key: 'role', id: item.informationChoice!.eligibleRoles[0] });
});

it('keeps unavailable empath numbers gray and requires selecting before sending', () => {
  const item: NightAction = { ...action('Empath'), answerChoice: { kind: 'number', selectedId: null, ready: false, options: [0, 1, 2].map(n => ({ id: String(n), label: String(n), enabled: n === 1 })) } };
  const send = vi.fn(() => true); const props = { snapshot: snapshot(), host: true, begin: () => {}, send, now: 0 };
  const view = render(<ActionCard {...props} action={item} />);
  expect((screen.getByRole('button', { name: '0' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '发送信息' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '1' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'selectAnswer', actionId: item.id, id: '1' });
  view.rerender(<ActionCard {...props} action={{ ...item, answerChoice: { ...item.answerChoice!, selectedId: '1', ready: true } }} />);
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'resolve', actionId: item.id }, '信息已发送');
});

it('chooses the fortune-teller red herring through the supplied player range', () => {
  const item: NightAction = { ...action('Fortuneteller'), setup: 'redHerring', answerChoice: { kind: 'player', selectedId: null, ready: false, options: [{ id: 's2', label: '2号 · 晚钟', enabled: true }, { id: 's7', label: '7号 · 恶魔', enabled: false }] } };
  let request: Parameters<BeginSelection>[0] | undefined; const send = vi.fn(() => true);
  render(<ActionCard action={item} snapshot={snapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择干扰项玩家' }));
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: ['s2'] });
  request!.complete(['s2']);
  expect(send).toHaveBeenLastCalledWith({ type: 'selectAnswer', actionId: item.id, id: 's2' });
  expect((screen.getByRole('button', { name: '确认干扰项' }) as HTMLButtonElement).disabled).toBe(true);
});

it('lets the storyteller send a permitted yes/no after receiving the two chosen players', () => {
  const item: NightAction = { ...action('Fortuneteller'), targets: ['s2', 's3'], answerChoice: { kind: 'boolean', selectedId: null, ready: false, options: [{ id: 'yes', label: '是', enabled: false }, { id: 'no', label: '否', enabled: true }] } };
  const send = vi.fn(() => true);
  render(<ActionCard action={item} snapshot={snapshot()} host begin={() => {}} send={send} now={0} />);
  expect(screen.getByText(/玩家选择/)).toBeTruthy();
  expect((screen.getByRole('button', { name: '是' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '否' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'selectAnswer', actionId: item.id, id: 'no' });
});

it('selects the undertaker role using the supplied script range', () => {
  const item: NightAction = { ...action('Undertaker'), answerChoice: { kind: 'role', selectedId: null, ready: false, options: [{ id: 'Empath', label: '共情者', enabled: true }, { id: 'Imp', label: '小恶魔', enabled: false }, { id: 'none', label: '无人死于处决', enabled: false }] } };
  let request: Parameters<BeginSelection>[0] | undefined;
  render(<ActionCard action={item} snapshot={snapshot()} host begin={value => { request = value; }} send={() => true} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择告知玩家的角色' }));
  expect(request).toMatchObject({ kind: 'roles', count: 1, eligible: ['Empath'] });
});

it('renders delivered zero, false and a single role without losing falsy information', () => {
  render(<ReceivedNightInformation seats={snapshot().seats} information={[
    { id: 'a', sourceRoleId: 'Empath', round: 1, playerIds: [], value: 0, text: '邪恶邻居数量：0。' },
    { id: 'b', sourceRoleId: 'Fortuneteller', round: 1, playerIds: ['s2', 's3'], value: false, text: '否，没有被视为恶魔的玩家。' },
    { id: 'c', sourceRoleId: 'Undertaker', round: 2, playerIds: [], roleId: 'Empath', text: '今天死于处决的角色是共情者。' },
  ]} />);
  expect(screen.getByText('0')).toBeTruthy(); expect(screen.getByText('否')).toBeTruthy(); expect(screen.getByText('共情者')).toBeTruthy();
});
