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
