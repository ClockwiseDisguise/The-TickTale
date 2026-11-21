import type { PlayerContext, PlayerFact, PlayerObservation, PlayerPhase, PlayerTask } from './types.js';
import { playerRoleMechanics } from './types.js';
import { distinctSpeechRoles } from './role-selection.js';
import { playerChatId } from './evidence.js';
import { snapshotSpeechSettings } from './disclosure.js';
import { projectTaskContext } from './task-context.js';
import { boolean, integer, member, text, unique } from './validation.js';

const phases: readonly PlayerPhase[] = ['setup', 'night', 'day'];
function fact(row: PlayerFact, taskAware: boolean): PlayerFact {
  return { id: text(row.id, 200), day: integer(row.day, 0), phase: member(row.phase, phases), text: text(row.text, taskAware ? Infinity : 4000),
    ...(taskAware && row.claimantSeat !== undefined ? { claimantSeat: integer(row.claimantSeat) } : {}) };
}
function observations(rows: readonly PlayerObservation[], owner: string, taskAware: boolean, includeBluffs = false) {
  return [...new Map(rows.filter(row => row.playerId === owner).map(row => [row.id, { ...fact(row, taskAware), playerId: owner,
    ...(includeBluffs && row.bluffRoleIds ? { bluffRoleIds: unique(row.bluffRoleIds.map(id => text(id, 100))) } : {}) }])).values()];
}

/** Projection deliberately reconstructs every field, including nested rows. */
export function snapshotPlayerContext(input: PlayerContext, task?: PlayerTask) {
  const taskAware = task !== undefined;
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
    if (row.recipientId !== undefined) {
      if (row.recipientId === senderId) throw new Error('私聊双方不能相同');
      text(row.recipientId, 200);
    }
    const id = playerChatId(row);
    messages.set(id, { ...(taskAware ? { id } : {}), gameId, seq: integer(row.seq), day: integer(row.day, 0), phase: member(row.phase, phases), senderId,
      ...(row.recipientId === undefined ? {} : { recipientId: row.recipientId }), body: text(row.body, 600), interpretation: 'unverified-player-claim' });
  }
  const context = {
    gameId, playerId, seat: integer(input.seat), day: integer(input.day, 0), phase: member(input.phase, phases),
    ...(input.stage === undefined ? {} : { stage: text(input.stage, 100) }),
    self: { role: input.self.role === null ? null : text(input.self.role, 100), alignment: member(input.self.alignment, ['good', 'evil', null] as const) },
    players,
    scriptRoles: (input.scriptRoles ?? []).map(row => ({ id: text(row.id, 100), name: text(row.name, 100), ability: text(row.ability),
      ...(taskAware && row.mechanics !== undefined ? { mechanics: member(row.mechanics, playerRoleMechanics) } : {}),
      ...(taskAware && row.missingPublicAbility === true ? { missingPublicAbility: true } : {}) })),
    information: observations(input.information ?? [], playerId, taskAware, task !== undefined && 'reason' in task && input.speechContractVersion === 2),
    publicFacts: [...new Map((input.publicFacts ?? []).map(row => {
      const projected = fact(row, taskAware);
      if (projected.claimantSeat === undefined) return [row.id, projected] as const;
      const speaker = players.find(player => player.seat === projected.claimantSeat);
      const statement = row.statementBody;
      if (statement !== undefined && (typeof statement !== 'string' || !row.text.includes(statement))) throw new Error('声明正文与公开日志不一致');
      return [row.id, { ...projected, ...(statement === undefined ? {} : { statementBody: statement }),
        ...(statement !== undefined && row.observedChatCount !== undefined ? { observedChatCount: integer(row.observedChatCount, 0) } : {}),
        ...(speaker ? { speakerId: speaker.id } : {}), interpretation: 'unverified-player-claim' as const }] as const;
    })).values()],
    actions: observations(input.actions ?? [], playerId, taskAware), chat: [...messages.values()], historyTruncated: false,
  };
  if (task && 'reason' in task) context.scriptRoles = distinctSpeechRoles(context.scriptRoles, context.self.role);
  return { ...context, ...(task && 'reason' in task ? snapshotSpeechSettings(input, context.scriptRoles) : {}) };
}

export function projectPlayerContext(input: PlayerContext, maxChars: number, task?: PlayerTask) {
  const context = snapshotPlayerContext(input, task);
  if (task) return projectTaskContext(context, task, maxChars);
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
