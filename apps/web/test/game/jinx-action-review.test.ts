import { expect, it } from 'vitest';
import { journalRoleName, verdictReasonText } from '@ticktale/characters/journal-text';
import { confirmationPresentation } from '../../src/features/game/actions/actionReferenceCopy';
import { confirmationEffect } from '../../src/features/game/actions/storytellerDetails';
import { compactEntry } from '../../src/features/game/journal/summaryText';
import { journalEntry } from '../fixtures/journal';
import { targetAction } from '../fixtures/snapshots';

const note = (reference: Record<string, unknown>) => confirmationEffect(reference, seat => seat + '号', journalRoleName);
const review = (role: string, cardReference: unknown) => confirmationPresentation({ ...targetAction(role), cardReference });

it('distinguishes the rule from the chosen player and explains only an applicable outcome', () => {
  const choice = { action: 'nightBenefit', targets: [2], role: 'farmer', eligible: true };
  const card = review('Leviathan', choice);
  expect(card.prompt).toContain('农夫');
  expect(card.targetSeats).toEqual([2]);
  expect(card.roleIds).toEqual([]);
  expect(note({ ...choice, matched: false, impaired: true })).toBeUndefined();
  expect(note({ ...choice, matched: true })).toBeUndefined();
  expect(review('Leviathan', { ...choice, matched: true }).prompt).toContain('不会因此死亡');
  const banshee = { ...choice, matched: true, role: 'banshee', lethal: true };
  expect(note(banshee)).toBeUndefined();
  expect(review('Leviathan', banshee).prompt).toContain('死亡');
  expect(note({ ...banshee, state: 'knownProtected' })).toContain('保护');
  expect(note({ ...banshee, targetEffective: false })).toContain('无法获得额外');
  expect(note({ ...banshee, impaired: true, impairment: 'poisoned' })).toContain('中毒');
  const entry = journalEntry(1, { type: 'choice.made', chooserSeat: 1, displayRole: 'leviathan',
    choiceContext: '农夫', choiceKind: 'player', selection: { seats: [2] } });
  expect(compactEntry(entry)).toMatch(/农夫.*2号/);
});

it('shows the final transformation alone and explains a redirect only when it changes the target', () => {
  const choice = { action: 'transform', originalTarget: 1, targets: [2], role: 'damsel' };
  expect(review('PitHag', choice).targetSeats).toEqual([2]);
  expect(note(choice)).toMatch(/1号.*2号/);
  expect(note({ ...choice, originalTarget: 2 })).toBeUndefined();
  const summon = { action: 'summon', targets: [2], role: 'imp', storytellerTarget: true };
  expect(review('Summoner', summon).prompt).toMatch(/你选的玩家.*召唤师选的恶魔角色/);
  expect(note(summon)).toBeUndefined();
});

it('distinguishes a formula from a grant and keeps the result out of a public guess', () => {
  expect(review('Alchemist', { action: 'learnAbility', role: 'spy' }).prompt).toContain('配方');
  expect(review('Alchemist', { action: 'learnAbility', role: 'poisoner' }).prompt).toContain('获得的能力');
  const guess = compactEntry(journalEntry(1, { type: 'public.claim', seat: 1, claim: { type: 'custom', tag: 'alchemist-widow', text: '4' } }));
  expect(guess).toMatch(/炼金术士.*猜测.*4号.*寡妇/);
  expect(guess).not.toMatch(/alchemist|猜对|猜错|恶魔/);
});

it('uses the same win reason in the log and result, including executions without death', () => {
  const reason = 'leviathan-good-executions';
  const text = compactEntry(journalEntry(1, { type: 'game.ended', reason, winner: 'evil' }));
  expect(text).toContain(verdictReasonText(reason, 'evil'));
  expect(text).toContain('被处决两次');
  expect(text).not.toContain('死于处决');
  expect(verdictReasonText('al-hadikhia-mastermind', 'evil')).toContain('当晚');
  expect(verdictReasonText('al-hadikhia-mastermind', 'good')).toContain('未能');
});
