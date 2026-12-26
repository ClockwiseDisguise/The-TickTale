import { baseWinVerdict } from '@ticktale/core';
import { expect, it } from 'vitest';
import { day, table } from './huadeng-host.js';

it('首夜不行动，白天处决弄臣未死仍可选择两人', async () => {
  const h = table(['deathruler','fool','slayer','monk'], [[3,4]]);
  expect(h.registry.get('deathruler')!.hooks.onFirstNight).toBeUndefined();
  await day(h, 1).execute(2);
  expect(h.at(2).alive).toBe(true);
  h.state.phase = 'night';
  await h.act(1);
  expect(h.at(3).alive).toBe(false);
  expect(h.at(4).alive).toBe(false);
});

it('白天仅有非处决死亡仍可选择两人', async () => {
  const h = table(['deathruler','slayer','monk','chef','soldier'], [[3,4]]);
  day(h, 1);
  await h.context(5).kill(h.at(2));
  h.state.phase = 'night';
  await h.act(1);
  expect(h.context(1).history.deaths.map(d => d.seat)).toEqual([2,3,4]);
});

it('处决致死的当晚选择一人，次日重新判断', async () => {
  const h = table(['deathruler','slayer','monk','chef','baron','spy'], [[3],[4,5]]);
  await day(h, 1).execute(2);
  h.state.phase = 'night';
  await h.act(1);
  expect(h.at(3).alive).toBe(false);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.at(4).alive).toBe(false);
  expect(h.at(5).alive).toBe(false);
});

it('无人因处决死亡可以空选，双杀分别检查保护', async () => {
  const h = table(['deathruler','soldier','slayer','monk'], [[], [2,3]]);
  await h.act(1);
  expect(h.context(1).history.deaths).toHaveLength(0);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.context(1).history.deaths.map(d => d.seat)).toEqual([3]);
});

it('同时死亡的爪牙不会接任，另一个爪牙接任后可选一人', async () => {
  const h = table(['deathruler','baron','spy','slayer','monk','chef'], [[1,2],[3],[4]]);
  await h.act(1);
  expect(h.at(2)).toMatchObject({ alive: false, role: 'baron' });
  expect(h.at(3).role).toBe('deathruler');
  expect(h.info(3)).toContainEqual({ type: 'identity', role: 'deathruler', alignment: 'evil' });
  h.state.dayNumber++;
  await h.act(3);
  expect(h.at(4).alive).toBe(false);
});

it('处决后继任者当晚零刀，再次继任后即使无人因处决死亡也零刀', async () => {
  const h = table(['deathruler','baron','spy','slayer','monk','chef'], [[2],[3]]);
  const d = day(h,1);
  await d.execute(1);
  expect(baseWinVerdict(h.state, h.registry)).toBeNull();
  h.state.phase = 'night';
  await h.act(2);
  await h.context(4).kill(h.at(2));
  expect(h.at(3).role).toBe('deathruler');
  h.state.dayNumber++;
  await h.act(3);
  expect(h.context(3).history.deaths.map(d => d.seat)).toEqual([1,2]);
});

it('没有存活爪牙时处决死神，善良获胜', async () => {
  const h = table(['deathruler','monk','chef','slayer'], []);
  const d = day(h);
  await d.execute(1);
  expect(baseWinVerdict(h.state, h.registry)).toMatchObject({winner:'good'});
});

it.each([[3, 2], [2, 3]])('茶艺师与邻座同时被选中（%i、%i），邻座仍受保护', async (first, second) => {
  const h = table(['deathruler','slayer','tealady','monk','chef'], [[first, second]]);
  await h.act(1);
  expect(h.at(3).alive).toBe(false);
  expect(h.at(2).alive).toBe(true);
});

it('红唇女郎满足接任条件时只产生一位继任者，仍受减刀限制', async () => {
  const h = table(['deathruler','baron','scarlet-woman','monk','chef'], []);
  await day(h, 1).execute(1);
  expect(h.at(2).role).toBe('baron');
  expect(h.at(3).role).toBe('deathruler');
  h.state.phase = 'night';
  await h.act(3);
});

it('中毒时无法击杀，也无法让爪牙接任', async () => {
  const h = table(['deathruler','poisoner','slayer','monk','chef'], [[3,4]]);
  await h.context(2).update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); });
  await h.act(1);
  expect(h.context(1).history.deaths).toHaveLength(0);
  await h.context(4).kill(h.at(1));
  expect(h.at(2).role).toBe('poisoner');
});
