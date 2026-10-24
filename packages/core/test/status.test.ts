import { describe, expect, it } from 'vitest';
import {
  applyMalady,
  clearMaladies,
  expireMaladies,
  hasMalady,
  maladyAlignment,
  maladyFor,
  removeMaladiesByApplier,
  statusOf,
} from '../src/domain/status.js';
import type { MaladyApplication } from '../src/domain/status.js';
import type { MaladyLayer } from '../src/domain/status.js';
import type { StatusExpiry } from '../src/domain/status.js';
import type { Player } from '../src/domain/player.js';

function player(seat: number, overrides: Partial<Player> = {}): Player {
  return {
    seat,
    role: 'washerwoman',
    alignment: 'good',
    alive: true,
    status: { layers: [] },
    ...overrides,
  };
}

function apply(
  target: Player,
  applierSeat: number | null,
  applierAlignment: Player['alignment'],
  expires: StatusExpiry = 'never',
): MaladyLayer {
  return applyMalady(target, { applierSeat, applierAlignment, expires });
}

describe('malady labels follow the applier alignment', () => {
  it('good appliers leave the player drunk, evil ones poisoned', () => {
    expect(maladyFor('good')).toBe('drunk');
    expect(maladyFor('evil')).toBe('poisoned');
    expect(maladyAlignment('drunk')).toBe('good');
    expect(maladyAlignment('poisoned')).toBe('evil');
  });

  it('layers store the applier alignment, never a stored label', () => {
    // 醉酒/中毒是同一套机制，病名是从下手人的阵营推出来的（也就这点区别），
    // 所以 MaladyLayer 里没有"种类"这个字段。
    type LayerExposesLabel = 'kind' extends keyof MaladyLayer ? true : false;
    const exposes: LayerExposesLabel = false;
    expect(exposes).toBe(false);
  });

  it('a malady keeps the label of who cast it, not who they are now', () => {
    const sailor = player(1);
    const drunked = player(3);
    apply(drunked, sailor.seat, sailor.alignment);

    sailor.alignment = 'evil'; // 比如之后被蛇妖把阵营换掉了

    expect(hasMalady(drunked, 'drunk')).toBe(true);
    expect(hasMalady(drunked, 'poisoned')).toBe(false);
  });
});

describe('malady stacking', () => {
  it('several appliers stack; the malady ends only when the count reaches zero', () => {
    const target = player(3);
    apply(target, 1, 'good', 'dusk'); // 比如水手
    apply(target, 5, 'good'); // 比如心上人被杀，不会自己失效
    expect(hasMalady(target, 'drunk')).toBe(true);

    expect(removeMaladiesByApplier(target, 1)).toBe(1);
    expect(hasMalady(target, 'drunk')).toBe(true); // 还剩一层

    expect(removeMaladiesByApplier(target, 5)).toBe(1);
    expect(hasMalady(target, 'drunk')).toBe(false); // 归零了
  });

  it('removing an applier that never afflicted the seat is a no-op', () => {
    const target = player(3);
    apply(target, 1, 'evil', 'dusk');

    expect(removeMaladiesByApplier(target, 2)).toBe(0);
    expect(target.status.layers).toHaveLength(1);
    expect(hasMalady(target, 'poisoned')).toBe(true);
  });

  it('null matches only the storyteller-applied layers', () => {
    const target = player(3);
    apply(target, null, 'good'); // 比如醉汉的开局配置
    apply(target, 2, 'good');

    expect(removeMaladiesByApplier(target, null)).toBe(1);
    expect(target.status.layers).toHaveLength(1);
    expect(target.status.layers[0]?.applierSeat).toBe(2);
  });

  it('drunk and poisoned stack independently', () => {
    const target = player(3);
    apply(target, 1, 'good');
    apply(target, 2, 'evil');

    expect(statusOf(target)).toEqual({ alive: true, drunk: true, poisoned: true });

    removeMaladiesByApplier(target, 1);
    expect(statusOf(target)).toEqual({ alive: true, drunk: false, poisoned: true });
  });
});

describe('malady expiry', () => {
  it('removes only the layers that stop holding at the transition', () => {
    const target = player(3);
    apply(target, 1, 'evil', 'dusk');
    apply(target, 2, 'evil', 'dawn');
    apply(target, 3, 'good', 'never');

    expect(expireMaladies(target, 'dusk')).toBe(1);
    expect(hasMalady(target, 'poisoned')).toBe(true); // 黎明那层还在

    expect(expireMaladies(target, 'dawn')).toBe(1);
    expect(statusOf(target)).toEqual({ alive: true, drunk: true, poisoned: false });

    expect(expireMaladies(target, 'dusk')).toBe(0);
    expect(hasMalady(target, 'drunk')).toBe(true);
  });
});

describe('direct clear', () => {
  it('clears every layer of one malady label, leaving the other stack', () => {
    const target = player(3);
    apply(target, 1, 'good', 'dusk'); // 水手式的醉酒
    apply(target, 2, 'evil', 'never'); // 投毒者式的中毒
    apply(target, 3, 'evil', 'dawn'); // 第二个投毒者

    expect(clearMaladies(target, 'poisoned')).toBe(2);
    expect(statusOf(target)).toEqual({ alive: true, drunk: true, poisoned: false });
  });

  it('without a label clears the whole record, never layers included', () => {
    const target = player(3);
    apply(target, null, 'good'); // 说书人下的（醉汉的开局配置）
    apply(target, 2, 'evil', 'never');

    expect(clearMaladies(target)).toBe(2);
    expect(target.status.layers).toHaveLength(0);
    expect(statusOf(target)).toEqual({ alive: true, drunk: false, poisoned: false });
  });

  it('the stack count is floored at zero: clearing past empty removes nothing', () => {
    const target = player(3);

    expect(clearMaladies(target)).toBe(0);
    expect(clearMaladies(target, 'drunk')).toBe(0);

    apply(target, 1, 'evil', 'dusk');
    expect(clearMaladies(target, 'drunk')).toBe(0); // 病名不对，没东西可清
    expect(clearMaladies(target, 'poisoned')).toBe(1);
    expect(clearMaladies(target, 'poisoned')).toBe(0); // 已经到底了，不会再减
    expect(target.status.layers).toHaveLength(0);
  });
});

describe('statusOf', () => {
  it('reports the authoritative condition of a seat', () => {
    const target = player(3, { alive: false });
    expect(statusOf(target)).toEqual({ alive: false, drunk: false, poisoned: false });

    apply(target, null, 'good');
    expect(statusOf(target)).toEqual({ alive: false, drunk: true, poisoned: false });
  });

  it('derived verdicts stay consistent with the stored layers', () => {
    const target = player(3);
    const application: MaladyApplication = {
      applierSeat: 7,
      applierAlignment: 'evil',
      expires: 'dusk',
    };
    applyMalady(target, application);

    expect(target.status.layers).toEqual([application]);
    expect(hasMalady(target, 'poisoned')).toBe(true);
    expect(hasMalady(target, 'drunk')).toBe(false);
  });
});
