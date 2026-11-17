import type { PlayerContext, PlayerFact, PlayerObservation, PlayerPhase } from './types.js';
import { boolean, integer, member, text, unique } from './validation.js';

const phases: readonly PlayerPhase[] = ['setup', 'night', 'day'];
function fact(row: PlayerFact): PlayerFact {
  return { id: text(row.id, 200), day: integer(row.day, 0), phase: member(row.phase, phases), text: text(row.text) };
}
function observations(rows: readonly PlayerObservation[], owner: string) {
  return [...new Map(rows.filter(row => row.playerId === owner).map(row => [row.id, { ...fact(row), playerId: owner }])).values()];
}

/** Projection deliberately reconstructs every field, including nested rows. */
export function projectPlayerContext(input: PlayerContext, maxChars: number) {
  const gameId = text(input.gameId, 200), playerId = text(input.playerId, 200);
  const players = input.players.map(row => ({ id: text(row.id, 200), seat: integer(row.seat), name: text(row.name, 100), alive: boolean(row.alive) }));
  unique(players.map(row => row.id));
  unique(players.map(row => row.seat));
  if (!players.some(row => row.id === playerId && row.seat === input.seat)) throw new Error('玩家和座位不匹配');
  const messages = new Map<string, { gameId: string; seq: number; day: number; phase: PlayerPhase;
    senderId: string; recipientId?: string; body: string; interpretation: string }>();
  for (const row of input.chat ?? []) {
    if (row.gameId !== gameId || (row.recipientId !== undefined && row.senderId !== playerId && row.recipientId !== playerId)) continue;
    const senderId = text(row.senderId, 200);
    const participants = [senderId];
    if (row.recipientId !== undefined) {
      if (row.recipientId === senderId) throw new Error('私聊双方不能相同');
      participants.push(text(row.recipientId, 200));
      participants.sort();
    }
    // seq is channel-local. Include both participants for private messages.
    const key = JSON.stringify([gameId, row.recipientId === undefined ? 'public' : participants, integer(row.seq)]);
    messages.set(key, { gameId, seq: row.seq, day: integer(row.day, 0), phase: member(row.phase, phases), senderId,
      ...(row.recipientId === undefined ? {} : { recipientId: row.recipientId }), body: text(row.body, 600), interpretation: 'unverified-player-claim' });
  }
  const context = {
    gameId, playerId, seat: integer(input.seat), day: integer(input.day, 0), phase: member(input.phase, phases),
    ...(input.stage === undefined ? {} : { stage: text(input.stage, 100) }),
    self: { role: input.self.role === null ? null : text(input.self.role, 100), alignment: member(input.self.alignment, ['good', 'evil', null] as const) },
    players,
    scriptRoles: (input.scriptRoles ?? []).map(row => ({ id: text(row.id, 100), name: text(row.name, 100), ability: text(row.ability) })),
    information: observations(input.information ?? [], playerId),
    publicFacts: [...new Map((input.publicFacts ?? []).map(row => [row.id, fact(row)])).values()],
    actions: observations(input.actions ?? [], playerId), chat: [...messages.values()], historyTruncated: false,
  };
  // Preserve identity and rules, then private information, before older conversation.
  let chars = JSON.stringify(context).length;
  for (const section of [context.chat, context.actions, context.publicFacts, context.information]) {
    let removed = 0;
    while (removed < section.length && chars > maxChars) {
      if (!context.historyTruncated) {
        context.historyTruncated = true;
        chars--; // JSON true is one character shorter than false.
      }
      chars -= JSON.stringify(section[removed]).length + (removed + 1 < section.length ? 1 : 0);
      removed++;
    }
    section.splice(0, removed);
  }
  if (chars > maxChars) throw new Error('必要玩家信息超出上下文预算');
  return context;
}
