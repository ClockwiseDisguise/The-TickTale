import { describe, expect, it } from 'vitest';
import { appendLogEntry, LogEntryError, sealLog } from '../src/log/game-log.js';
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

  it('only accepts JSON payloads at the type level', () => {
    // Date 能过 structuredClone，却过不了 protocol 的 z.json()；
    // 收窄到 LogData 后，这类载荷在写入处就被类型层挡住。
    // @ts-expect-error 日志载荷必须是 JSON 值
    const withDate: LogEntryInput = { ...input(), data: { at: new Date() } };
    // @ts-expect-error undefined 不是 JSON 值
    const withUndefined: LogEntryInput = { ...input(), data: { info: undefined } };
    void withDate;
    void withUndefined;
  });

  it('rejects types outside the shared protocol charset, before mutating the log', () => {
    const state = testState('day', 1);

    for (const type of ['', 'Learn', '1note', 'slayer.shot', 'learn ', 'a'.repeat(65)]) {
      expect(() => appendLogEntry(state, { ...input(), type }), JSON.stringify(type))
        .toThrow(LogEntryError);
    }
    expect(state.log.entries).toHaveLength(0);
  });

  it('accepts engine and plugin-defined types inside the charset', () => {
    const state = testState('day', 1);

    for (const type of ['learn', 'deathAnnounced', 'a', 'slayerShot', 'goblin-claim', 'note_1', 'a'.repeat(64)]) {
      expect(appendLogEntry(state, { ...input(), type }).type, type).toBe(type);
    }
    expect(state.log.entries).toHaveLength(7);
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
