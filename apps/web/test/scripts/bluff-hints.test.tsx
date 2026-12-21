// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ScriptHints } from '../../src/features/scripts/ScriptHints';
import { SetupIssues, readyToDistribute } from '../../src/features/game/preparation/SetupFeedback';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

const occupied = ['Soldier', 'Mayor', 'Monk', 'Slayer', 'Virgin', 'Poisoner', 'Imp'];

it('工坊提示伪装可能不足的可开局人数，常规五六人局不提示', () => {
  const roles = [...occupied, 'Saint', 'Chef'].map(id => id.toLowerCase());
  const hints = (ids: string[]) => <ScriptHints roles={ids} minPlayers={5} maxPlayers={7} unavailable={[]} />;
  const { rerender } = render(hints(roles));
  expect(screen.getByText(/按标准配比，7 人可能凑不齐 3 个伪装/)).toBeTruthy();
  rerender(hints([...roles, 'empath']));
  expect(screen.queryByText(/凑不齐/)).toBeNull();
});

it('完整预设只向说书人提示实际剩余数量，不影响发牌', () => {
  const host = hostSnapshot({ phase: 'setup' });
  const script = { ...host.script!, roles: [...occupied, 'Chef', 'Saint'] };
  const secretSeats = host.secretSeats.map((seat, i) => ({ ...seat, presetRole: occupied[i]! }));
  const ready = { ...host, script, secretSeats };
  const { rerender } = render(<SetupIssues snapshot={ready} />);
  expect(screen.getByText(/首夜将发放 2 个伪装/)).toBeTruthy();
  expect(readyToDistribute(ready)).toBe(true);
  rerender(<SetupIssues snapshot={{ ...ready, script: { ...script, roles: occupied } }} />);
  expect(screen.getByText(/首夜将跳过伪装发放/)).toBeTruthy();
  rerender(<SetupIssues snapshot={playerSnapshot({ phase: 'setup', script })} />);
  expect(screen.queryByText(/伪装/)).toBeNull();
});
