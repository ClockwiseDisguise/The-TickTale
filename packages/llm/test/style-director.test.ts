import { expect, it } from 'vitest';
import type { PersonaCard } from '@ticktale/content/personas';
import { snapshotPlayerTask } from '../src/player/context.js';
import { directSpeechStyle } from '../src/player/style-director.js';
import type { PlayerContext, PlayerSpeechTask } from '../src/player/types.js';
import { context } from './player-fixtures.js';

const proactive = { kind: 'speech', trigger: 'proactive', channel: 'public' } as const;
const card: PersonaCard = {
  id: 'tester', name: '测试', nickname: '阿甲', maxBubbles: 1, temperament: '轻快',
  rhythm: '多用短句', underPressure: '不慌不忙举证', dramaLevel: 'high', dramaFlavor: '假装站错边',
};
function table(count = 0): PlayerContext {
  const base = context();
  return {
    ...base, day: 2, dayCourt: { ...base.dayCourt!, day: 2, aliveCount: 8 },
    publicChat: Array.from({ length: count }, (_, index) => ({
      ...base.publicChat[0]!, id: 'c' + index, from: base.self.seat, text: '我第' + index + '次说话的开头',
    })),
  };
}

it('rotates across the last two published angles and only uses the acting seat’s last three openings', () => {
  const recentAngles: string[] = [];
  for (let i = 0; i < 5; i++) {
    const task = snapshotPlayerTask({ ...proactive, recentAngles }) as PlayerSpeechTask;
    const input = table(i);
    const style = directSpeechStyle({ ...input, publicChat: [...input.publicChat, context().publicChat[0]!] }, task, card, []);
    expect(task.recentAngles).toEqual(recentAngles.slice(-2));
    expect(task.recentAngles).not.toContain(style.angle);
    expect(style.styleCue).toContain('silent');
    expect([...style.styleCue].length).toBeLessThanOrEqual(90);
    recentAngles.push(style.angle);
    if (i === 4) expect(style.avoidOpeningPrefixes).toEqual(['我第3次说话', '我第2次说话', '我第1次说话']);
  }
});

it('flags repeated four-character openings despite different endings without counting other speakers', () => {
  const base = table(6);
  const lines = ['我厨师0目前', '我厨师0从头', '先看这票是谁', '先看这票怎么', '听完了再决定', '还没听到反驳'];
  const publicChat = base.publicChat.map((row, i) => ({ ...row, from: i === 2 ? 9 : base.self.seat, text: lines[i]! }));
  const style = directSpeechStyle({ ...base, publicChat }, proactive, card, []);
  expect(style.avoidOpeningPrefixes).toEqual(['还没听到反驳', '听完了再决定', '先看这票怎么', '我厨师0']);
});

it.each([['low', 10], ['mid', 12], ['high', 15]] as const)('spaces out optional drama by persona level %s', (dramaLevel, count) => {
  const styles = Array.from({ length: 60 }, (_, index) =>
    directSpeechStyle(table(index), proactive, { ...card, dramaLevel }, []));
  expect(styles.filter(row => row.styleCue.includes(card.dramaFlavor))).toHaveLength(count);
});

it('suppresses bait under visible risk, madness and final votes, even on a scheduled dramatic turn', () => {
  const input = table(2);
  const style = (ctx: PlayerContext) => directSpeechStyle(ctx, proactive, card, ['saint']);
  expect(style(input).styleCue).toContain(card.dramaFlavor);
  const risk = { ...input, publicChat: [...input.publicChat, { ...context().publicChat[0]!, text: '我是圣徒' }] };
  expect(style(risk).styleCue).not.toContain(card.dramaFlavor);
  expect(style({ ...input, dayCourt: { ...input.dayCourt!, aliveCount: 4 } }).styleCue).not.toContain(card.dramaFlavor);
  const madnessConstraint = '你必须疯狂地证明自己是占卜师，违背可能被处决。';
  const constrained = style({ ...input, self: { ...input.self, madnessConstraint } });
  expect(constrained.styleCue.startsWith(madnessConstraint)).toBe(true);
  expect(constrained.styleCue).not.toContain(card.dramaFlavor);
  expect(style({ ...input, self: { ...input.self, role: 'mutant' } }).styleCue).toContain('外来者');
});

it('gives short, distinct instructions for court, whispers and authorized evil coordination', () => {
  const input = table();
  const style = (task: PlayerSpeechTask) => directSpeechStyle(input, task, card, []);
  expect(style({ ...proactive, trigger: 'defense' }).styleCue).toContain(card.underPressure);
  expect(style({ ...proactive, trigger: 'prosecute' }).styleCue).not.toContain('silent');
  expect(style({ ...proactive, channel: 'direct', to: 1 }).styleCue).toContain('私聊');
  const demon: PlayerContext = { ...input, day: 1, self: {
    ...input.self, alignment: 'evil', recognition: { audience: 'demon', demons: [2], minions: [4] },
  } };
  expect(directSpeechStyle(demon, { ...proactive, channel: 'evil' }, card, []).styleCue).toContain('伪装');
});

const twinReceipt = '收到设置信息：11号的角色是邪恶双子。';
function twinTable(madnessConstraint?: string): PlayerContext {
  const base = context();
  return {
    ...base,
    self: { ...base.self, role: 'savant', roleName: '博学者', madnessConstraint },
    board: [...base.board, { ...base.board[0]!, seat: 11 }],
    information: [{ id: 'partner', day: 0, phase: 'night', text: twinReceipt }],
    publicChat: [],
  };
}

it.each([undefined, '你必须疯狂地证明自己是筑梦师，违背可能被处决。'])(
  '09 D1: promptly warns once and repeats the warning during defense, subject to madness (%s)', madness => {
    const input = twinTable(madness);
    const spoken = { ...input, publicChat: [{
      id: 'sent', day: 1, phase: 'day' as const, from: 2, text: '我跟11号有双子风险，处决我好人立即输。',
    }] };
    const style = (ctx: PlayerContext, trigger: PlayerSpeechTask['trigger']) =>
      directSpeechStyle(ctx, { ...proactive, trigger }, card, ['eviltwin']);
    for (const cue of [style(input, 'opening').styleCue, style(input, 'proactive').styleCue, style(spoken, 'defense').styleCue]) {
      if (madness) expect(cue.startsWith(madness)).toBe(true);
      expect(cue).toContain('11号有双子风险');
      expect(cue).toContain('处决我好人会立刻输');
      expect(cue).toContain('别编查验');
      expect(cue).not.toMatch(/博学者|收到设置信息|11号的角色|silent/u);
      expect(cue.length).toBeLessThanOrEqual(90);
    }
    expect(style(spoken, 'defense').styleCue).toContain('辩护');
    expect(style(spoken, 'proactive').styleCue).toContain('silent');
    expect(directSpeechStyle(input, { ...proactive, channel: 'direct', to: 4 }, card, ['eviltwin']).styleCue).not.toContain('双子');
  });

it('does not invent a first-person twin warning from a claim, reading, inactive pair or unavailable role', () => {
  const input = twinTable();
  const style = (ctx: PlayerContext, script = ['eviltwin']) =>
    directSpeechStyle(ctx, { ...proactive, trigger: 'defense' }, card, script).styleCue;
  for (const text of [
    '我当时是筑梦师，收到能力信息：11号是博学者或邪恶双子。',
    '我当时是守鸦人，收到能力信息：11号的角色是邪恶双子。',
    '收到能力信息：11号的角色是镜像双子。',
  ]) {
    expect(style({ ...input,
      information: [{ ...input.information[0]!, text }],
      publicChat: [{ id: 'claim', day: 1, phase: 'day', from: 11, text: '我跟2号是双子。' }],
    })).not.toContain('双子');
  }
  expect(style(input, [])).not.toContain('双子');
  expect(style({ ...input, self: { ...input.self, alignment: 'evil' } })).not.toContain('双子');
  expect(style({ ...input, board: input.board.map(p => p.seat === 11 ? { ...p, alive: false } : p) })).not.toContain('双子');
});
