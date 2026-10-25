import { describe, expect, it } from 'vitest';
import { appendLogEntry, sealLog } from '../src/log/game-log.js';
import type { LogEntryInput } from '../src/log/game-log.js';
import type { LogSource, LogVisibility } from '../src/log/log-entry.js';
import { testState } from './night-test-kit.js';

/**
 * 追加与封卷的单测（Logging.md §2.7）：seq 单调、day/phase 快照、输入原样
 * 落条目。按查看者过滤的矩阵在 `log-view.test.ts`。
 */

const input = (overrides: Partial<LogEntryInput> = {}): LogEntryInput => ({
  source: { actor: 'plugin', seat: 2 },
  visibility: { scope: 'player', seat: 2 },
  type: 'learn',
  data: { type: 'character', character: 'washerwoman' },
  ...overrides,
});

describe('appendLogEntry', () => {
  it('stamps seq from 1 and keeps it monotonic across appends', () => {
    const state = testState('day', 1);

    const first = appendLogEntry(state, input());
    const second = appendLogEntry(state, input());

    expect(first.seq).toBe(1);
    expect(second.seq).toBe(2);
    expect(state.log.entries.map((entry) => entry.seq)).toEqual([1, 2]);
  });

  it('snapshots day and phase at append time, not read time', () => {
    const state = testState('day', 1);

    const duringDay = appendLogEntry(state, input());
    state.phase = 'night';
    const duringNight = appendLogEntry(state, input());
    state.dayNumber = 2;
    state.phase = 'day';
    const nextDay = appendLogEntry(state, input());

    expect([duringDay, duringNight, nextDay].map((entry) => [entry.day, entry.phase])).toEqual([
      [1, 'day'],
      [1, 'night'],
      [2, 'day'],
    ]);
  });

  it('copies the input fields verbatim; core does not interpret data', () => {
    const state = testState('day', 1);
    const visibility: LogVisibility = { scope: 'public' };
    const source: LogSource = { actor: 'engine' };
    const data = { seat: 3, claim: '我是茶艺师' };

    const entry = appendLogEntry(state, { source, visibility, type: 'publicClaim', data });

    expect(entry).toEqual({
      seq: 1,
      day: 1,
      phase: 'day',
      visibility,
      source,
      type: 'publicClaim',
      data,
    });
  });

  it('appends into state.log, so callers holding the log see the growth', () => {
    const state = testState('night', 0);
    const log = state.log;

    appendLogEntry(state, input());

    expect(log.entries).toHaveLength(1);
  });
});

describe('sealLog', () => {
  it('flips sealed without touching entries', () => {
    const state = testState('day', 1);
    appendLogEntry(state, input());

    sealLog(state.log);

    expect(state.log.sealed).toBe(true);
    expect(state.log.entries).toHaveLength(1);
  });
});
