// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { getCopy, serverText, setLocale } from '../../src/shared/i18n';
import { ROLES } from '../../src/shared/roles/catalog';
import { englishGuide } from '../../src/features/wiki/englishRoles';
import { actionText } from '../../src/features/game/actions/actionText';
import { informationConstraint, informationPlanEffects } from '../../src/features/game/actions/informationEffects';
import { renderInformation } from '../../src/features/game/journal/journalRendering';
import { hostSnapshot } from '../fixtures/snapshots';
import type { InformationPlanForm } from '@ticktale/core';

afterEach(() => { setLocale('zh-CN'); });

it('has an English name, ability, rules, example and advice for every catalogue entry', () => {
  setLocale('en');
  const { label, ability } = getCopy();
  for (const role of ROLES) {
    const guide = englishGuide(role.id);
    expect(guide, role.id).toBeDefined();
    for (const field of [label(role.name), ability(role), ...Object.values(guide!)]) {
      expect(field, role.id).toBeTruthy();
      expect(field, role.id).not.toMatch(/\p{Script=Han}/u);
    }
  }
});

it('distinguishes false information from an unrestricted choice and only describes the selected registration', () => {
  setLocale('en');
  const message = { type: 'evilNeighborCount' as const, count: 1 };
  expect(informationConstraint('malady', message, '共情者', 'drunk')).toMatch(/drunk.*may.*true or false/);
  expect(informationConstraint('unrestricted', message, '共情者', 'poisoned')).toMatch(/Empath is poisoned/);
  expect(informationConstraint('vortox', message, '共情者')).toMatch(/must give a false number/);
  const option = { id: 'one', message, registrationVariantIds: ['a', 'b'] };
  const form: InformationPlanForm = {
    type: 'informationPlan', plan: { id: 'p', actionId: 'n', revision: 1, options: [option], defaultVariantByOption: {} },
    registrationVariants: ['a', 'b'].map((id, index) => ({ id, changes: [{
      targetSeat: index + 2, reading: 'alignment', role: 'recluse', team: 'outsider', alignment: 'evil',
    }] })),
  };
  const notes = informationPlanEffects(form, { reason: 'information', truth: { ...message, count: 0 } },
    option, 'a', 'Empath', id => id, n => '#' + n);
  expect(notes.join(' ')).toContain('#2 registers as evil. The result changes from 0 to 1.');
  expect(notes.join(' ')).not.toContain('#3');
});

it('preserves user wording across locales and keeps the actual receipt distinct from the ruling', async () => {
  const message = { type: 'playerRole' as const, player: { seat: 2 }, role: 'fortuneteller' };
  const nickname = '说书人';
  const seats = hostSnapshot().seats.map(s => ({ ...s, name: nickname }));
  setLocale('en');
  expect(renderInformation(message, () => nickname)).toBe('说书人 is the Fortune Teller.');
  expect(actionText('2号·说书人登记为邪恶，计数由0变为1。', seats)).toBe('#2 说书人 registers as evil. Count: 0 → 1.');
  expect(serverText('私聊收件人不能是自己')).toBe('You cannot send a private message to yourself.');
  await setLocale('zh-TW');
  expect(getCopy().label('设置')).toBe('設定');
  expect(getCopy().label('说书人')).toBe('說書人');
  expect(renderInformation(message, () => nickname)).toBe('说书人的角色是占卜師。');
  expect(renderInformation({ type: 'secretWord', word: nickname })).toBe('你的秘密詞是「说书人」。');
  expect(actionText('2號 说书人被视为邪恶', seats)).toBe('2號 说书人被視為邪惡');
  expect(getCopy().scriptName('homebrew', '说书人的剧本')).toBe('说书人的剧本');
  expect(serverText('说书人')).toBe(nickname);
  setLocale('zh-CN');
  expect(renderInformation(message, () => nickname)).toBe('说书人的角色是占卜师。');
});
