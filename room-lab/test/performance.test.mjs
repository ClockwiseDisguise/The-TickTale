import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOfficialRegistry } from '../../packages/characters/src/index.ts';
import { scriptFeasibility, scriptPlayerLimit } from '../../packages/core/src/index.ts';
import { createGameSession } from '../../packages/room/src/index.ts';
import { commandStateMarker } from '../../packages/room/src/command-state.ts';
import { createTestRandom } from '../../packages/room/test/test-kit.ts';

const registry = createOfficialRegistry();
const small = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
const large = [...small, 'chef', 'empath', 'monk', 'soldier', 'mayor', 'slayer', 'butler', 'saint', 'spy', 'scarlet-woman'];
const full = [...large, 'virgin', 'ravenkeeper', 'undertaker', 'recluse'];
const script = { roles: full, minPlayers: 5, maxPlayers: 15 };

function timings(samples) {
  const ordered = samples.toSorted((a, b) => a - b);
  const percentile = p => ordered[Math.ceil(p * ordered.length) - 1].toFixed(3);
  return `n=${ordered.length} median=${percentile(.5)} ms p95=${percentile(.95)} ms`;
}

// Alternate both paths in one process. The comparison excludes React rendering.
test('editor analysis preserves player limits and visible hints', t => {
  const drafts = Array.from({ length: full.length }, (_, index) => ({ ...script, roles: full.slice(0, index + 1) }));
  const separate = draft => {
    const limit = scriptPlayerLimit(draft, registry);
    return scriptFeasibility({ ...draft, maxPlayers: limit ?? 15 }, registry);
  };
  const shared = draft => scriptFeasibility(draft, registry);
  for (const draft of drafts) {
    const result = shared(draft);
    const limit = scriptPlayerLimit(draft, registry);
    assert.equal(result.playerLimit, limit);
    const visible = analysis => analysis.players.filter(row => row.players <= (limit ?? 15));
    const reference = separate(draft);
    assert.deepEqual(visible(result), visible(reference));
    assert.deepEqual(result.requirementGaps, reference.requirementGaps);
  }
  const measure = fn => {
    const start = performance.now();
    for (const draft of drafts) fn(draft);
    return performance.now() - start;
  };
  const baseline = [], current = [];
  for (let i = 0; i < 105; i++) {
    if (i % 2) { current.push(measure(shared)); baseline.push(measure(separate)); }
    else { baseline.push(measure(separate)); current.push(measure(shared)); }
  }
  t.diagnostic(`editor ${drafts.length} picks, separate ${timings(baseline.slice(5))}`);
  t.diagnostic(`editor ${drafts.length} picks, shared ${timings(current.slice(5))}`);
});

let nextId = 0;
const host = { kind: 'storyteller' };

test('measure pre-command change detection as the journal grows', async t => {
  const gameId = 'journal-cost';
  const session = createGameSession({ gameId, roomId: 'journal-sample', registry, random: createTestRandom(1) });
  try {
    const seats = large.map((role, index) => ({ role, seat: index + 1 }));
    await session.start({ gameId, seats, script, options: { spectatorVisibility: 'public' } });
    const { journal, ...rest } = session.state;
    assert.ok(journal.entries.length);
    // Repeat real deal entries only in detached samples. Never append them to the live game.
    for (const length of [100, 1000, 5000]) {
      const entries = Array.from({ length }, (_, index) => ({
        ...journal.entries[index % journal.entries.length], seq: index + 1, id: 'sample-' + index,
      }));
      const sample = { ...rest, journal: { ...journal, entries } };
      const measure = fn => {
        const durations = [];
        for (let i = 0; i < 45; i++) {
          const start = performance.now();
          fn(sample);
          durations.push(performance.now() - start);
        }
        return timings(durations.slice(5));
      };
      t.diagnostic(`${length} entries, full JSON ${measure(JSON.stringify)}`);
      t.diagnostic(`${length} entries, marker ${measure(commandStateMarker)}`);
    }
  } finally { session.close(); }
});

async function runRoom(roles) {
  const gameId = 'sample-' + ++nextId;
  const session = createGameSession({
    gameId, roomId: 'room-' + gameId, registry, random: createTestRandom(1), manualProgression: true,
  });
  try {
    const seats = roles.map((role, index) => ({ role, seat: index + 1 }));
    const start = performance.now();
    await session.start({ gameId, seats, script, options: { spectatorVisibility: 'public' } });
    const dealt = performance.now();
    assert.equal(session.lifecycle, 'ready');
    session.snapshot(host);
    for (const { seat } of seats) session.snapshot({ kind: 'player', seat });
    const projected = performance.now();
    await session.dispatch({ type: 'forceEnd', winner: 'good', reason: '性能采样' }, host);
    const finished = performance.now();
    assert.equal(session.lifecycle, 'ended');
    return { start: dealt - start, snapshots: projected - dealt, forceEnd: finished - projected };
  } finally { session.close(); }
}

test('independent sessions deal, project each viewer and close', async t => {
  for (const roles of [small, large]) {
    for (let i = 0; i < 5; i++) await runRoom(roles);
    const samples = [];
    for (let i = 0; i < 40; i++) samples.push(await runRoom(roles));
    for (const operation of ['start', 'snapshots', 'forceEnd']) {
      t.diagnostic(`${roles.length} seats ${operation} ${timings(samples.map(row => row[operation]))}`);
    }
  }
  const concurrent = [];
  const cpu = process.cpuUsage();
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    await Promise.all([small, large, small, large].map(runRoom));
    concurrent.push(performance.now() - start);
  }
  const used = process.cpuUsage(cpu);
  t.diagnostic(`4 rooms ${timings(concurrent)}, total CPU ${(used.user + used.system) / 1000} ms`);
  t.diagnostic(`Node ${process.version}, end-of-run heap ${(process.memoryUsage().heapUsed / 1024 ** 2).toFixed(1)} MiB`);
});
