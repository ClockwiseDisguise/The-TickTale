import { expect, it } from 'vitest';
import { createQualityTable, scriptPlayerTurn } from '../support/room-ai-quality-fixture.js';

const secret = '我是圣徒？不，我昨晚主动验了22号，数字是-9。  原话就这样。';
const claim = '我是调查员，昨晚我主动验了4号为善良。';
const replies = ['2号，你是调查员？2号你先回答。', '桌上有八个座位。'] as const;

async function runTextVariant(body: string) {
  const table = await createQualityTable({
    roles: ['chef', 'saint', 'investigator', 'poisoner', 'mayor', 'empath', 'soldier', 'imp'],
    humanSeats: [1, 3, 4, 5, 6, 7, 8],
    answer(input) {
      if (input.task.kind !== 'speech') return scriptPlayerTurn(input);
      if (input.task.channel === 'direct') return { update: {}, answer: { say: [secret] } };
      return { update: {}, answer: { say: [claim] } };
    },
  });
  try {
    await table.until(view => view.lifecycle === 'ready' && !view.busy, 'setup');
    await table.command('enterNight');
    await table.until(view => view.phase === 'night' && !view.busy, 'first night');
    await table.command('enterDay');
    await table.until(view => view.dayStage === 'chat' && !view.busy, 'day chat');
    const human = table.humans.get(1)!;
    for (let index = 0; index < 2; index++) await table.send(human, 'chat.send', { channel: 'public', body });
    await table.send(human, 'chat.send', { channel: 'direct', peerAccountId: table.seatIds.get(2), body: '仅一二号可见' });
    await table.pump(25);

    const publicCall = table.calls.find(call => call.input.task.kind === 'speech' && call.input.task.channel === 'public'
      && call.input.publicLog.some(group => group.entries.some(entry => entry.text === body)));
    expect(publicCall?.input.publicLog.flatMap(group => group.entries).filter(entry => entry.kind === 'chat' && entry.from === 1 && entry.text === body)).toHaveLength(2);
    const directCall = table.calls.find(call => call.input.task.kind === 'speech' && call.input.task.channel === 'direct');
    expect(directCall?.input.privateLog.flatMap(group => group.entries)).toContainEqual(expect.objectContaining({ kind: 'chat', from: 1, to: 2, text: '仅一二号可见' }));
    expect(table.chat.some(row => row.channel === 'public' && row.entry.body === claim),
      JSON.stringify({ metrics: table.metrics, warnings: table.warnings, calls: table.calls.map(call => [call.input.task, call.output]) })).toBe(true);
    const direct = table.chat.find(row => row.entry.body === secret);
    expect(direct).toMatchObject({ channel: 'direct', recipients: expect.arrayContaining([human.id, table.seatIds.get(2)]) });
    expect(direct?.recipients).not.toContain(table.seatIds.get(3));
    const outsider = await table.snapshot(table.humans.get(3)!);
    expect(JSON.stringify(outsider)).not.toContain('仅一二号可见');
    expect(JSON.stringify(outsider)).not.toContain(secret);
    expect(table.calls.every(call => call.messages.length === 2 && !('repair' in call.input))).toBe(true);
    expect(table.failures).toEqual([]);
    await table.close();
    expect(table.summaries[0]?.speechCost.delivered.requests).toBeGreaterThanOrEqual(2);
    expect(table.summaries[0]?.speechCost.unlinked.requests).toBe(0);
  } finally { await table.close(); }
}

it.each(replies)('keeps the actual public prompt history and private delivery intact for %s', async body => {
  await runTextVariant(body);
}, 30_000);
