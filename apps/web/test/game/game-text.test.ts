import { expect, it, vi } from 'vitest';

it('loads and highlights game text on Safari without RegExp lookbehind', async () => {
  vi.stubGlobal('RegExp', new Proxy(RegExp, {
    construct(target, args) {
      if (/\(\?<[!=]/.test(String(args[0]))) throw new SyntaxError('Unsupported lookbehind');
      return Reflect.construct(target, args);
    },
  }));
  try {
    const { gameTextParts } = await import('../../src/features/game/text/GameText');
    expect(gameTextParts('20号得12 票，120号')).toEqual([
      { text: '20号', tone: 'seat' }, { text: '得' }, { text: '12 票', tone: 'quantity' }, { text: '，120号' },
    ]);
    expect(gameTextParts('1号 小白2票', [{ number: 1, name: '小白' }])).toEqual([
      { text: '1号 小白', tone: 'seat' }, { text: '2票', tone: 'quantity' },
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
