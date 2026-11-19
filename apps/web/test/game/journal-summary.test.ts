import { expect, it } from 'vitest';
import type { JournalEntry } from '@ticktale/core';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { personalJournalEntries } from '../../src/features/game/journal/journalRendering';
import { journalEntry } from '../fixtures/journal';

it('collapses only initial identity receipts for the storyteller while retaining later identity changes and player receipts', () => {
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'washerwoman', alignment: 'good' } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }),
    journalEntry(3, { type: 'phase.changed', phase: 'night', stage: 'dusk' }),
    journalEntry(4, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'monk', alignment: 'good' } }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true });
  expect(rows.map(row => row.text)).toEqual(['各玩家均已得知自己视角下的身份', '入夜了。', '1号收到的身份是僧侣，属于善良阵营。']);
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
  expect(rows.map(row => row.text).join('')).toContain('5号是恶魔');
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
  expect(rows.at(-1)!.text).toBe('各玩家均已得知自己视角下的身份');
  expect(rows.at(-1)!.entries).toHaveLength(2);
  expect(rows.flatMap(row => row.entries)).toHaveLength(entries.length);
  const firstNight = [...entries,
    journalEntry(6, { type: 'identity.changed', seat: 1, before: 'drunk', after: 'imp' }),
    journalEntry(7, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }),
  ];
  const later = summarizeJournal(firstNight, { storyteller: true });
  expect(later.filter(row => row.text === '各玩家均已得知自己视角下的身份')).toHaveLength(1);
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

it('merges a player choice with the actual false receipt and keeps partial delivery readable', () => {
  const entries = personalJournalEntries(divination(), 5);
  expect(summarizeJournal(entries, { selfSeat: 5 }).map(row => row.text)).toEqual(['你选择了2号和7号，得知他们之中没有恶魔。']);
  expect(summarizeJournal(entries.slice(0, 1), { selfSeat: 5 })[0]!.text).toBe('你选择了2号和7号。');
  expect(entries).toHaveLength(2);
});

it.each([false, true])('explains changed and retained information from historical poison, even after recovery: %s', yes => {
  const entries = divination(yes).map(entry => ({ ...entry, seq: entry.seq + 1, id: `j${entry.seq + 1}` }));
  const history = [
    journalEntry(1, { type: 'status.changed', seat: 5, before: { drunk: false, poisoned: false }, after: { drunk: false, poisoned: true } }),
    ...entries,
    journalEntry(6, { type: 'status.changed', seat: 5, before: { drunk: false, poisoned: true }, after: { drunk: false, poisoned: false } }),
  ];
  const rows = summarizeJournal(entries, { storyteller: true }, history);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.entries).toHaveLength(4);
  expect(rows[0]!.text).toContain('5号中毒');
  expect(rows[0]!.text).toContain(yes ? '仍按原结果告知' : '实际告知');
  expect(rows[0]!.text).not.toContain('你改');
});

it('uses neutral impairment wording for older entries without status and identifies simulations', () => {
  const entries = divination();
  expect(summarizeJournal(entries, { storyteller: true })[0]!.text).toContain('本次能力失效');
  expect(summarizeJournal(entries, { storyteller: true })[0]!.text).not.toContain('5号中毒');
  entries[0] = journalEntry(1, { type: 'action.started', role: 'fortuneteller', sourceRole: 'drunk', abilityKey: 'divination', mode: 'simulated' }, { actorSeat: 5, actionId: 'divination' });
  const text = summarizeJournal(entries, { storyteller: true })[0]!.text;
  expect(text).toContain('5号酒鬼以占卜师身份选择了2号和7号');
  expect(text).toContain('参考结果');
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
  expect(rows[2]!.text).not.toContain('本应');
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
  expect(text).toContain('选择了2号和7号');
  expect(text).toContain('1号和4号之中没有恶魔');
  expect(text).not.toContain('他们之中');
});

it('summarizes unlinked Spy display lifecycles while preserving separate authorizations', () => {
  const entries = (['authorized', 'opened', 'collapsed', 'opened', 'ended', 'authorized', 'ended'] as const)
    .map((state, index) => journalEntry(index + 1, { type: 'grimoire.display', recipientSeat: 5, state }));
  const rows = summarizeJournal(entries, { selfSeat: 5 });
  expect(rows.map(row => row.text)).toEqual(['你查看了魔典。', '你获准查看魔典，本次未打开。']);
  expect(rows[0]!.entries).toHaveLength(5);
  expect(rows[1]!.entries).toHaveLength(2);
});

it('can correlate an older receipt without actor metadata when the action owner is explicit', () => {
  const entries = divination().map(entry => entry.event.type === 'information.received' ? { ...entry, actorSeat: undefined } : entry);
  expect(summarizeJournal(entries, { storyteller: true })).toHaveLength(1);
  expect(summarizeJournal(entries, { storyteller: true })[0]!.text).toContain('实际告知「没有恶魔」');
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

it('retains independent consequences and all five category facets when summarizing an action', () => {
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'poisoner', abilityKey: 'poison', mode: 'actual' }, { actionId: 'poison', actorSeat: 5 }),
    journalEntry(2, { type: 'ruling.made', role: 'poisoner', abilityKey: 'poison', rule: 'freeform', answer: true }, { actionId: 'poison', actorSeat: 5 }),
    journalEntry(3, { type: 'effect.changed', role: 'poisoner', sourceSeat: 5, targetSeat: 2, kind: 'poisoned', state: 'active', effectId: 'effect' }, { actionId: 'poison', actorSeat: 5 }),
  ];
  const [row] = summarizeJournal(entries, { storyteller: true });
  expect(row!.text).toBe('5号投毒者对2号的毒生效了。');
  expect(row!.categories).toEqual(['ability', 'ruling', 'state']);
  expect(row!.entries).toHaveLength(3);
});
