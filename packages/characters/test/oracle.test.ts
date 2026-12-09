import { describe, expect, it } from 'vitest';
import { oracle } from '../src/index.js';
import { townsfolkHarness } from './townsfolk-fixture.js';

describe('神谕者', () => {

  it('统计死者中登记的邪恶人数，忽略存活玩家', async () => {
    const harness = townsfolkHarness({
      seat: 1,
      role: 'oracle',
      players: [
        { seat: 1 },
        { seat: 2, alive: false, team: 'minion', role: 'poisoner' },
        { seat: 3, alive: false },
        { seat: 4, team: 'demon', role: 'imp' },
        { seat: 5, alive: false, team: 'demon', role: 'imp' },
      ],
    });
    await oracle.hooks.onNight!(harness.ctx);
    expect(harness.learned).toEqual([{
      type: 'deadEvilCount', count: 2
    }]);
  });

  it('按登记阵营统计：邪恶的陌客尸体计入，善良的间谍尸体不计', async () => {
    const harness = townsfolkHarness({
      seat: 1,
      role: 'oracle',
      players: [
        { seat: 1 },
        { seat: 2, alive: false, team: 'outsider', role: 'recluse', alignment: 'evil' },
        { seat: 3, alive: false, team: 'minion', role: 'spy', alignment: 'good' },
        { seat: 4, alive: false },
      ],
    });
    await oracle.hooks.onNight!(harness.ctx);
    expect(harness.learned).toEqual([{
      type: 'deadEvilCount', count: 1
    }]);
  });
});