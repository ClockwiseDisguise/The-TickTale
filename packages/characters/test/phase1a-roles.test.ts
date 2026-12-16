import { describe, expect, it } from 'vitest';
import { puzzlemaster } from '../src/outsiders/puzzlemaster.js';
import { lleech } from '../src/demons/lleech.js';
import { ogre } from '../src/outsiders/ogre.js';
import { bountyHunter } from '../src/townsfolk/bounty-hunter.js';
import { phase1aFixture as fixture } from './phase1a-fixture.js';

const visit = (h: ReturnType<typeof fixture>, seat: number) => puzzlemaster.hooks.onPrivateVisit!(h.ctx(), { player: h.player(1), request: { type: 'puzzlemaster', question: String(seat) } });

describe('Puzzlemaster', () => {
  it('projects a private once-per-game visit using visible receipts only, including simulated use', async () => {
    const h = fixture(puzzlemaster, [{ type: 'puzzlemasterDemon', player: { seat: 3 } }]); h.state.phase = 'day';
    const project = () => puzzlemaster.dayAbilities?.project?.({ seat: 1, role: 'puzzlemaster', day: 1, entries: h.state.journal.entries,
      project: () => ({ abilities: [] }) });
    expect(project()?.abilities[0]?.remaining).toBe(1);
    await puzzlemaster.hooks.onPrivateVisit!(h.ctx().simulate('puzzlemaster', ['fake']), { player: h.player(1), request: { type: 'puzzlemaster', question: '2' } });
    expect(project()?.abilities[0]?.remaining).toBe(0); expect(h.ctx().state.usesRemaining?.puzzlemaster).toBeUndefined();
  });
  it('retains its own drunkenness after death, rejects dead guesses and ends it on role loss', async () => {
    const h = fixture(puzzlemaster, [[2]]); await h.first();
    expect(h.status(2).drunk).toBe(true);
    await h.kill(1); expect(h.status(2).drunk).toBe(true);
    h.state.phase = 'day'; await visit(h, 2); expect(h.received()).toEqual([]);
    await h.ctx().changeRole(h.player(1), 'target'); expect(h.status(2).drunk).toBe(false);
  });
  it('correctly guesses its own drunk and privately learns a Demon only once', async () => {
    const h = fixture(puzzlemaster, [[2]]); await h.first(); h.state.phase = 'day';
    await visit(h, 2); await visit(h, 2);
    expect(h.received()).toEqual([{ type: 'puzzlemasterDemon', player: { seat: 5 } }]);
    expect(h.ctx().state.usesRemaining?.puzzlemaster).toBe(0);
  });
  it('guessing another source of drunkenness must identify a non-Demon', async () => {
    const h = fixture(puzzlemaster, [[2], { type: 'puzzlemasterDemon', player: { seat: 3 } }]);
    await h.first(); await h.afflict(3, 'drunk'); h.state.phase = 'day'; await visit(h, 3);
    expect(h.received()).toEqual([{ type: 'puzzlemasterDemon', player: { seat: 3 } }]);
  });
  it('suspends and restores the ongoing effect when the source is poisoned', async () => {
    const h = fixture(puzzlemaster, [[2]]); await h.first(); const effect = await h.afflict(1, 'poisoned');
    expect(h.status(2).drunk).toBe(false); await h.end(effect); expect(h.status(2).drunk).toBe(true);
  });
  it('borrowed state is isolated and simulated setup never makes a player drunk', async () => {
    const h = fixture(puzzlemaster, [[2], [3]]);
    await puzzlemaster.hooks.onSetup!(h.bound('simulated')); expect(h.status(2).drunk).toBe(false);
    await puzzlemaster.hooks.onSetup!(h.bound('actual')); expect(h.status(3).drunk).toBe(true);
    expect(h.ctx().state.puzzlemaster).toBeUndefined();
  });
});

describe('Lleech', () => {
  it('poisons its chosen host, survives execution, and dies after the host', async () => {
    const h = fixture(lleech, [[2]]); await h.first(); expect(h.status(2).poisoned).toBe(true);
    await h.kill(1, true); expect(h.player(1).alive).toBe(true);
    await h.kill(2); expect(h.player(1).alive).toBe(false);
    expect(h.state.journal.entries.some(({event}) => event.type === 'death.resolved' && event.seat === 1 && event.hostSeat === 2)).toBe(true);
    expect(h.state.journal.entries.flatMap(e => e.event.type === 'life.changed' && !e.event.alive ? [e.event.seat] : [])).toEqual([2, 1]);
  });
  it('host poison pauses during drunkenness and death follows when the source recovers', async () => {
    const h = fixture(lleech, [[2]]); await h.first(); const effect = await h.afflict(1, 'drunk');
    expect(h.status(2).poisoned).toBe(false); await h.kill(2); expect(h.player(1).alive).toBe(true);
    await h.end(effect); expect(h.player(1).alive).toBe(false);
  });
  it('mid-game acquisition chooses a living host and still attacks that night', async () => {
    const h = fixture(lleech, [[2], [3]]); h.state.dayNumber = 2; await h.run();
    expect(h.status(2).poisoned).toBe(true); expect(h.player(3).alive).toBe(false);
  });
  it('losing the role removes only the host poison', async () => {
    const h = fixture(lleech, [[2]]); await h.first(); const external = await h.afflict(2, 'poisoned');
    await h.ctx().changeRole(h.player(1), 'target'); expect(h.status(2).poisoned).toBe(true);
    await h.end(external); expect(h.status(2).poisoned).toBe(false);
  });
});

describe('Ogre', () => {
  it.each(['drunk', 'poisoned'] as const)('changes alignment even when %s without a private alignment receipt', async kind => {
    const h = fixture(ogre, [[4]]); await h.afflict(1, kind); await h.first();
    expect(h.player(1).alignment).toBe('evil'); expect(h.received()).toEqual([]);
    await h.ctx(4).changeAlignment(h.player(4), 'good'); expect(h.player(1).alignment).toBe('evil');
  });
  it('simulation never changes alignment; borrowed Ogre does', async () => {
    const h = fixture(ogre, [[4], [4]]); await ogre.hooks.onFirstNight!(h.bound('simulated'));
    expect(h.player(1).alignment).toBe('good'); await ogre.hooks.onFirstNight!(h.bound('actual'));
    expect(h.player(1).alignment).toBe('evil');
  });
});

describe('Bounty Hunter', () => {
  it('stops giving new information after every eligible evil was already shown', async () => {
    const h = fixture(bountyHunter, [{ type: 'bountyHunterPlayer', player: { seat: 4 } }]);
    await h.first(); await h.kill(4); h.state.dayNumber = 1; await h.run(); await h.kill(5); h.state.dayNumber = 2;
    await expect(h.run()).resolves.toBeUndefined(); expect(h.received()).toHaveLength(2);
  });
  it('learns a new evil after its current target dies without repeating targets', async () => {
    const h = fixture(bountyHunter, [{ type: 'bountyHunterPlayer', player: { seat: 4 } }, { type: 'bountyHunterPlayer', player: { seat: 5 } }]);
    await h.first(); await h.kill(4); h.state.dayNumber = 1; await h.run();
    expect(h.received()).toEqual([{ type: 'bountyHunterPlayer', player: { seat: 4 } }, { type: 'bountyHunterPlayer', player: { seat: 5 } }]);
  });
  it('a poisoned false target dying advances the information chain', async () => {
    const h = fixture(bountyHunter, [{ type: 'bountyHunterPlayer', player: { seat: 2 } }, { type: 'bountyHunterPlayer', player: { seat: 5 } }]);
    const effect = await h.afflict(1, 'poisoned'); await h.first(); await h.kill(2); await h.end(effect);
    h.state.dayNumber = 1; await h.run(); expect(h.received()).toHaveLength(2);
  });
});
