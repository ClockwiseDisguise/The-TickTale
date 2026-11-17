import { describe, expect, it } from 'vitest';
import { circleDistance, clockmaker, nearestDistance } from '../src/index.js';
import { townsfolkHarness } from './townsfolk-fixture.js';

describe('钟表匠', () => {
  it('只在首夜占 224', () => {
    expect(clockmaker.team).toBe('townsfolk');
    expect(clockmaker.firstNightOrder).toBe(224);
    expect(clockmaker.order).toBeUndefined();
    expect(clockmaker.hooks.onFirstNight).toBeTypeOf('function');
    expect(clockmaker.hooks.onNight).toBeUndefined();
  });

  it('座位环距离取两侧较短的一边', () => {
    expect(circleDistance([1, 2, 3, 4, 5], 1, 2)).toBe(1);
    expect(circleDistance([1, 2, 3, 4, 5], 1, 5)).toBe(1);
    expect(circleDistance([1, 2, 3, 4, 5], 1, 3)).toBe(2);
    expect(nearestDistance([1, 2, 3, 4, 5], [1], [3, 4])).toBe(2);
    expect(nearestDistance([1, 2, 3], [1], [])).toBeUndefined();
  });

  it('首夜得知恶魔与最近爪牙的座位距离', async () => {
    const harness = townsfolkHarness({
      seat: 1,
      role: 'clockmaker',
      players: [
        { seat: 1 },
        { seat: 2, team: 'minion', role: 'poisoner' },
        { seat: 3 },
        { seat: 4 },
        { seat: 5, team: 'demon', role: 'imp' },
      ],
    });
    await clockmaker.hooks.onFirstNight!(harness.ctx);
    expect(harness.learned).toEqual([{
      type: 'demonMinionDistance', count: 2
    }]);
  });

  it('按登记结果识别爪牙：被当作爪牙的陌客会拉近距离', async () => {
    const harness = townsfolkHarness({
      seat: 1,
      role: 'clockmaker',
      players: [
        { seat: 1, team: 'demon', role: 'imp' },
        { seat: 2 },
        { seat: 3 },
        { seat: 4 },
        { seat: 5, team: 'minion', role: 'recluse' },
      ],
    });
    await clockmaker.hooks.onFirstNight!(harness.ctx);
    expect(harness.learned).toEqual([{
      type: 'demonMinionDistance', count: 1
    }]);
  });

  it('没有爪牙时告知 0', async () => {
    const harness = townsfolkHarness({
      seat: 1,
      role: 'clockmaker',
      players: [
        { seat: 1, team: 'demon', role: 'imp' },
        { seat: 2 },
        { seat: 3 },
      ],
    });
    await clockmaker.hooks.onFirstNight!(harness.ctx);
    expect(harness.learned).toEqual([{
      type: 'demonMinionDistance', count: 0
    }]);
  });
});