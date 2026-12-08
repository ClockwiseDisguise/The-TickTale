import { effectStatus } from './effect-fixture.js';
import { describe, expect, it } from 'vitest';
import { recordGameEvent, nominate, projectGameView, resolveJournalViewer, revealJournal, settleExecution } from '../src/index.js';
import type { GameViewer } from '../src/index.js';
import { makeDayKit, waitForDecisions } from './day-test-kit.js';
import { testPlayer, testState } from './night-test-kit.js';

function projectionState() {
  const state = testState('night', 1, [
    testPlayer(3, {
      role: 'imp', alignment: 'evil', alive: false, votes: 1,
      status: effectStatus('poisoned'),
    }),
    testPlayer(1, {
      role: 'drunk',
      status: effectStatus('drunk'),
    }),
    testPlayer(2, { role: 'soldier', alive: false, votes: 0 }),
  ]);
  state.dayState.nominations.push({ nominator: 1, nominee: 2, votes: 1, result: 'rejected' });
  recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat:2,alive:false}});
  recordGameEvent(state,{audience:{kind:'seat',seat:1},event:{type:'information.received',recipientSeat:1,channel:'ability',actualMessage:{type:'evilNeighborCount',count:2}}});
  recordGameEvent(state,{audience:{kind:'seat',seat:2},event:{type:'information.received',recipientSeat:2,channel:'ability',actualMessage:{type:'evilNeighborCount',count:2}}});
  recordGameEvent(state,{audience:{kind:'truth'},event:{type:'life.changed',seat:3,alive:false}});
  recordGameEvent(state,{audience:{kind:'public'},event:{type:'public.claim',seat:1,claim:{type:'statement',text:'test claim'}}});
  return state;
}

describe('projectGameView', () => {
  it('shows public spectators only announced life and public logs in seat order', () => {
    const view = projectGameView(projectionState(), { kind: 'spectator' });
    expect(view.kind).toBe('public');
    expect(view.players).toEqual([
      { seat: 1, alive: true }, { seat: 2, alive: false, deadVoteAvailable: true }, { seat: 3, alive: true },
    ]);
    expect(view.journal.map((entry) => entry.seq)).toEqual([1, 2]);
    expect(view).not.toHaveProperty('self');
    expect(JSON.stringify(view)).not.toContain('imp');
    expect(JSON.stringify(view)).not.toContain('drunk');
  });

  it('gives players their delivered identity and logs without their true maladies', () => {
    const view = projectGameView(projectionState(), { kind: 'player', seat: 1 }, {
      playerKnowledge: new Map([
        [1, { role: 'washerwoman', alignment: 'good' }],
        [2, { role: 'soldier', alignment: 'good' }],
      ]),
    });
    expect(view.kind).toBe('player');
    if (view.kind !== 'player') throw new Error('expected player view');
    expect(view.self).toEqual({ seat: 1, identity: { role: 'washerwoman', alignment: 'good' } });
    expect(view.journal.map((entry) => entry.seq)).toEqual([1, 2, 3]);
    expect(JSON.stringify(view)).not.toContain('drunk');
    expect(JSON.stringify(view)).not.toContain('soldier');
  });

  it('leaves identity unknown when no knowledge was supplied, including for a dead player', () => {
    const view = projectGameView(projectionState(), { kind: 'player', seat: 3 });
    if (view.kind !== 'player') throw new Error('expected player view');
    expect(view.self).toEqual({ seat: 3, identity: null });
    expect(view.players[2]).toEqual({ seat: 3, alive: true });
    expect(JSON.stringify(view)).not.toContain('imp');
  });

  it('projects a storyteller truth snapshot with JSON-safe unlimited votes', () => {
    const view = projectGameView(projectionState(), { kind: 'storyteller' });
    expect(view.kind).toBe('storyteller');
    expect(view.players).toEqual([
      { seat: 1, alive: true, role: 'drunk', alignment: 'good', votes: 'unlimited', status: { drunk: true, poisoned: false } },
      { seat: 2, alive: false, role: 'soldier', alignment: 'good', votes: 0, status: { drunk: false, poisoned: false } },
      { seat: 3, alive: false, role: 'imp', alignment: 'evil', votes: 1, status: { drunk: false, poisoned: true } },
    ]);
    expect(view.journal.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(JSON.parse(JSON.stringify(view)).players[0].votes).toBe('unlimited');
  });

  it('uses the frozen setup to select a truth spectator view', () => {
    const state = projectionState();
    const truthState = { ...state, setup: { spectatorVisibility: 'storyteller' as const } };
    expect(projectGameView(truthState, { kind: 'spectator' })).toEqual(
      projectGameView(truthState, { kind: 'storyteller' }),
    );
    expect(projectGameView(state, { kind: 'spectator' }).kind).toBe('public');
  });

  it('does not accept spectator privilege flags from the viewer', () => {
    const viewer = { kind: 'spectator' as const, fullTruth: true };
    const view = projectGameView(projectionState(), viewer);
    expect(view.kind).toBe('public');
    expect(view.journal.map((entry) => entry.seq)).toEqual([1, 2]);
  });

  it('updates public life only on a public announcement, including revival and repeat deaths', () => {
    const state = projectionState();
    // 真实复活及其私密日志都不能提前恢复桌面上的存活标记。
    state.players[2]!.alive = true;
    recordGameEvent(state,{audience:{kind:'truth'},event:{type:'life.changed',seat:2,alive:true}});
    expect(projectGameView(state, { kind: 'spectator' }).players[1]!.alive).toBe(false);
    recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat:2,alive:true}});
    expect(projectGameView(state, { kind: 'spectator' }).players[1]!.alive).toBe(true);
    recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat:2,alive:false}});
    expect(projectGameView(state, { kind: 'spectator' }).players[1]!.alive).toBe(false);
  });

  it('rejects private audiences on public announcements before append',()=>{
    const state=projectionState();
    expect(()=>recordGameEvent(state,{audience:{kind:'seat',seat:3},event:{type:'life.announced',seat:3,alive:false}})).toThrow();
    expect(projectGameView(state,{kind:'player',seat:3}).players[2]!.alive).toBe(true);
  });

  it('applies afterSeq to logs without losing earlier public life announcements', () => {
    const view = projectGameView(projectionState(), { kind: 'player', seat: 1 }, { afterSeq: 2 });
    expect(view.journal.map((entry) => entry.seq)).toEqual([3]);
    expect(view.players[1]).toEqual({ seat: 2, alive: false, deadVoteAvailable: true });
  });

  it('projects completed day progress and the final verdict', () => {
    const state = projectionState();
    state.status = 'ended';
    state.verdict = { winner: 'good', reason: 'demons-eliminated' };
    state.dayState.pendingExecution = 2;
    const view = projectGameView(state, { kind: 'spectator' });
    expect(view).toMatchObject({
      gameId: 'game-1', phase: 'night', dayNumber: 1, status: 'ended',
      verdict: { winner: 'good', reason: 'demons-eliminated' },
      dayState: { nominations: [{ nominator: 1, nominee: 2, votes: 1, result: 'rejected' }], pendingExecution: 2 },
    });
  });

  it('projects a real day nomination and execution without disclosing the private death record', async () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const kit = makeDayKit(state, []);
    const nomination = nominate(state, { nominator: 1, nominee: 2 }, { bus: kit.bus, gateway: kit.gateway });
    const decisions = await waitForDecisions(kit.gateway, 3);
    for (const decision of decisions) kit.gateway.answer(decision.id, 'inFavor');
    await nomination;

    const before = projectGameView(state, { kind: 'spectator' });
    expect(before.dayState).toEqual({
      nominations: [{ nominator: 1, nominee: 2, votes: 3, result: 'passed' }],
      pendingExecution: 2,
      dayEnded: false,
    });
    await settleExecution(state, { bus: kit.bus, deathResolver: kit.deathResolver });
    const after = projectGameView(state, { kind: 'spectator' });
    expect(after.players[1]).toEqual({ seat: 2, alive: false, deadVoteAvailable: true });
    expect(after.dayState.pendingExecution).toBeNull();
    expect(after.journal.map((entry) => entry.event.type)).toEqual([
      'nomination.made', 'vote.cast', 'vote.settled', 'execution.resolved', 'life.announced',
    ]);
    expect(before.players[1]).toEqual({ seat: 2, alive: true });
    expect(before.dayState.pendingExecution).toBe(2);
  });

  it('releases sealed logs without granting storyteller fields to a public spectator', () => {
    const state = projectionState();
    revealJournal(state.journal);
    const view = projectGameView(state, { kind: 'spectator' });
    expect(view.kind).toBe('public');
    expect(view.journal.map((entry) => entry.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(view.players[2]).toEqual({ seat: 3, alive: true });
    expect(projectGameView(state, { kind: 'spectator' }, { afterSeq: 3 }).journal.map((entry) => entry.seq)).toEqual([4, 5]);
  });

  it('supports an empty public snapshot', () => {
    const view = projectGameView(testState('night', 0), { kind: 'spectator' });
    expect(view.players).toEqual([]);
    expect(view.journal).toEqual([]);
    expect(view.verdict).toBeNull();
  });

  it('skips log projection with withJournal false while keeping the rest of the view', () => {
    const view = projectGameView(projectionState(), { kind: 'spectator' }, { withJournal: false });
    expect(view.journal).toEqual([]);
    expect(view.players).toEqual([
      { seat: 1, alive: true }, { seat: 2, alive: false, deadVoteAvailable: true }, { seat: 3, alive: true },
    ]);
    expect(view.gameId).toBe('game-1');
  });

  it('uses the supplied publicAlive table instead of replaying announcements', () => {
    const publicAlive = new Map([[1, false], [2, true], [3, true]]);
    const view = projectGameView(projectionState(), { kind: 'spectator' }, { publicAlive, withJournal: false });
    expect(view.players).toEqual([
      { seat: 1, alive: false, deadVoteAvailable: true }, { seat: 2, alive: true }, { seat: 3, alive: true },
    ]);
  });

  it('treats seats missing from publicAlive as alive', () => {
    const view = projectGameView(projectionState(), { kind: 'player', seat: 1 }, {
      publicAlive: new Map([[2, true]]), withJournal: false,
    });
    expect(view.players).toEqual([
      { seat: 1, alive: true }, { seat: 2, alive: true }, { seat: 3, alive: true },
    ]);
  });

  it('keeps storyteller truth independent from the publicAlive table', () => {
    const publicAlive = new Map([[1, true], [2, true], [3, true]]);
    const view = projectGameView(projectionState(), { kind: 'storyteller' }, { publicAlive });
    expect(view.players.map((player) => [player.seat, player.alive])).toEqual([
      [1, true], [2, false], [3, false],
    ]);
  });

  it.each([0, -1, 4, 1.5, NaN, Infinity, '1'])('rejects an invalid player seat %s', (seat) => {
    const viewer = { kind: 'player', seat } as GameViewer;
    expect(() => projectGameView(projectionState(), viewer)).toThrow(/invalid player seat/);
  });

  it.each([null, undefined, {}, { kind: 'public' }, { kind: 'admin' }])('rejects an invalid viewer %s', (viewer) => {
    expect(() => projectGameView(projectionState(), viewer as GameViewer)).toThrow(/invalid game viewer/);
  });

  it.each([{}, {seat:'2'}, {seat:1.5}])('rejects malformed announcements atomically %s',(data)=>{
    const state=projectionState();
    expect(()=>recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',alive:false,...data}} as never)).toThrow();
    expect(state.journal.entries).toHaveLength(5);
  });
  it('rejects announcements for a seat outside the game in projection',()=>{
    const state=projectionState();recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',seat:4,alive:false}});
    expect(()=>projectGameView(state,{kind:'spectator'})).toThrow(/invalid public life announcement/);
  });

  it('keeps earlier snapshots independent from future state and knowledge changes', () => {
    const state = projectionState();
    state.verdict = { winner: 'good', reason: 'manual' };
    const identity = { role: 'washerwoman', alignment: 'good' as const };
    const view = projectGameView(state, { kind: 'player', seat: 1 }, { playerKnowledge: new Map([[1, identity]]) });

    state.dayState.nominations[0] = { nominator: 1, nominee: 3, votes: 3, result: 'passed' };
    state.dayState.pendingExecution = 3;
    state.verdict = { winner: 'evil', reason: 'new' };
    expect(()=>Object.assign(state.journal.entries[1]!.event,{secret:9})).toThrow();
    state.journal.entries[4] = {...state.journal.entries[4]!,event:{type:'game.started'}};
    identity.role = 'empath';
    recordGameEvent(state, {
      audience:{kind:'public'},event:{type:'game.started'},
    });

    expect(view.dayState).toEqual({ nominations: [{ nominator: 1, nominee: 2, votes: 1, result: 'rejected' }], pendingExecution: null, dayEnded: false });
    expect(view.verdict).toEqual({ winner: 'good', reason: 'manual' });
    expect(view.journal.map((entry) => entry.event.type)).toEqual(['life.announced', 'information.received', 'public.claim']);
    expect(view.journal[1]!.event).toMatchObject({actualMessage:{type:'evilNeighborCount',count:2}});
    if (view.kind !== 'player') throw new Error('expected player view');
    expect(view.self.identity).toEqual({ role: 'washerwoman', alignment: 'good' });
  });

  it('prevents a caller from mutating authority through a returned truth snapshot', () => {
    const state = projectionState();
    state.verdict = { winner: 'good', reason: 'manual' };
    const view = projectGameView(state, { kind: 'storyteller' });
    const editable = view as unknown as {
      verdict: { winner: string };
      dayState: { nominations: { nominee: number }[]; pendingExecution: number | null };
      players: { role: string; status: { drunk: boolean } }[];
      journal: { audience:{kind:string};event:{alive:boolean};actorSeat?:number }[];
    };
    editable.verdict.winner = 'evil';
    editable.dayState.nominations[0]!.nominee = 3;
    editable.dayState.pendingExecution = 3;
    editable.players[0]!.role = 'imp';
    editable.players[0]!.status.drunk = false;
    editable.journal[3]!.event.alive=true;
    editable.journal[0]!.actorSeat=3;
    editable.journal[0]!.audience.kind='truth';
    editable.journal.splice(0, 1);

    expect(state.verdict).toEqual({ winner: 'good', reason: 'manual' });
    expect(state.dayState).toEqual({ nominations: [{ nominator: 1, nominee: 2, votes: 1, result: 'rejected' }], pendingExecution: null, executedToday: false, dayEnded: false });
    expect(state.players[1]!.role).toBe('drunk');
    expect(state.players[1]!.status.effects).toHaveLength(1);
    expect(state.journal.entries).toHaveLength(5);
    expect(state.journal.entries[3]!.event).toEqual({type:'life.changed',seat:3,alive:false});
    expect(state.journal.entries[0]!.actorSeat).toBeUndefined();
    expect(state.journal.entries[0]!.audience).toEqual({ kind: 'public' });
  });

  it('does not copy future private properties from domain objects or log metadata', () => {
    const state = projectionState();
    Object.assign(state, { privateField: 'hidden' });
    Object.assign(state.players[0]!, { privateField: 'hidden' });
    Object.assign(state.dayState, { privateField: 'hidden' });
    Object.assign(state.dayState.nominations[0]!, { privateField: 'hidden' });
    state.verdict = Object.assign({ winner: 'good' as const, reason: 'manual' }, { privateField: 'hidden' });
    expect(()=>Object.assign(state.journal.entries[0]!, {privateField:'hidden'})).toThrow();
    expect(()=>Object.assign(state.journal.entries[0]!.audience, { privateField: 'hidden' })).toThrow();
    const identity = { role: 'washerwoman', alignment: 'good' as const, privateField: 'hidden' };
    const options = { playerKnowledge: new Map([[1, identity]]) };
    for (const viewer of [{ kind: 'spectator' }, { kind: 'player', seat: 1 }, { kind: 'storyteller' }] as const) {
      expect(JSON.stringify(projectGameView(state, viewer, options))).not.toContain('privateField');
    }
  });

  it('resolves spectator truth from the setup and passes other viewers through', () => {
    const setup = projectionState().setup;
    const truth = { ...setup, spectatorVisibility: 'storyteller' as const };
    expect(resolveJournalViewer({ kind: 'spectator' }, truth)).toEqual({ kind: 'spectator', fullTruth: true });
    expect(resolveJournalViewer({ kind: 'spectator' }, setup)).toEqual({ kind: 'spectator', fullTruth: false });
    expect(resolveJournalViewer({ kind: 'player', seat: 2 }, truth)).toEqual({ kind: 'player', seat: 2 });
    expect(resolveJournalViewer({ kind: 'storyteller' }, truth)).toEqual({ kind: 'storyteller' });
  });
});
