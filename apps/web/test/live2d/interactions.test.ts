// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import type { L2D } from 'l2d';
import { afterEach, expect, it, vi } from 'vitest';
import { startInteractions, type MascotConfig } from '../../src/features/live2d/interactions';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function setup(id: number) {
  const config: MascotConfig = JSON.parse(readFileSync('../../public/live2d/' + id + '/' + id + '.model3.json', 'utf8'));
  const files = Object.fromEntries(Object.entries(config.FileReferences.Motions)
    .map(([name, entries]) => [name, entries.map(e => e.File)]));
  const player = {
    getMotions: () => files, on: vi.fn(), playMotion: vi.fn(), setExpression: vi.fn(),
    getHitAreaBounds: vi.fn(),
  };
  const control = startInteractions(player as unknown as L2D, config);
  function tap(name: string) {
    player.getHitAreaBounds.mockReturnValue([{ name, x: 0, y: 0, w: 1, h: 1 }]);
    control.tap(0.5, 0.5);
  }
  return { files, player, control, tap, end: player.on.mock.calls[0]![1] };
}

it.each([1, 2, 3])('provides scheduled idle motions without native autoplay for model %i', id => {
  const { files } = setup(id);
  expect(files.Idle).toBeUndefined();
  expect(files.RelaxedIdle?.length).toBeGreaterThan(0);
  expect(Object.values(files).flat().every(file => file?.trim())).toBe(true);
});

it('resets a swing and cancels delayed commands when disposed', () => {
  vi.useFakeTimers();
  const { tap, control, player } = setup(1);
  expect(player.setExpression).toHaveBeenCalledWith('开');
  tap('左侧秋千');
  expect(player.setExpression).toHaveBeenLastCalledWith('拽秋千1');
  vi.advanceTimersByTime(750);
  expect(player.setExpression).toHaveBeenLastCalledWith('拽秋千回正');
  tap('右侧秋千');
  control.dispose();
  vi.runAllTimers();
  expect(player.setExpression).toHaveBeenLastCalledWith('拽秋千2');
});

it('uses draw conditions, preserves file indices and resets on the matching motion end', () => {
  const { tap, player, files, end } = setup(2);
  expect(player.playMotion).toHaveBeenCalledWith('Start', 0, 3);
  tap('手机');
  expect(player.setExpression).toHaveBeenLastCalledWith('expression10.exp3');
  files['抽卡#8']![0] = '';
  vi.spyOn(Math, 'random').mockReturnValue(0);
  tap('抽卡结果');
  expect(player.playMotion).toHaveBeenLastCalledWith('抽卡#8', 1, 3);
  end('RelaxedIdle', 0);
  expect(player.setExpression).toHaveBeenLastCalledWith('expression10.exp3');
  end('抽卡#8', 1);
  expect(player.setExpression).toHaveBeenLastCalledWith('expression0.exp3');
});

it('supports expression-only taps, foreground motions and shortcuts', () => {
  const { tap, player, end } = setup(3);
  tap('右侧后发');
  expect(player.setExpression).toHaveBeenLastCalledWith('expression2.exp3');
  tap('左侧后发');
  expect(player.playMotion).toHaveBeenLastCalledWith('表情组', 2, 3);
  end('表情组', 2);
  expect(player.playMotion).toHaveBeenLastCalledWith('表情组', 0, 3);
  tap('');
  expect(player.setExpression).toHaveBeenLastCalledWith('expression3.exp3');
});

it.each([1, 2, 3])('waits after startup and after each completed idle for model %i', id => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const { player, end, control } = setup(id);
  if (id === 2) {
    vi.advanceTimersByTime(120_000);
    expect(player.playMotion).toHaveBeenCalledOnce();
    end('Start', 0);
    player.playMotion.mockClear();
  }
  vi.advanceTimersByTime(89_999);
  expect(player.playMotion).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(player.playMotion).toHaveBeenCalledWith('RelaxedIdle', expect.any(Number), 1);
  vi.advanceTimersByTime(120_000);
  expect(player.playMotion).toHaveBeenCalledOnce();
  end('RelaxedIdle', player.playMotion.mock.calls[0]![1]);
  vi.advanceTimersByTime(89_999);
  expect(player.playMotion).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  expect(player.playMotion).toHaveBeenCalledTimes(2);
  end('RelaxedIdle', player.playMotion.mock.calls[1]![1]);
  control.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

it('restarts the idle delay after a tap and waits for the foreground sequence to finish', () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const { player, tap, end, control } = setup(3);
  vi.advanceTimersByTime(59_000);
  tap('右侧后发');
  vi.advanceTimersByTime(59_000);
  expect(player.playMotion).not.toHaveBeenCalled();
  tap('左侧后发');
  vi.advanceTimersByTime(120_000);
  expect(player.playMotion).toHaveBeenCalledOnce();
  end('表情组', 2);
  end('表情组', 0);
  vi.advanceTimersByTime(59_999);
  expect(player.playMotion).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(player.playMotion).toHaveBeenLastCalledWith('RelaxedIdle', 0, 1);
  control.dispose();
});
