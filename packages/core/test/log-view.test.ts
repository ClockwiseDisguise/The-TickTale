import { describe, expect, it } from 'vitest';
import { appendLogEntry, sealLog } from '../src/log/game-log.js';
import { visibleLogEntries } from '../src/log/log-view.js';
import type { LogViewer } from '../src/log/log-view.js';
import type { GameState } from '../src/domain/game-state.js';
import { testState } from './night-test-kit.js';

/**
 * 过滤矩阵（Logging.md §2.5）：说书人 / 玩家 / 旁观者两态 / 封卷 / afterSeq。
 * 追加与封卷本身的单测在 `game-log.test.ts`。
 */

/** 5 条各可见性的条目：1、5 公开；2 只有座位 2 可见；3 只有座位 3；4 仅说书人。 */
function loggedState(): GameState {
  const state = testState('day', 1);
  appendLogEntry(state, {
    source: { actor: 'plugin', seat: 2 },
    visibility: { scope: 'public' },
    type: 'publicClaim',
    data: { seat: 2, claim: '我是茶艺师' },
  });
  appendLogEntry(state, {
    source: { actor: 'plugin', seat: 2 },
    visibility: { scope: 'player', seat: 2 },
    type: 'learn',
    data: { note: 'p2 的私密信息' },
  });
  appendLogEntry(state, {
    source: { actor: 'plugin', seat: 3 },
    visibility: { scope: 'player', seat: 3 },
    type: 'learn',
    data: { note: 'p3 的私密信息' },
  });
  appendLogEntry(state, {
    source: { actor: 'engine' },
    visibility: { scope: 'storyteller' },
    type: 'death',
    data: { seat: 4, tags: ['demon-ability'] },
  });
  state.phase = 'night';
  appendLogEntry(state, {
    source: { actor: 'engine' },
    visibility: { scope: 'public' },
    type: 'deathAnnounced',
    data: { seat: 4 },
  });
  return state;
}

function seqs(viewer: LogViewer, options?: { readonly afterSeq?: number }): number[] {
  return visibleLogEntries(loggedState().log, viewer, options).map((entry) => entry.seq);
}

describe('visibleLogEntries', () => {
  it('shows the storyteller everything', () => {
    expect(seqs({ kind: 'storyteller' })).toEqual([1, 2, 3, 4, 5]);
  });

  it('shows a player the public entries plus their own, and nothing else', () => {
    expect(seqs({ kind: 'player', seat: 2 })).toEqual([1, 2, 5]);
    expect(seqs({ kind: 'player', seat: 3 })).toEqual([1, 3, 5]);
  });

  it('shows a truth spectator everything and an ordinary spectator only the public entries', () => {
    expect(seqs({ kind: 'spectator', fullTruth: true })).toEqual([1, 2, 3, 4, 5]);
    expect(seqs({ kind: 'spectator', fullTruth: false })).toEqual([1, 5]);
  });

  it('releases every entry to every viewer once the log is sealed', () => {
    const state = loggedState();
    sealLog(state.log);

    const visible = (viewer: LogViewer) =>
      visibleLogEntries(state.log, viewer).map((entry) => entry.seq);
    expect(visible({ kind: 'player', seat: 3 })).toEqual([1, 2, 3, 4, 5]);
    expect(visible({ kind: 'spectator', fullTruth: false })).toEqual([1, 2, 3, 4, 5]);
  });

  it('honors afterSeq as an incremental cursor for any viewer', () => {
    expect(seqs({ kind: 'storyteller' }, { afterSeq: 3 })).toEqual([4, 5]);
    expect(seqs({ kind: 'player', seat: 2 }, { afterSeq: 1 })).toEqual([2, 5]);
    expect(seqs({ kind: 'player', seat: 2 }, { afterSeq: 5 })).toEqual([]);

    // 封卷放行全部条目后，游标照样生效。
    const state = loggedState();
    sealLog(state.log);
    expect(
      visibleLogEntries(state.log, { kind: 'spectator', fullTruth: false }, { afterSeq: 4 }).map(
        (entry) => entry.seq,
      ),
    ).toEqual([5]);
  });
});
