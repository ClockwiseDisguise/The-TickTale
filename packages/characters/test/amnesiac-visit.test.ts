import { expect, it } from 'vitest';
import { projectKnownDayAbilities } from '@ticktale/core';
import { amnesiac as plugin } from '../src/amnesiac/index.js';
import { visitRolesFixture } from './visit-roles-fixture.js';

const question = '我能得知邻座的信息';
const request = { type: 'amnesiac', question };
const message = { type: 'amnesiacFeedback', question, feedback: 'warm' };
const answer = { reference: message, message };

it('每天独立私访一次，保留原猜测和说书人反馈，猜中后也不额外揭示隐藏能力', async () => {
  const correct = { ...message, feedback: 'correct' };
  const h = visitRolesFixture(plugin, [answer, { reference: correct, message: correct }], true);
  const known = () => projectKnownDayAbilities(h.registry, { seat: 1, role: plugin.id, day: h.state.dayNumber, entries: h.state.journal.entries });
  await h.context().update(draft => {
    draft.state.amnesiac = { role: 'empath' };
    draft.state.savantDay = 1;
  });
  expect(known().abilities).toMatchObject([{ role: 'amnesiac', remaining: 1 }]);
  await h.loop.privateVisit(1, { ...request, question: '  ' + question }, 'guess');
  await h.loop.privateVisit(1, { ...request, question: '  ' + question }, 'guess');
  await h.loop.privateVisit(1, request, 'second');
  expect(h.questions).toHaveLength(1);
  expect(h.questions[0]).toMatchObject({
    reference: { amnesiacRole: 'empath' },
    form: { type: 'subjectiveInformation', policy: 'truthful', references: ['cold', 'warm', 'hot', 'correct'].map(feedback => ({ ...message, feedback })) },
  });
  expect(h.received()).toEqual([message]);
  expect(known().abilities).toMatchObject([{ role: 'amnesiac', remaining: 0, usedToday: true }]);
  expect(plugin.dayAbilities!.actual!(h.context(), 'amnesiac')).toEqual({ eligible: false, remaining: 0 });
  expect(h.context().state.savantDay).toBe(1);
  h.state.dayNumber++;
  expect(known().abilities).toMatchObject([{ role: 'amnesiac', remaining: 1, usedToday: false }]);
  await h.loop.privateVisit(1, request, 'next');
  expect(h.received()).toEqual([message, correct]);
  expect(h.receipts().every(entry => entry.audience.kind === 'seat' && entry.audience.seat === 1)).toBe(true);
  const visible = h.state.journal.entries.filter(entry => entry.audience.kind !== 'truth');
  expect(JSON.stringify(visible)).not.toMatch(/empath|共情者/);
  expect(visible.filter(entry => entry.audience.kind === 'public')).toHaveLength(0);
});

it('拒绝空猜测、篡改猜测或附带能力名称的裁定，不消耗次数', async () => {
  const h = visitRolesFixture(plugin, [
    { ...answer, message: { ...message, question: '修改后的猜测' } },
    { ...answer, message: { ...message, role: 'empath' } },
    { ...answer, message: { ...message, feedback: 'other' } },
  ], true);
  await expect(h.loop.privateVisit(1, { ...request, question: '  ' }, 'empty')).rejects.toThrow(/能力猜测/);
  for (const intent of ['edit', 'extra', 'unknown']) await expect(h.loop.privateVisit(1, request, intent)).rejects.toThrow();
  expect(h.received()).toEqual([]);
  expect(h.context().state.amnesiacDay).toBeUndefined();
});

it('中毒时仅将实际反馈告知本人，保留说书人的私密判断', async () => {
  const h = visitRolesFixture(plugin, [{ reference: { ...message, feedback: 'hot' }, message }], true);
  await h.afflict(1, 'poisoned');
  await h.loop.privateVisit(1, request, 'guess');
  expect(h.received()).toEqual([message]);
  expect(h.state.journal.entries.find(entry => entry.event.type === 'information.rulingRecorded'))
    .toMatchObject({ audience: { kind: 'truth' }, event: { policy: 'unrestricted', reference: { reference: { feedback: 'hot' } } } });
});
