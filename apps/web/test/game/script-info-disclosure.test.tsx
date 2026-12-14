// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ScriptInfo } from '../../src/features/game/room/ScriptInfo';
import { GameRoom } from '../../src/features/game/GameRoom';
import { hostSnapshot, playerSnapshot, snapshotStore } from '../fixtures/snapshots';
import * as network from '../../src/features/game/adapter/createRemoteAdapter';
import type { Selection } from '../../src/features/game/selection/types';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = { id: 'script-disclosure', title: '剧本栏目', viewer: 'player', mode: 'joined', profile: { id: 'script-player', username: 'script', displayName: '玩家', email: '', createdAt: 1 } };
const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (scrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

it('shows only the empty state before a script is selected', () => {
  render(<ScriptInfo snapshot={hostSnapshot({ script: null, scriptId: '' })} selection={null} choose={() => {}} />);
  expect(screen.getByText('剧本尚未选定')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^洗衣妇：/ })).toBeNull();
  expect(document.querySelector('.script-info__heading')).toBeNull();
});

it('keeps role content mounted for the exit transition while removing it from navigation', () => {
  render(<ScriptInfo snapshot={hostSnapshot()} selection={null} choose={() => {}} />);
  const heading = screen.getByRole('button', { name: /^镇民/ });
  const character = screen.getByRole('button', { name: /^洗衣妇：/ });
  const contentId = heading.getAttribute('aria-controls');
  expect(contentId).toBeTruthy();
  fireEvent.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('false');
  expect(character.isConnected).toBe(true);
  expect(document.getElementById(contentId!)?.hasAttribute('inert')).toBe(true);
  expect(screen.queryByRole('button', { name: /^洗衣妇：/ })).toBeNull();
  fireEvent.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: /^洗衣妇：/ })).toBe(character);
  expect(document.getElementById(contentId!)?.hasAttribute('inert')).toBe(false);
});

it('applies the drunk disguise immediately and keeps manually expanded groups until it is picked or cancelled', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const store = snapshotStore(hostSnapshot({phase:'setup',secretSeats:[{id:'s1',presetRole:'Drunk',trueFaction:'good',drunk:false,poisoned:false}],setupChoices:[{seat:1,id:'disguise',prompt:'选择认知角色',candidates:['Washerwoman','Librarian']}]}));
  vi.spyOn(network,'createRemoteAdapter').mockReturnValue(store.adapter);
  render(<GameRoom room={{ ...room, viewer: 'storyteller', mode: 'created' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '设置1号酒鬼认知角色' }));
  expect(screen.getByRole('button', { name: /^镇民/ }).getAttribute('aria-expanded')).toBe('true');
  for (const category of [/^外来者/, /^爪牙/, /^恶魔/]) expect(screen.getByRole('button', { name: category }).getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: /^恶魔/ }));
  expect((screen.getByRole('button', { name: /^小恶魔：/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('button', { name: /^恶魔/ }).getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '对局状态' }));
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('button', { name: /^恶魔/ }).getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(screen.getByRole('tab', { name: '对局状态' }));
  fireEvent.click(screen.getByRole('button', { name: '设置1号酒鬼认知角色' }));
  expect(screen.getByRole('button', { name: /^恶魔/ }).getAttribute('aria-expanded')).toBe('false');
  expect(store.commands).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  expect(store.commands).toEqual([{ type: 'roleChoice', id: 's1', key: 'disguise', text: 'Washerwoman' }]);
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('region', { name: '待提交的选择' })).toBeNull();
});

it('keeps the last toggle authoritative and preserves role-selection permissions after reopening', () => {
  let chosen: string | undefined;
  const selection: Selection = { kind: 'roles', count: 1, eligible: ['Washerwoman'], selected: [], title: '选择角色', complete() {} };
  render(<ScriptInfo snapshot={hostSnapshot()} selection={selection} choose={id => { chosen = id; }} />);
  const heading = screen.getByRole('button', { name: /^镇民/ });
  for (let index = 0; index < 4; index++) fireEvent.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('true');
  const unavailable = screen.getByRole('button', { name: /^共情者：/ }) as HTMLButtonElement;
  expect(unavailable.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  expect(chosen).toBe('Washerwoman');
});

it('keeps server-issued role candidates selectable outside the current script', () => {
 const base=hostSnapshot(); const choose=vi.fn();
 render(<ScriptInfo snapshot={{...base,script:{...base.script!,roles:['Imp']}}} selection={{kind:'roles',count:1,eligible:['Empath'],selected:[],title:'选择角色',complete(){}}} choose={choose}/>);
 fireEvent.click(screen.getByRole('button',{name:/^共情者：/}));expect(choose).toHaveBeenCalledWith('Empath');
});

it.each(['tb', 'trouble-brewing'])('resolves the existing artwork for the %s script id', id => {
  const snapshot = hostSnapshot();
  const { container } = render(<ScriptInfo snapshot={{ ...snapshot, scriptId: id, script: { ...snapshot.script!, id } }} selection={null} choose={() => {}} />);
  expect(container.querySelector('.script-info__heading img')?.getAttribute('src')).toBe('/compact/script-icon/Tb.webp');
});

describe('ScriptInfo jinx rules section', () => {
  it('displays matching jinx rules in a flat list when both participants are in the script', () => {
    const base = playerSnapshot();
    const snapshot = {
      ...base,
      script: {
        ...base.script!,
        roles: [...base.script!.roles, 'Cerenovus', 'Goblin', 'Alchemist', 'Widow'],
      },
    };
    render(<ScriptInfo snapshot={snapshot} selection={null} choose={() => {}} />);
    expect(screen.getByRole('button', { name: /相克规则/ })).toBeTruthy();
    expect(document.body.textContent).toContain('洗脑师可以要求玩家疯狂地证明自己是哥布林');
    expect(document.body.textContent).toContain('每次处决后可以公开猜一名存活玩家是寡妇');
  });

  it('keeps the rules and wording saved with this game when the catalog differs', () => {
    const base = playerSnapshot();
    const snapshot = {
      ...base, script: { ...base.script!, roles: ['Alchemist', 'Widow', 'Spy'] },
      interactionRules: { version: 'previous', rules: [{
        id: 'alchemist-widow', revision: 'previous', participants: ['alchemist', 'widow'],
        publicText: '本局保存的寡妇规则', support: 'automatic' as const,
        source: { url: 'https://wiki.bloodontheclocktower.com/Alchemist', checkedAt: '2026-12-08' },
      }] },
    };
    const { container } = render(<ScriptInfo snapshot={snapshot} selection={null} choose={() => {}} />);
    expect([...container.querySelectorAll('.script-jinxes__text')].map(p => p.textContent)).toEqual(['本局保存的寡妇规则']);
  });

  it('hides the jinx rules section when no jinx rules apply to the script', () => {
    const snapshot = playerSnapshot();
    render(<ScriptInfo snapshot={snapshot} selection={null} choose={() => {}} />);
    expect(screen.queryByRole('button', { name: /相克规则/ })).toBeNull();
  });
});
