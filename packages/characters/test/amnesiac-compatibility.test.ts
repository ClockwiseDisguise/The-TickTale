import { expect, it } from 'vitest';
import { disclosedJournal } from '@ticktale/core';
import { amnesiac } from '../src/amnesiac/index.js';
import { officialCharacters } from '../src/registry.js';
import { grantedRolesFixture, st } from './granted-roles-fixture.js';

// Small legal table, real plugins and scheduler. Exercise the initial grant, first
// dawn and recurring night even for roles that normally don't appear together.
it.each(officialCharacters.filter(p => p.id !== amnesiac.id))('失忆者兼容 $id 的首次获能和次夜行动', async plugin => {
  let assigned = false;
  const extras = officialCharacters.filter(p => p === plugin || p.id === 'imp' || p.id === 'saint');
  const game = await grantedRolesFixture(amnesiac, { extras, decide(q, request) {
    if (!assigned && request.kind === 'storyteller' && q.type === 'chooseRole' && q.roleId === amnesiac.id) {
      assigned = true;
      return plugin.id;
    }
    if (q.form?.type === 'informationPlan') {
      const plan = q.form.plan;
      return { planId: plan.id, revision: plan.revision, optionId: plan.options[0].id };
    }
    if (q.form?.type === 'subjectiveInformation') return { reference: q.form.references[0], message: q.form.references[0] };
    if (q.type === 'chooseOption') return q.options[0].id;
    if (q.type === 'chooseAlignment') return 'good';
    if (q.form?.type === 'grimoire') return { confirmed: true };
    if (q.form?.type === 'bluffs') {
      const bluffs = q.form.roles.slice(0, q.form.count).map((role: { id: string }) => role.id);
      return q.form.recipients?.map(() => bluffs) ?? bluffs;
    }
    if (q.form?.type === 'information') return q.form.value;
    if (q.type === 'freeform' && !q.form && ['mezepheles', 'langzhong', 'yaggababble'].includes(plugin.id)) return '苹果';
    if (q.type === 'choosePlayer' && request.kind === 'choose')
      return q.candidates.slice(0, q.count.min).map((p: { seat: number }) => p.seat);
    if (q.type === 'chooseRole') return q.optional ? null : q.candidates.find((r: {id: string}) => r.id !== amnesiac.id)?.id;
  } });
  expect(assigned).toBe(true);
  const { engine } = game;
  await engine.dispatch({ type: 'enterDay', actor: st });
  if (engine.state.status !== 'ended') {
    await engine.dispatch({ type: 'endDay', actor: st });
    if (!engine.state.verdict) await engine.dispatch({ type: 'enterNight', actor: st });
  }
  for (const request of game.requests.filter(r => r.kind === 'choose' && r.ownerSeat === 1)) {
    expect(request.question).not.toHaveProperty('choiceOperation');
    expect(request.question).not.toHaveProperty('choiceContext');
    expect(request.question).not.toMatchObject({ roleId: plugin.id });
  }
  for (const { event } of disclosedJournal(engine.state.journal.entries)) {
    if (event.type === 'information.received' || event.type === 'choice.made' || event.type === 'choice.passed')
      expect(event.displayRole).not.toBe(plugin.id);
    if (event.type === 'ruling.made') expect(event.role).not.toBe(amnesiac.id);
  }
});
