import { expect, it } from 'vitest';
import { createInitialPlayerState } from '@ticktale/llm/player';
import { createSeatStateStore } from '../../src/application/ai-player/runtime/room-ai-state.js';

it('isolates snapshots, normalizes accepted patches and rejects stale commits', () => {
  const initial = createInitialPlayerState([2], { cardId: 'pink-elf' });
  const store = createSeatStateStore(initial, { seats: [2], roleIds: ['imp', 'chef'] });
  const patch = { memory: { realRole: { 2: { candidates: [{ role: 'imp', sure: 0.8 }, { role: 'chef', sure: 0.8 }] } } } };
  const committed = store.commit('first', 0, patch);
  expect(committed.state.memory.realRole[2]?.candidates.map(c => c.sure)).toEqual([0.15, 0.15]);
  expect(store.commit('first', 0, {})).toEqual(committed);
  expect(() => store.commit('second', 0, {})).toThrow();
  Object.assign(committed.state.persona, { cardId: 'changed' });
  expect(store.read().state.persona.cardId).toBe('pink-elf');
  store.dispose();
  expect(() => store.read()).toThrow();
});
