import { expect, it } from 'vitest';
import type { JournalEntry } from '@ticktale/core';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { personalJournalEntries } from '../../src/features/game/journal/journalRendering';
import { journalEntry } from '../fixtures/journal';

it.each(['recognition', 'bluffs'])('renders a system %s summary without treating its source as a character', key => {
  const action = { actorSeat: 5, actionId: 'system-information' };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'test-system', abilityKey: key, mode: 'actual', system: true }, action),
    journalEntry(2, { type: 'information.received', recipientSeat: 5, channel: 'setup', actualMessage: key === 'recognition'
      ? { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 4 }] }
      : { type: 'demonBluffs', bluffs: ['washerwoman', 'librarian', 'chef'] } }, action),
    journalEntry(3, { type: 'action.resolved', role: 'test-system', abilityKey: key, outcome: 'effective' }, action),
  ];
  const text = summarizeJournal(entries, { storyteller: true }).map(row => row.text).join('');
  expect(text).not.toContain('test-system');
  expect(text).toContain(key === 'recognition' ? '是恶魔' : '伪装角色');
});

it('collapses only initial identity receipts for the storyteller while retaining later identity changes and player receipts', () => {
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'washerwoman', alignment: 'good' } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }),
    journalEntry(3, { type: 'phase.changed', phase: 'night', stage: 'dusk' }),
    journalEntry(4, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'monk', alignment: 'good' } }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows.map(row => row.text)).toEqual(['所有玩家都获知了身份。', '入夜了。', '1号收到的身份是僧侣，属于善良阵营。']);
  expect(rows[0]!.entries).toHaveLength(2);
  expect(summarizeJournal(entries.slice(0, 1), { selfSeat: 1 })[0]!.text).toContain('你的角色是洗衣妇');
});

it('retains evil recognition receipts without a redundant successful-action sentence', () => {
  const action = { actorSeat: 5, actionId: 'recognition' };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'imp', abilityKey: 'recognition', mode: 'actual' }, action),
    journalEntry(2, { type: 'information.received', recipientSeat: 4, channel: 'setup', actualMessage: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 4 }] } }, action),
    journalEntry(3, { type: 'action.resolved', role: 'imp', abilityKey: 'recognition', outcome: 'effective' }, action),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows.map(row => row.text).join('')).toContain('5号（小恶魔）是恶魔');
  expect(rows.map(row => row.text).join('')).not.toMatch(/邪恶互认已生效|开始邪恶互认/);
  expect(rows.flatMap(row => row.entries)).toHaveLength(3);
});

it('still summarizes initial identities after a Drunk or Baron setup action', () => {
  const entries = [
    journalEntry(1, { type: 'game.started' }),
    journalEntry(2, { type: 'action.started', role: 'drunk', abilityKey: 'setup', mode: 'actual' }, { actorSeat: 1, actionId: 'setup' }),
    journalEntry(3, { type: 'action.resolved', role: 'drunk', abilityKey: 'setup', outcome: 'effective' }, { actorSeat: 1, actionId: 'setup' }),
    journalEntry(4, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'washerwoman', alignment: 'good' } }),
    journalEntry(5, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows.at(-1)!.text).toBe('所有玩家都获知了身份。');
  expect(rows.at(-1)!.entries).toHaveLength(2);
  expect(rows.flatMap(row => row.entries)).toHaveLength(entries.length);
  const firstNight = [...entries,
    journalEntry(6, { type: 'identity.changed', seat: 1, before: 'drunk', after: 'imp' }),
    journalEntry(7, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }),
  ];
  const later = summarizeJournal(firstNight, { storyteller: true });
  expect(later.filter(row => row.text === '所有玩家都获知了身份。')).toHaveLength(1);
  expect(later.at(-1)!.text).toContain('收到的身份是小恶魔');
  expect(later.flatMap(row => row.entries)).toHaveLength(firstNight.length);
});

function divination(yes = false): JournalEntry[] {
  const action = { actorSeat: 5, actionId: 'divination' };
  return [
    journalEntry(1, { type: 'action.started', role: 'fortuneteller', abilityKey: 'divination', mode: 'actual' }, action),
    journalEntry(2, { type: 'choice.made', chooserSeat: 5, displayRole: 'fortuneteller', choiceKind: 'player', selection: { seats: [2, 7] } }, action),
    journalEntry(3, { type: 'information.received', recipientSeat: 5, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 7 }], yes } }, action),
    journalEntry(4, { type: 'action.resolved', role: 'fortuneteller', abilityKey: 'divination', outcome: 'ineffective', referenceMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 7 }], yes: true } }, action),
  ];
}

it('summarizes complete invitations without turning an incomplete record or a timeout into assent', () => {
  const entries = ['join', 'decline', undefined, 'join'].map((value, index) => journalEntry(index + 1,
    { type: 'group-choice.resolved', groupId: 'invite', visibility: 'public', seat: index + 1, value }));
  const reader = { seatCount: 4 };
  expect(summarizeJournal(entries.slice(0, 2), reader)[0]!.text).not.toMatch(/其余|所有/);
  expect(summarizeJournal(entries, reader).map(row => row.text)).toEqual(['3号未作答，2号拒绝加入教派，其余玩家均同意。']);
  expect(summarizeJournal(entries, { ...reader, storyteller: true })[0]!.entries).toHaveLength(4);
});

it('merges a player choice with the actual false receipt and keeps partial delivery readable', () => {
  const entries = personalJournalEntries(divination(), 5);
  expect(summarizeJournal(entries, { selfSeat: 5 }).map(row => row.text)).toEqual(['你查验了2号和7号，得知其中没有恶魔。']);
  expect(summarizeJournal(entries.slice(0, 1), { selfSeat: 5 })[0]!.text).toBe('你选择查验2号和7号。');
  expect(entries).toHaveLength(2);
});

it.each([false, true])('shows only the delivered information and historical poison, even after recovery: %s', yes => {
  const entries = divination(yes).map(entry => ({ ...entry, seq: entry.seq + 1, id: `j${entry.seq + 1}` }));
  const history = [
    journalEntry(1, { type: 'status.changed', seat: 5, before: { drunk: false, poisoned: false }, after: { drunk: false, poisoned: true } }),
    ...entries,
    journalEntry(6, { type: 'status.changed', seat: 5, before: { drunk: false, poisoned: true }, after: { drunk: false, poisoned: false } }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true }, history);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.entries).toHaveLength(4);
  expect(rows[0]!.text).toBe(`5号占卜师在中毒时查验了2号和7号，得知其中${yes ? '有' : '没有'}恶魔。`);
});

it('uses neutral impairment wording for older entries without status and identifies simulations', () => {
  const entries = divination();
  expect(summarizeJournal(entries, { storyteller: true })[0]!.text).toContain('本次能力失效');
  expect(summarizeJournal(entries, { storyteller: true })[0]!.text).not.toContain('5号中毒');
  entries[0] = journalEntry(1, { type: 'action.started', role: 'fortuneteller', sourceRole: 'drunk', abilityKey: 'divination', mode: 'simulated' }, { actorSeat: 5, actionId: 'divination' });
  const text = summarizeJournal(entries, { storyteller: true })[0]!.text;
  expect(text).toContain('5号酒鬼以占卜师身份查验了2号和7号');
  expect(text).toContain('得知其中没有恶魔');
  expect(text).not.toMatch(/参考结果|本应|实际告知/);
});

it('keeps cross-recipient messages separate and never includes truth in personal history after reveal', () => {
  const entries = [...divination(), journalEntry(5, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }, { actorSeat: 5, actionId: 'divination' })];
  expect(personalJournalEntries(entries, 5)).toHaveLength(2);
  expect(personalJournalEntries(entries, 2)).toHaveLength(1);
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(2);
  expect(rows[1]!.text).toContain('2号收到的身份是小恶魔');
  expect(rows[1]!.text).not.toContain('本应');
  expect(summarizeJournal(personalJournalEntries(entries, 5), { selfSeat: 5 })[0]!.text).not.toMatch(/中毒|失效|本应/);
});

it('does not infer selection or unique truth from unlinked or incomplete receipts', () => {
  const entries = divination().map(entry => ({ ...entry, actionId: undefined }));
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(4);
  expect(rows[1]!.text).toBe('5号占卜师选择查验2号和7号。');
  expect(rows[2]!.text).toBe('5号占卜师得知，2号和7号中没有恶魔。');
  expect(rows[2]!.text).not.toContain('选择');
});

it('never loses multiple delivered messages from one action', () => {
  const entries = divination();
  entries.push(journalEntry(5, { type: 'information.received', recipientSeat: 5, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } }, { actorSeat: 5, actionId: 'divination' }));
  const text = summarizeJournal(entries, { storyteller: true })[0]!.text;
  expect(text).toContain('没有恶魔');
  expect(text).toContain('没有邪恶玩家');
});

it('does not describe information about different seats as information about the chosen pair', () => {
  const entries = personalJournalEntries(divination(), 5);
  entries[1] = journalEntry(3, { type: 'information.received', recipientSeat: 5, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'demonAmongTwo', players: [{ seat: 1 }, { seat: 4 }], yes: false } }, { actorSeat: 5, actionId: 'divination' });
  const text = summarizeJournal(entries, { selfSeat: 5 })[0]!.text;
  expect(text).toContain('选择查验2号和7号');
  expect(text).toContain('1号和4号中没有恶魔');
  expect(text).not.toContain('得知其中');
});

it('summarizes unlinked Spy display lifecycles while preserving separate authorizations', () => {
  const entries = (['authorized', 'opened', 'collapsed', 'opened', 'ended', 'authorized', 'ended'] as const)
    .map((state, index) => journalEntry(index + 1, { type: 'grimoire.display', recipientSeat: 5, state }));
  const rows = summarizeJournal(entries, { selfSeat: 5 });
  expect(rows.map(row => row.text)).toEqual(['你查看了魔典。', '你获准查看魔典，但未查看。']);
  expect(rows[0]!.entries).toHaveLength(5);
  expect(rows[1]!.entries).toHaveLength(2);
});

it('can correlate an older receipt without actor metadata when the action owner is explicit', () => {
  const entries = divination().map(entry => entry.event.type === 'information.received' ? { ...entry, actorSeat: undefined } : entry);
  expect(summarizeJournal(entries, { storyteller: true })).toHaveLength(1);
  expect(summarizeJournal(entries, { storyteller: true })[0]!.text).toContain('得知其中没有恶魔');
});

it('combines a Legion invalidation with its own nomination and vote without losing the casts', () => {
  const entries = [
    journalEntry(1, { type: 'nomination.made', nominator: 1, nominee: 2 }),
    journalEntry(2, { type: 'rule.applied', role: 'legion', rule: 'nominationInvalidated', abilityKey: 'voteSettlement', targetSeat: 2 }, { actorSeat: 3 }),
    journalEntry(3, { type: 'vote.cast', nominee: 2, casts: [{ voter: 4, inFavor: true, deadVoteConsumed: true }] }),
    journalEntry(4, { type: 'vote.settled', nominator: 1, nominee: 2, votes: 0, threshold: 3, invalidated: true, tied: false, result: 'rejected' }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.text).toMatch(/1号提名2号.*4号.*亡者票.*军团.*作废/);
  expect(rows[0]!.entries.map(e => e.seq)).toEqual([1, 2, 3, 4]);
});

it('folds hands into the official tally without hiding an interrupted nomination', () => {
  const journal = [
    journalEntry(1, { type: 'nomination.made', nominator: 1, nominee: 2 }),
    journalEntry(2, { type: 'public.claim', seat: 3, claim: { type: 'statement', text: '请等一下' } }),
    journalEntry(3, { type: 'vote.cast', nominee: 2, casts: [{ voter: 4, inFavor: true, deadVoteConsumed: true }] }),
    journalEntry(4, { type: 'vote.settled', nominator: 1, nominee: 2, votes: 0, threshold: 3, invalidated: true, tied: false, result: 'rejected' }),
  ];
  const rows = summarizeJournal(journal);
  expect(rows).toHaveLength(3);
  expect(rows[0]!.text).toContain('提名');
  expect(rows[1]!.text).toContain('请等一下');
  expect(rows[2]!.text).toContain('作废');
  expect(rows[2]!.entries.flatMap(entry => entry.event.type === 'vote.cast' ? entry.event.casts : [])).toEqual([{ voter: 4, inFavor: true, deadVoteConsumed: true }]);
});

it('does not merge declarations with different targets or intents, and folds a matching death announcement', () => {
  const claim = journalEntry(1, { type: 'public.claim', seat: 1, claim: { type: 'slayer', target: 2, intentId: 'shot' } });
  const result = journalEntry(2, { type: 'declaration.resolved', actor: 1, target: 2, ability: 'slayer', intentId: 'shot', died: true });
  const death = journalEntry(3, { type: 'life.announced', seat: 2, alive: false });
  expect(summarizeJournal([claim, result, death])).toHaveLength(1);
  expect(summarizeJournal([claim, journalEntry(2, { ...result.event as Extract<typeof result.event, { type: 'declaration.resolved' }>, intentId: 'other' })])).toHaveLength(2);
});

it('separates an apparent execution from a later actual death in the storyteller review', () => {
  const save = { actorSeat: 3, actionId: 'appear' };
  const entries = [
    journalEntry(1, { type: 'life.changed', seat: 3, alive: false }),
    journalEntry(2, { type: 'action.started', role: 'zombuul', abilityKey: 'surviveFirstDeath', mode: 'actual' }, save),
    journalEntry(3, { type: 'life.changed', seat: 3, alive: true }, save),
    journalEntry(4, { type: 'rule.applied', role: 'zombuul', rule: 'appearedDead', targetSeat: 3, abilityKey: 'surviveFirstDeath' }, save),
    journalEntry(5, { type: 'action.resolved', role: 'zombuul', abilityKey: 'surviveFirstDeath', outcome: 'effective' }, save),
    journalEntry(6, { type: 'death.resolved', sourceSeat: null, seat: 3, tags: ['execution'], outcome: 'killed' }),
    journalEntry(7, { type: 'execution.resolved', seat: 3, died: true }),
    journalEntry(8, { type: 'life.announced', seat: 3, alive: false, atDawn: false }),
    journalEntry(9, { type: 'death.resolved', seat: 3, sourceSeat: 4, outcome: 'killed', tags: ['pierce'] }, { day: 5 }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true, settlement: true });
  expect(rows).toHaveLength(2);
  expect(rows[0]?.text).toContain('仍然存活');
  expect(rows[1]?.text).toContain('死亡');
});

it('connects the shot by intent across a Scarlet Woman succession without swallowing that change', () => {
  const entries = [
    journalEntry(1, { type: 'public.claim', seat: 1, claim: { type: 'slayer', target: 2, intentId: 'shot' } }),
    journalEntry(2, { type: 'action.started', role: 'slayer', abilityKey: 'shot', mode: 'actual' }, { actionId: 'a', actorSeat: 1 }),
    journalEntry(3, { type: 'rule.applied', role: 'slayer', abilityKey: 'shot', rule: 'abilityConsumed' }, { actionId: 'a', actorSeat: 1 }),
    journalEntry(4, { type: 'death.resolved', seat: 2, sourceSeat: 1, tags: [], outcome: 'killed' }, { actionId: 'a', actorSeat: 1 }),
    journalEntry(5, { type: 'identity.changed', seat: 3, before: 'scarletwoman', after: 'imp' }),
    journalEntry(6, { type: 'action.resolved', role: 'slayer', abilityKey: 'shot', outcome: 'effective', targetSeat: 2 }, { actionId: 'a', actorSeat: 1 }),
    journalEntry(7, { type: 'declaration.resolved', actor: 1, target: 2, ability: 'slayer', intentId: 'shot', died: true }),
    journalEntry(8, { type: 'life.announced', seat: 2, alive: false }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows.map(row => row.entries.map(entry => entry.seq))).toEqual([[1, 2, 3, 4, 6, 7], [5]]);
  expect(rows[0]?.text).toContain('开枪，对方死亡');
  expect(rows[1]?.text).toContain('红唇女郎');
});

it('explains an execution that did not kill with its matching protection', () => {
  const entries = [
    journalEntry(1, { type: 'death.resolved', seat: 2, sourceSeat: null, tags: ['execution'], outcome: 'prevented',
      preventedBy: [{ seat: 1, role: 'devilsadvocate' }] }),
    journalEntry(2, { type: 'execution.resolved', seat: 2, died: false }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]?.text).toContain('被处决，因1号魔鬼代言人的保护免于死亡');
  expect(summarizeJournal(entries.slice(1), { selfSeat: 2 })[0]?.text).not.toContain('魔鬼代言人');
});

it('retains independent consequences and all five category facets when summarizing an action', () => {
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'poisoner', abilityKey: 'poison', mode: 'actual' }, { actionId: 'poison', actorSeat: 5 }),
    journalEntry(2, { type: 'ruling.made', role: 'poisoner', abilityKey: 'poison', rule: 'freeform', answer: true }, { actionId: 'poison', actorSeat: 5 }),
    journalEntry(3, { type: 'effect.changed', role: 'poisoner', sourceSeat: 5, targetSeat: 2, kind: 'poisoned', state: 'active', effectId: 'effect' }, { actionId: 'poison', actorSeat: 5 }),
  ];
  const [row] = summarizeJournal(entries, { storyteller: true });
  expect(row!.text).toBe('5号投毒者使2号中毒。');
  expect(row!.categories).toEqual(['ability', 'ruling', 'state']);
  expect(row!.entries).toHaveLength(3);
});

it('deduplicates paired effect/status changes and merges unlinked dusk recoveries', () => {
  const active = [
    journalEntry(1, { type: 'action.started', role: 'sailor', abilityKey: 'drink', mode: 'actual' }, { actionId: 'drink', actorSeat: 5 }),
    journalEntry(2, { type: 'choice.made', chooserSeat: 5, displayRole: 'sailor', choiceKind: 'player', selection: { seats: [2] } }, { actionId: 'drink', actorSeat: 5 }),
    journalEntry(3, { type: 'effect.changed', role: 'sailor', sourceSeat: 5, targetSeat: 2, kind: 'drunk', state: 'active', effectId: 'e1' }, { actionId: 'drink', actorSeat: 5 }),
    journalEntry(4, { type: 'status.changed', seat: 2, before: { drunk: false, poisoned: false }, after: { drunk: true, poisoned: false } }, { actionId: 'drink', actorSeat: 5 }),
    journalEntry(5, { type: 'action.resolved', role: 'sailor', abilityKey: 'drink', outcome: 'effective', targetSeat: 2 }, { actionId: 'drink', actorSeat: 5 }),
  ];
  expect(summarizeJournal(active, { storyteller: true }).map(r => r.text)).toEqual(['5号水手与2号共饮，对方醉酒至下个黄昏。']);

  const duskClear = [
    journalEntry(6, { type: 'effect.changed', role: 'sailor', sourceSeat: 5, targetSeat: 2, kind: 'drunk', state: 'ended', effectId: 'e1' }),
    journalEntry(7, { type: 'status.changed', seat: 2, before: { drunk: true, poisoned: false }, after: { drunk: false, poisoned: false } }),
  ];
  expect(summarizeJournal(duskClear, { storyteller: true }).map(r => r.text)).toEqual(['5号水手的醉酒效果结束，2号已醒酒。']);
});

it('expands vote hands, consumed ghost votes and threshold inside combined nomination summaries', () => {
  const entries = [
    journalEntry(1, { type: 'nomination.made', nominator: 2, nominee: 7 }, { day: 1, phase: 'day' }),
    journalEntry(2, { type: 'vote.cast', nominee: 7, casts: [
      { voter: 1, inFavor: true, deadVoteConsumed: false },
      { voter: 4, inFavor: true, deadVoteConsumed: true },
      { voter: 5, inFavor: true, deadVoteConsumed: false },
      { voter: 3, inFavor: false, deadVoteConsumed: false },
    ] }, { day: 1, phase: 'day' }),
    journalEntry(3, { type: 'vote.settled', nominator: 2, nominee: 7, votes: 3, threshold: 3, tied: false, invalidated: false, result: 'passed' }, { day: 1, phase: 'day' }),
  ];
  const [storyRow] = summarizeJournal(entries, { storyteller: true });
  expect(storyRow!.text).toBe('2号提名7号。1号、4号和5号举手赞成（4号消耗亡者票），共3票（门槛3票），被提名者暂列处决候选。');
  const [selfRow] = summarizeJournal(entries, { selfSeat: 4 });
  expect(selfRow!.text).toContain('1号、你和5号举手赞成（你消耗亡者票）');
});

it('links one redirected death to the original attack without inventing a death for a protected substitute', () => {
  const hit = { actionId: 'hit', actorSeat: 5 };
  const redirect = { actionId: 'redirect', actorSeat: 2 };
  const rows = (seat: number, protectedPlayer = false) => summarizeJournal([
    journalEntry(1, { type: 'action.started', abilityKey: 'kill', role: 'imp', mode: 'actual' }, hit),
    journalEntry(2, { type: 'choice.made', choiceKind: 'player', displayRole: 'imp', chooserSeat: 5, selection: { seats: [2] } }, hit),
    journalEntry(3, { type: 'action.started', abilityKey: 'redirect', role: 'mayor', mode: 'actual', parentActionId: 'hit' }, redirect),
    journalEntry(4, { type: 'rule.applied', role: 'mayor', abilityKey: 'redirect', rule: 'redirect', targetSeat: 1 }, redirect),
    journalEntry(5, { type: 'death.resolved', sourceSeat: 5, seat, tags: ['demon-ability'], outcome: protectedPlayer ? 'prevented' : 'killed',
      ...(protectedPlayer ? { preventedBy: [{seat, role: 'soldier'}] } : {}) }, redirect),
    journalEntry(6, { type: 'death.resolved', sourceSeat: 5, seat: 2, outcome: 'prevented', tags: ['demon-ability'], preventedBy: [{seat: 2, role: 'mayor'}] }, hit),
  ], { storyteller: true });
  expect(rows(1).map(row => row.text)).toEqual(['5号小恶魔袭击了2号镇长，1号代为死亡。']);
  expect(rows(1, true)[0]!.text).toContain('1号士兵代其承受袭击，凭自身能力免于死亡');
  expect(rows(3)).toHaveLength(2);
});

it('retains the public concealed-vote notice only when the tally is unavailable', () => {
  const tally = journalEntry(1, { type: 'vote.settled', nominator: 6, nominee: 4, votes: 0, threshold: 4, tied: false, invalidated: false, result: 'rejected' });
  const notice = journalEntry(2, { type: 'vote.completed', nominator: 6, nominee: 4, visibility: 'blind' });
  const rows = summarizeJournal([tally, notice], { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.entries).toHaveLength(2);
  expect(rows[0]!.text).toContain('得0票');
  expect(rows[0]!.text).not.toContain('计票结果保密');
  expect(summarizeJournal([notice], { selfSeat: 6 })[0]!.text).toContain('计票结果保密');
});

it('links the Harpy instruction to the original pair even if a private receipt arrived first', () => {
  const action = { actionId: 'madness', actorSeat: 7 };
  const entries = [
    journalEntry(1, { type: 'action.started', abilityKey: 'madness', role: 'harpy', mode: 'actual' }, action),
    journalEntry(2, { type: 'choice.made', chooserSeat: 7, choiceKind: 'player', displayRole: 'harpy', selection: { seats: [3, 5] } }, action),
    journalEntry(3, { type: 'information.received', recipientSeat: 3, displayRole: 'harpy', channel: 'ability',
      actualMessage: { type: 'madnessAlignment', player: { seat: 5 }, alignment: 'evil' } }, action),
    journalEntry(4, { type: 'action.resolved', role: 'harpy', abilityKey: 'madness', outcome: 'effective', targetSeat: 3 }, action),
  ];
  const rows = summarizeJournal([entries[1]!, entries[2]!, entries[0]!, entries[3]!], { storyteller: true });
  expect(rows.map(row => row.text)).toEqual(['7号鹰身女妖要求3号疯狂地证明5号属于邪恶阵营。']);
  expect(summarizeJournal([entries[2]!], { selfSeat: 3 }).map(row => row.text)).toEqual(['你须疯狂地证明5号属于邪恶阵营。']);
});

it('orders authorized history before grouping without moving delivery cursors', () => {
  const action = { actionId: 'balloon', actorSeat: 2 };
  const dusk = journalEntry(1, { type: 'phase.changed', phase: 'night', stage: 'dusk' });
  const start = journalEntry(2, { type: 'action.started', abilityKey: 'information', role: 'balloonist', mode: 'actual' }, action);
  const receipt = journalEntry(3, { type: 'information.received', recipientSeat: 2, displayRole: 'balloonist', channel: 'ability',
    actualMessage: { type: 'balloonistPlayer', player: { seat: 4 } } }, action);
  const result = journalEntry(4, { type: 'action.resolved', role: 'balloonist', abilityKey: 'information', outcome: 'effective' }, action);
  const delivered = [receipt, dusk, start, result];
  const rows = summarizeJournal(delivered, { storyteller: true });
  expect(rows.map(row => row.text)).toEqual(['入夜了。', '2号气球驾驶员得知的玩家是4号。']);
  expect(delivered.map(row => row.seq)).toEqual([3, 1, 2, 4]);
  const player = summarizeJournal([{ ...receipt, seq: 1 }, { ...dusk, seq: 2 }], { selfSeat: 2 });
  expect(player.map(row => row.text)).toEqual(['入夜了。', '你得知的玩家是4号。']);
});

it.each(['守鸦人', '农夫'])('describes %s as the jinx context after the Leviathan actor', choiceContext => {
  const entry = journalEntry(1, { type: 'choice.made', chooserSeat: 5, displayRole: 'leviathan',
    choiceContext, choiceKind: 'player', selection: { seats: [1] } });
  const rows = summarizeJournal([entry], { storyteller: true, seatNames: new Map([[5, '玩家 5'], [1, '玩家 1']]),
    seatRoles: new Map([[5, 'Leviathan'], [1, 'Soldier']]) });
  expect(rows[0]?.text).toBe(`5号 玩家 5（利维坦）按与${choiceContext}的相克规则选择了1号 玩家 1（士兵）。`);
});

it('keeps the public Klutz choice once without hiding a different follow-up target', () => {
  const phase = { day: 1, phase: 'day', actorSeat: 6 } as const;
  const claim = journalEntry(1, { type: 'public.claim', seat: 6, claim: { type: 'custom', tag: 'klutz', text: '7' } }, phase);
  const result = (targetSeat: number) => journalEntry(2, { type: 'action.resolved', role: 'klutz', abilityKey: 'passive',
    outcome: 'effective', targetSeat }, { ...phase, actionId: 'choice' });
  const rows = summarizeJournal([claim, result(7)], { storyteller: true });
  expect(rows).toHaveLength(1);
  expect(rows[0]?.text).toContain('公开选择7号');
  expect(summarizeJournal([claim, result(5)], { storyteller: true })).toHaveLength(2);
});

it('keeps a public daytime death separate even when no intervening facts were visible', () => {
  const phase = { day: 1, phase: 'day' } as const;
  const entries = [
    journalEntry(1, { type: 'phase.changed', phase: 'day', stage: 'dawn' }, phase),
    journalEntry(2, { type: 'life.announced', seat: 3, alive: false, atDawn: false }, phase),
  ];
  const rows = summarizeJournal(entries, { selfSeat: 8 });
  expect(rows[0]?.text).toBe('天亮了，昨夜无人死亡。');
  expect(rows[1]?.text).toContain('3号死亡');
});

it('merges dawn announcements with night deaths and revivals, and marks peaceful dawns explicitly', () => {
  const peaceful = [journalEntry(1, { type: 'phase.changed', phase: 'day', stage: 'dawn' }, { day: 1, phase: 'day' })];
  expect(summarizeJournal(peaceful).map(r => r.text)).toEqual(['天亮了，昨夜无人死亡。']);

  const eventful = [
    ...peaceful,
    journalEntry(2, { type: 'life.announced', seat: 2, alive: false }, { day: 1, phase: 'day' }),
    journalEntry(3, { type: 'life.announced', seat: 7, alive: false }, { day: 1, phase: 'day' }),
    journalEntry(4, { type: 'life.announced', seat: 4, alive: true }, { day: 1, phase: 'day' }),
  ];
  const [row] = summarizeJournal(eventful, { selfSeat: 2 });
  expect(row!.text).toBe('天亮了，昨夜你和7号死亡，4号复活。');
  expect(row!.categories).toEqual(['process', 'state']);
});

it('merges multi-step choices, role-change identity receipts, Vortox/Philosopher context and Spy/Recluse misregistrations', () => {
  const gamblerAction = { actionId: 'gamble', actorSeat: 5 };
  const gamblerEntries = [
    journalEntry(1, { type: 'action.started', role: 'gambler', abilityKey: 'gamble', mode: 'actual' }, gamblerAction),
    journalEntry(2, { type: 'choice.made', chooserSeat: 5, displayRole: 'gambler', choiceKind: 'player', selection: { seats: [2] } }, gamblerAction),
    journalEntry(3, { type: 'choice.made', chooserSeat: 5, displayRole: 'gambler', choiceKind: 'role', selection: { role: 'imp' } }, gamblerAction),
    journalEntry(4, { type: 'action.resolved', role: 'gambler', abilityKey: 'gamble', outcome: 'noChange', targetSeat: 2 }, gamblerAction),
  ];
  expect(summarizeJournal(personalJournalEntries(gamblerEntries, 5), { selfSeat: 5 })[0]!.text).toBe('你猜测2号是小恶魔。');
  expect(summarizeJournal(gamblerEntries, { storyteller: true })[0]!.text).toBe('5号赌徒猜测2号是小恶魔，判断正确。');

  const pitHagAction = { actionId: 'transform', actorSeat: 6 };
  const pitHagEntries = [
    journalEntry(10, { type: 'action.started', role: 'pithag', abilityKey: 'transform', mode: 'actual' }, pitHagAction),
    journalEntry(11, { type: 'choice.made', chooserSeat: 6, displayRole: 'pithag', choiceKind: 'player', selection: { seats: [2] } }, pitHagAction),
    journalEntry(12, { type: 'choice.made', chooserSeat: 6, displayRole: 'pithag', choiceKind: 'role', selection: { role: 'drunk' } }, pitHagAction),
    journalEntry(13, { type: 'identity.changed', seat: 2, before: 'chef', after: 'drunk' }, pitHagAction),
    journalEntry(14, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'fortuneteller', alignment: 'good' } }, pitHagAction),
    journalEntry(15, { type: 'action.resolved', role: 'pithag', abilityKey: 'transform', outcome: 'effective', targetSeat: 2 }, pitHagAction),
  ];
  const pitHagRows = summarizeJournal(pitHagEntries, { storyteller: true });
  expect(pitHagRows).toHaveLength(1);
  expect(pitHagRows[0]!.text).toContain('2号由厨师变为酒鬼，收到的身份是占卜师');

  const philoAction = { actionId: 'philo-div', actorSeat: 3 };
  const philoEntries = [
    journalEntry(20, { type: 'action.started', role: 'fortuneteller', sourceRole: 'philosopher', abilityKey: 'divination', mode: 'actual' }, philoAction),
    journalEntry(21, { type: 'choice.made', chooserSeat: 3, displayRole: 'fortuneteller', choiceKind: 'player', selection: { seats: [2, 7] } }, philoAction),
    journalEntry(22, { type: 'registration.resolved', seat: 7, askerSeat: 3, reading: 'role', before: { role: 'recluse', team: 'outsider', alignment: 'good' }, after: { role: 'imp', team: 'demon', alignment: 'evil' } }, philoAction),
    journalEntry(23, { type: 'information.received', recipientSeat: 3, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 7 }], yes: false } }, philoAction),
    journalEntry(24, { type: 'action.resolved', role: 'fortuneteller', abilityKey: 'divination', outcome: 'ineffective', reason: 'vortox', referenceMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 7 }], yes: true } }, philoAction),
  ];
  const [philoRow] = summarizeJournal(philoEntries, { storyteller: true });
  expect(philoRow!.text).toContain('3号哲学家借占卜师的能力查验了2号和7号');
  expect(philoRow!.text).toContain('，得知其中没有恶魔。');
  expect(philoRow!.text).not.toMatch(/涡流|实际告知|本应得知/);
  expect(philoRow!.text).toContain('本次查验中，7号陌客被视为小恶魔');
});

it('keeps multi-recipient evil recognition and demon bluffs readable without second-person pronoun leaks', () => {
  const rec = { actionId: 'rec-1', actorSeat: 5 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'imp', abilityKey: 'recognition', mode: 'actual' }, rec),
    journalEntry(2, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 2 }, { seat: 7 }] } }, rec),
    journalEntry(3, { type: 'information.received', recipientSeat: 7, channel: 'setup', actualMessage: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 2 }, { seat: 7 }] } }, rec),
    journalEntry(4, { type: 'information.received', recipientSeat: 5, channel: 'setup', actualMessage: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 2 }, { seat: 7 }] } }, rec),
    journalEntry(5, { type: 'information.received', recipientSeat: 5, channel: 'setup', actualMessage: { type: 'demonBluffs', bluffs: ['chef', 'monk', 'saint'] } }, rec),
    journalEntry(6, { type: 'action.resolved', role: 'imp', abilityKey: 'recognition', outcome: 'effective' }, rec),
  ];
  const storyRows = summarizeJournal(entries, { storyteller: true });
  expect(storyRows.map(row => row.text)).toEqual([
    '5号（小恶魔）、2号和7号互认，恶魔可以伪装成厨师、僧侣、圣徒。',
  ]);
  expect(storyRows.map(row => row.text).join('')).not.toMatch(/你的|你是/);

  const demonPersonal = summarizeJournal(personalJournalEntries(entries, 5), { selfSeat: 5 });
  expect(demonPersonal.map(r => r.text)).toEqual(['你的爪牙是2号和7号，可伪装成厨师、僧侣、圣徒。']);
});

it.each([
  ['gossip', 'death'],
  ['tinker', 'death'],
  ['cerenovus', 'madness'],
  ['zombuul', 'surviveFirstDeath'],
  ['lunatic', 'recognition'],
] as const)('keeps an unresolved %s action pending instead of inventing its outcome', (role, abilityKey) => {
  const entries = [journalEntry(1, { type: 'action.started', role, abilityKey, mode: 'actual' }, { actionId: 'pending', actorSeat: 5 })];
  const [row] = summarizeJournal(entries, { storyteller: true });
  expect(row!.text).toContain('开始');
  expect(row!.text).not.toMatch(/无人因此死亡|不予处决|裁定5号修补匠存活|首次面临死亡时假死|收到假邪恶互认/);
});

it.each([
  ['gossip', 'death', 'noChange', '无人因此死亡'],
  ['tinker', 'death', 'noChange', '裁定5号修补匠存活'],
  ['cerenovus', 'madness', 'noChange', '不予处决'],
  ['cerenovus', 'madness', 'scheduled', '立即执行处决'],
  ['zombuul', 'surviveFirstDeath', 'effective', '首次面临死亡时假死'],
] as const)('summarizes a resolved %s %s action from its recorded %s outcome', (role, abilityKey, outcome, expected) => {
  const action = { actionId: 'complete', actorSeat: 5 };
  const entries = [
    journalEntry(1, { type: 'action.started', role, abilityKey, mode: 'actual' }, action),
    journalEntry(2, { type: 'action.resolved', role, abilityKey, outcome }, action),
  ];
  expect(summarizeJournal(entries, { storyteller: true })[0]!.text).toContain(expected);
});

it('keeps received Lunatic minions and bluffs in the recognition summary', () => {
  const action = { actionId: 'false-recognition', actorSeat: 5 };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'lunatic', abilityKey: 'recognition', mode: 'actual' }, action),
    journalEntry(2, { type: 'information.received', recipientSeat: 5, channel: 'setup', actualMessage: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 2 }] } }, action),
    journalEntry(3, { type: 'information.received', recipientSeat: 5, channel: 'setup', actualMessage: { type: 'demonBluffs', bluffs: ['chef', 'monk', 'saint'] } }, action),
  ];
  const [row] = summarizeJournal(entries, { storyteller: true });
  expect(row!.text).toContain('假爪牙为2号');
  expect(row!.text).toContain('假伪装角色为厨师、僧侣、圣徒');
  const [partial] = summarizeJournal([entries[0]!, entries[2]!], { storyteller: true });
  expect(partial!.text).toContain('厨师、僧侣、圣徒');
  expect(partial!.text).not.toContain('无假爪牙');
});
