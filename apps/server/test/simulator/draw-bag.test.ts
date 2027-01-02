import { expect, it } from 'vitest';
import { inspectPool, prepareBag } from '../../src/application/simulator/live-storytelling/bag.js';
import { storyRandom } from '../../src/application/simulator/story-progress.js';

const good = ['empath', 'soldier', 'slayer', 'mayor', 'ravenkeeper', 'monk', 'fortuneteller', 'king', 'virgin', 'washerwoman'];
const spares = ['chef', 'saint', 'recluse', 'villageidiot'];
const times = { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 };

it.each([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])('%i 人传阅时堤丰和提线共用补牌，切换左右人数保留每人的已抽牌面', seatCount => {
  const minions = seatCount < 10 ? 2 : seatCount < 13 ? 3 : 4;
  const evil = ['marionette', 'poisoner', 'boomdandy', 'eviltwin'].slice(0, minions);
  const roles = [...good.slice(0, seatCount - minions - 1), ...evil];
  const script = { id: 'test', name: '堤丰', minPlayers: 5, maxPlayers: 15, roles: [...roles, 'lordoftyphon', ...spares] };
  const draft = { seatCount, script, times, rolePresets: [] };
  const extras = spares.slice(0, minions);
  const choices = Object.fromEntries(extras.map((id, i) => [i ? 'spare' + i : 'spare', id]));
  const cards = [...roles.map(role => ({ role })), { role: 'lordoftyphon', choices }];
  const pool = inspectPool(draft, cards);
  expect(pool.valid).toBe(true);
  const rng = storyRandom('typhon-' + seatCount);
  const bag = prepareBag(pool, draft, n => rng.int(0, n));
  const faces = cards.map(() => bag.draw(rng.int(0, bag.deck.length)).face);
  expect(faces.slice().sort()).toEqual([...good.slice(0, seatCount - minions - 1), 'lordoftyphon', ...extras].sort());
  const at = (offset: number) => (faces.indexOf('lordoftyphon') + offset + seatCount) % seatCount;
  const layouts = new Set<string>();
  for (const plan of bag.choices()) {
    const occupied = (offset: number) => evil.includes(plan[at(offset)]!.role);
    let left = 0;
    while (left < minions && occupied(-left - 1)) left++;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(minions);
    for (let right = 1; right <= minions - left; right++) expect(occupied(right)).toBe(true);
    const side = plan[at(-1)]!.role === 'marionette' ? -1 : 1;
    expect(plan[at(side)]!.role).toBe('marionette');
    layouts.add(left + '/' + side);
    plan.forEach(({ role, choices }, i) => {
      if (!evil.includes(role) || role === 'marionette') expect(choices?.disguise ?? role).toBe(faces[i]);
    });
  }
  expect(layouts.size).toBe((minions - 1) * 2);
});
