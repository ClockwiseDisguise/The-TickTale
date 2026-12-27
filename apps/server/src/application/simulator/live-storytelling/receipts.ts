import { journalPageSchema, type ActionCardDto, type GameDto } from '@ticktale/protocol';
import { SinglePlayerError } from '../error.js';

/** Only read the recipient's paginated stream when the beginning of their deck is missing. */
export async function playerReceipts(game: Pick<GameDto, 'actionCards' | 'journalEpoch' | 'journalHead'>,
  seat: number, pageAfter: (offset: number) => Promise<unknown>) {
  const cards = game.actionCards ?? [];
  const recent = cards.filter(card => card.viewer === 'player' && card.stage === 'delivered'
    && card.content.type === 'information' && card.actorSeat === seat);
  // Player step indices are seat-local, monotonically increasing from zero.
  if (!cards[0]?.stepIndex) return recent;

  const older: ActionCardDto[] = [];
  let offset = 0;
  while (offset < game.journalHead) {
    const page = journalPageSchema.parse(await pageAfter(offset));
    if (page.epoch !== game.journalEpoch || page.head !== game.journalHead || !page.entries.length) {
      throw new SinglePlayerError(409, 'invalid-game');
    }
    for (const entry of page.entries) {
      if (entry.id === recent[0]?.eventId) return [...older, ...recent];
      const event = entry.event;
      if (entry.audience.kind !== 'seat' || entry.audience.seat !== seat
        || event.type !== 'information.received' || event.recipientSeat !== seat) continue;
      const message = event.actualMessage;
      if (message.type === 'identity' && event.channel === 'setup' && entry.day === 0 && !entry.actionId) continue;
      const phaseKey = entry.phase === 'night' ? `N${entry.day + 1}` as const : `D${entry.day}` as const;
      older.push({
        viewer: 'player', actorSeat: seat, stage: 'delivered', family: 'result', canSubmit: false,
        cardId: 'receipt:' + entry.id, eventId: entry.id, actionId: entry.actionId ?? entry.id,
        groupId: phaseKey, phaseKey, stepIndex: entry.seq, revision: 1,
        displayRoleId: message.type === 'identity' ? message.role : event.displayRole,
        content: { type: 'information', message },
      });
    }
    offset += page.entries.length;
  }
  return older;
}
