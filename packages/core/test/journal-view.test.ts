import { describe, expect, it } from 'vitest';
import { recordGameEvent, revealJournal } from '../src/journal/index.js';
import { journalEntriesFor } from '../src/journal/index.js';
import type { JournalViewer } from '../src/journal/index.js';
import type { GameState } from '../src/domain/game-state.js';
import { testState } from './night-test-kit.js';

/**
 * 过滤矩阵（Logging.md §2.5）：说书人 / 玩家 / 旁观者两态 / 封卷 / afterSeq。
 * 追加与封卷本身的单测在 `game-log.test.ts`。
 */

/** 5 条各可见性的条目：1、5 公开；2 只有座位 2 可见；3 只有座位 3；4 仅说书人。 */
function loggedState(): GameState {
  const state = testState('day', 1);
  recordGameEvent(state,{audience:{kind:'public'},event:{type:'public.claim',seat:2,claim:{type:'statement',text:'test claim'}}});
  recordGameEvent(state,{audience:{kind:'seat',seat:2},event:{type:'information.received',recipientSeat:2,channel:'ability',actualMessage:{type:'evilNeighborCount',count:2}}});
  recordGameEvent(state,{audience:{kind:'seat',seat:3},event:{type:'information.received',recipientSeat:3,channel:'ability',actualMessage:{type:'evilNeighborCount',count:2}}});
  recordGameEvent(state,{audience:{kind:'truth'},event:{type:'life.changed',seat:4,alive:false}});
  state.phase = 'night';
  recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat:4,alive:false}});
  return state;
}

function seqs(viewer: JournalViewer, options?: { readonly afterSeq?: number }): number[] {
  return journalEntriesFor(loggedState().journal, viewer, options).map((entry) => entry.seq);
}

describe('journalEntriesFor', () => {
  it('shows the storyteller everything', () => {
    expect(seqs({ kind: 'storyteller' })).toEqual([1, 2, 3, 4, 5]);
  });

  it('shows a player the public entries plus their own, and nothing else', () => {
    expect(seqs({ kind: 'player', seat: 2 })).toEqual([1, 2, 3]);
    expect(seqs({ kind: 'player', seat: 3 })).toEqual([1, 2, 3]);
  });

  it('shows a truth spectator everything and an ordinary spectator only the public entries', () => {
    expect(seqs({ kind: 'spectator', fullTruth: true })).toEqual([1, 2, 3, 4, 5]);
    expect(seqs({ kind: 'spectator', fullTruth: false })).toEqual([1, 2]);
  });

  it('releases every entry to every viewer once the log is sealed', () => {
    const state = loggedState();
    revealJournal(state.journal);

    const visible = (viewer: JournalViewer) =>
      journalEntriesFor(state.journal, viewer).map((entry) => entry.seq);
    expect(visible({ kind: 'player', seat: 3 })).toEqual([1, 2, 3, 4, 5]);
    expect(visible({ kind: 'spectator', fullTruth: false })).toEqual([1, 2, 3, 4, 5]);
  });

  it('honors afterSeq as an incremental cursor for any viewer', () => {
    expect(seqs({ kind: 'storyteller' }, { afterSeq: 3 })).toEqual([4, 5]);
    expect(seqs({ kind: 'player', seat: 2 }, { afterSeq: 1 })).toEqual([2, 3]);
    expect(seqs({ kind: 'player', seat: 2 }, { afterSeq: 5 })).toEqual([]);

    // 封卷放行全部条目后，游标照样生效。
    const state = loggedState();
    revealJournal(state.journal);
    expect(
      journalEntriesFor(state.journal, { kind: 'spectator', fullTruth: false }, { afterSeq: 4 }).map(
        (entry) => entry.seq,
      ),
    ).toEqual([5]);
  });
});

it('makes ordinary projections identical despite hidden facts and raw action counters', () => {
  const left = testState('night', 0);
  const right = testState('night', 0);
  recordGameEvent(right, {
    audience: { kind: 'truth' }, actionId: 'hidden-a1',
    event: { type: 'action.started', abilityKey: 'kill', role: 'imp', mode: 'actual' },
  });
  for (const [game, actionId] of [[left, 'a1'], [right, 'a2']] as const) {
    recordGameEvent(game, {
      audience: { kind: 'seat', seat: 2 }, actionId,
      event: { type: 'information.received', recipientSeat: 2, channel: 'ability', actualMessage: { type: 'noMinions' } },
    });
  }
  expect(journalEntriesFor(left.journal, { kind: 'player', seat: 2 })).toEqual(journalEntriesFor(right.journal, { kind: 'player', seat: 2 }));
  expect(journalEntriesFor(right.journal, { kind: 'player', seat: 2 }, { afterSeq: 1 })).toEqual([]);
});
