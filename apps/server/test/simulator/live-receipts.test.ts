import { expect, it, vi } from 'vitest';
import { actionCardSchema, type ActionCardDto, type JournalPageDto } from '@ticktale/protocol';
import { playerReceipts } from '../../src/application/simulator/live-storytelling/receipts.js';

const last: ActionCardDto = {
  cardId: 'own-card:205', eventId: 'j4', actionId: 'own-action:98', groupId: 'N5', phaseKey: 'N5', stepIndex: 204,
  viewer: 'player', actorSeat: 2, family: 'result', stage: 'delivered', canSubmit: false, revision: 1,
  content: { type: 'information', message: { type: 'alignment', alignment: 'good' } },
};
const game = { journalEpoch: 'session', journalHead: 4, actionCards: [last] };
function entry(seq: number, seat: number): JournalPageDto['entries'][number] {
  return { id: 'j' + seq, seq, day: seq === 4 ? 4 : 0, phase: 'night', category: 'ability',
    audience: { kind: 'seat', seat }, event: { type: 'information.received', recipientSeat: seat, channel: 'ability',
      actualMessage: { type: 'alignment', alignment: 'good' } } };
}

it('长局按接收者日志分页补回早期信息，排除初始身份和其他席位，不重复最近的回执', async () => {
  const deal: JournalPageDto['entries'][number] = { ...entry(1, 2),
    event: { type: 'information.received', recipientSeat: 2, channel: 'setup',
      actualMessage: { type: 'identity', role: 'soldier', alignment: 'good' } } };
  const read = vi.fn(async (offset: number) => ({ epoch: 'session', head: 4, hasMore: offset === 0,
    entries: offset === 0 ? [deal, entry(2, 1)] : [entry(3, 2), entry(4, 2)] }));
  const result = await playerReceipts(game, 2, read);
  expect(read.mock.calls).toEqual([[0], [2]]);
  expect(actionCardSchema.array().parse(result)).toEqual([
    expect.objectContaining({ actorSeat: 2, viewer: 'player', eventId: 'j3', phaseKey: 'N1', canSubmit: false }), last,
  ]);
});

it('完整快照不额外读日志，分页期间对局已变化则拒绝交接', async () => {
  const read = vi.fn(async () => ({ epoch: 'different', head: 4, hasMore: false, entries: [] }));
  const first = { ...last, stepIndex: 0 };
  expect(await playerReceipts({ ...game, actionCards: [first] }, 2, read)).toEqual([first]);
  expect(read).not.toHaveBeenCalled();
  await expect(playerReceipts(game, 2, read)).rejects.toMatchObject({ code: 'invalid-game' });
});
