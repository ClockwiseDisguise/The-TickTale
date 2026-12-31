// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { hostSnapshot } from '../fixtures/snapshots';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = {
  id: 'seat-count', title: '座位人数', viewer: 'storyteller', mode: 'created',
  profile: { id: 'host', username: 'host', displayName: '说书人', email: '', createdAt: 1 },
};

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function mount(snapshot: RoomSnapshot, commands: Command[], simulation = false) {
  render(<SettingsPanel
    simulation={simulation}
    room={room}
    snapshot={snapshot}
    send={command => { commands.push(command); return true; }}
    begin={() => {}}
    now={0}
    confirm={() => {}}
    distribute={() => {}}
  />);
}

it('keeps edits local until the seat count is explicitly confirmed', () => {
  const commands: Command[] = [];
  const base = hostSnapshot({ phase: 'setup' });
  mount({ ...base, seats: base.seats.map((seat, index) => index === 6 ? { ...seat, playerId: undefined } : seat) }, commands);
  expect(screen.queryByRole('button', { name: /添加座位/ })).toBeNull();
  const input = screen.getByRole('spinbutton', { name: '座位人数' });
  fireEvent.change(input, { target: { value: '9' } });
  fireEvent.blur(input);
  expect(commands).toEqual([]);
  expect((input as HTMLInputElement).value).toBe('9');
  fireEvent.click(screen.getByRole('button', { name: '确认座位人数' }));
  expect(commands).toEqual([{ type: 'setSeatCount', value: 9 }]);
});


it('allows clipping virtual seats while preserving the highest occupied human seat', () => {
  const commands: Command[] = [];
  const base = hostSnapshot({ phase: 'setup' });
  const last = base.seats[6]!;
  mount({ ...base, roomMembers: [{ id: last.playerId!, seat: 7, name: 'AI', aiControlled: true, host: false, storyteller: false, self: false }] }, commands);
  const input = screen.getByRole('spinbutton', { name: '座位人数' }) as HTMLInputElement;
  expect(input.min).toBe('6');
  fireEvent.change(input, { target: { value: '6' } });
  fireEvent.click(screen.getByRole('button', { name: '确认座位人数' }));
  expect(commands).toEqual([{ type: 'setSeatCount', value: 6 }]);
});

it('allows a full simulation to shrink down to the script minimum', () => {
  const commands: Command[] = [];
  const state = hostSnapshot({ phase: 'setup' });
  mount({ ...state, script: { ...state.script!, minPlayers: 6 } }, commands, true);
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: '座位人数' }).min).toBe('6');
  fireEvent.click(screen.getByRole('button', { name: '减少座位' }));
  expect(commands).toEqual([{ type: 'setSeatCount', value: 6 }]);
});

it('steps one seat at a time and stops at occupied human seats and script limits', () => {
  const commands: Command[] = [];
  const state = hostSnapshot({ phase: 'setup' });
  mount(state, commands);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '减少座位' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '增加座位' }));
  cleanup();
  mount({ ...state, script: { ...state.script!, maxPlayers: 8 },
    seats: [...state.seats, { ...state.seats[6]!, id: 's8', number: 8, playerId: undefined }] }, commands);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '增加座位' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '减少座位' }));
  expect(commands).toEqual([{ type: 'setSeatCount', value: 8 }, { type: 'setSeatCount', value: 7 }]);
});

it('refuses to shrink below an occupied seat and keeps out-of-range input local', () => {
  const commands: Command[] = [];
  mount(hostSnapshot({ phase: 'setup' }), commands);
  const input = screen.getByRole('spinbutton', { name: '座位人数' }) as HTMLInputElement;
  expect(input.min).toBe('7');
  fireEvent.change(input, { target: { value: '6' } });
  fireEvent.blur(input);
  expect(commands).toEqual([]);
  expect(input.value).toBe('6');
  expect((screen.getByRole('button', { name: '确认座位人数' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input, { target: { value: '15' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(commands).toEqual([{ type: 'setSeatCount', value: 15 }]);
});
