import { describe, expect, it } from 'vitest';
import { createFloorManager } from '../../src/application/ai-player/runtime/floor-manager.js';
import { playerTiming } from '../../src/application/ai-player/runtime/player-timing.js';
import { planSpeechWake } from '../../src/application/ai-player/runtime/speech-wake-router.js';

function fixture() {
  let time = 0;
  const floor = createFloorManager(playerTiming, () => time, () => 0);
  floor.beginDay(1);
  let seq = 0;
  return {
    floor, at(ms: number) { time = ms; },
    say(speaker: number, target?: number, ai = true) {
      floor.observe({ seq: ++seq, speaker, targets: target ? [target] : [], addressed: target, ai, phase: 'D1' });
    },
  };
}
const living = { seat: 2, alive: true, fresh: false, unusedVote: false, aliveCount: 8, spoke: false, directlyAddressed: false };

describe('floor manager and human comfort', () => {
  it('wakes one listener on a general human line and preserves the AI chain across the interruption', () => {
    const roster = [1, 2, 3].map(seat => ({ seat, name: '玩家' + seat }));
    const plan = planSpeechWake({ senderId: '1', senderSeat: 1, text: '线索还不够。', ai: false },
      [2, 3].map(seat => ({ seat, playerId: String(seat), roleId: null, bluffRoleId: null, pushTarget: null,
        lastSpokeAt: seat === 2 ? 10 : undefined })), roster);
    expect(plan.wakes.map(wake => wake.playerId)).toEqual(['3']);
    const { floor, say, at } = fixture();
    say(2); say(3); say(2);
    say(1, undefined, false);
    expect(floor.breathing()).toBe(false);
    say(3);
    expect(floor.breathing()).toBe(true);
    say(1, undefined, false);
    at(1499);
    expect(floor.breathing()).toBe(true);
    at(1500);
    expect(floor.breathing()).toBe(false);
  });

  it('prevents repeated pushes after a third focus in four lines, while allowing the target to answer', () => {
    const { floor, say } = fixture();
    say(2, 1); say(3); say(4, 1); say(5, 1);
    expect(floor.canSpeak({ ...living, pushTarget: 1 })).toBe(false);
    expect(floor.hint(2)).toContain('1号');
    expect(floor.hint(1)).toBeUndefined();
    expect(floor.canSpeak({ ...living, seat: 1, directlyAddressed: true, from: 5 })).toBe(true);
    say(1); say(4);
    expect(floor.cooling(1)).toBe(true);
    say(5);
    expect(floor.cooling(1)).toBe(false);
  });

  it('redirects alternating daily focus only for proactive turns without suppressing answers', () => {
    const { floor, say } = fixture();
    say(2, 1); say(3); say(4, 1); say(5); say(6, 1); say(3);
    expect(floor.cooling(1)).toBe(false);
    expect(floor.hint(2, true)).toContain('1号');
    expect(floor.hint(2)).toBeUndefined();
    expect(floor.hint(1, true)).toBeUndefined();
    expect(floor.canSpeak({ ...living, directlyAddressed: true, from: 1 })).toBe(true);
    floor.beginDay(2);
    expect(floor.hint(2, true)).toBeUndefined();
  });

  it('breaks two reciprocal exchanges across six public turns and opens the floor to a third speaker', () => {
    const { floor, say } = fixture();
    say(1, 2, false); say(2, 1); say(4); say(1, 2, false); say(3); say(2, 1);
    expect(floor.priority()).toBeUndefined();
    expect(floor.canSpeak({ ...living, from: 1, directlyAddressed: true })).toBe(false);
    expect(floor.canSpeak(living)).toBe(false);
    expect(floor.canSpeak({ ...living, seat: 3 })).toBe(true);
    say(3); say(4); say(5); say(6);
    expect(floor.pairCooling(1, 2)).toBe(false);
  });

  it('reserves one reply for 18s or two public turns and carries only two published angles between days', () => {
    const { floor, say, at } = fixture();
    say(1, 2, false);
    at(17_999);
    expect(floor.priority()?.target).toBe(2);
    at(18_000);
    expect(floor.priority()).toBeUndefined();
    say(2, 3);
    say(5);
    expect(floor.priority()?.target).toBe(3);
    say(4);
    expect(floor.priority()).toBeUndefined();
    for (const angle of ['first', 'second', 'third']) floor.usedAngle(3, angle);
    floor.beginDay(2);
    expect(floor.angles(3)).toEqual(['second', 'third']);
    expect(floor.angles(4)).toBeUndefined();
  });

  it('allows a last word, then only a direct question or an unspent vote at the endgame', () => {
    const { floor } = fixture();
    const dead = { ...living, alive: false, unusedVote: true };
    expect(floor.canSpeak({ ...dead, fresh: true })).toBe(true);
    expect(floor.canSpeak({ ...dead, fresh: true, spoke: true })).toBe(false);
    expect(floor.canSpeak(dead)).toBe(false);
    expect(floor.canSpeak({ ...dead, directlyAddressed: true, spoke: true })).toBe(true);
    expect(floor.canSpeak({ ...dead, aliveCount: 5 })).toBe(true);
    expect(floor.canSpeak({ ...dead, aliveCount: 5, spoke: true })).toBe(false);
    expect(floor.canSpeak({ ...dead, aliveCount: 5, unusedVote: false })).toBe(false);
  });
});
