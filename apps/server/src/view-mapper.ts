import { decisionSchema, gameSchema, type DecisionDto, type GameDto, type LogDto, type LogViewDto } from '@ticktale/protocol';
import type { GameLogEntry } from '@ticktale/core';
import type { GameLogView, GameSessionSnapshot } from '@ticktale/room';

export function mapLogEntry(entry: GameLogEntry): LogDto {
  return {
    seq: entry.seq, day: entry.day, phase: entry.phase, type: entry.type,
    // core 的 JsonValue 使用只读数组，协议 z.json() 推导出可变数组；值本身已经是 JSON。
    data: entry.data as LogDto['data'],
    ...(entry.source.actor === 'plugin' ? { sourceSeat: entry.source.seat, ...(entry.source.roleId ? { sourceRoleId: entry.source.roleId } : {}) } : {}),
    ...(entry.visibility.scope === 'player' ? { recipientSeat: entry.visibility.seat } : {}),
  };
}

export function mapLogView(view: GameLogView): LogViewDto {
  return { entries: view.entries.map(mapLogEntry), head: view.head, hasMore: view.hasMore };
}

/**
 * Deliberately map the already projected domain view, never the engine state.
 * `logHead` is the one session-level scalar here; log contents are fetched through `session.log`.
 */
export function mapGameSnapshot(snapshot: GameSessionSnapshot): GameDto | null {
  const view = snapshot.view;
  if (!view) return gameSchema.parse({
    id: snapshot.gameId, lifecycle: snapshot.lifecycle, busy: snapshot.busy, operation: snapshot.operation,
    storytellerControl: snapshot.storytellerControl, phase: 'night', dayNumber: 0,
    actions: snapshot.actions, players: [], logHead: snapshot.logHead, decisions: snapshot.decisions.map(({ decision, canAnswer, deadline, delegated }) => mapDecision(decision, canAnswer, deadline, delegated)),
    voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
  });
  return gameSchema.parse({
    ...(snapshot.grimoire ? { grimoire: snapshot.grimoire } : {}),
    ...(snapshot.grimoireCompleted ? { grimoireCompleted: true } : {}),
    ...(snapshot.storytellerControl ? { storytellerControl: snapshot.storytellerControl } : {}),
    id: view.gameId, lifecycle: snapshot.lifecycle, busy: snapshot.busy,
    ...(snapshot.operation ? { operation: snapshot.operation } : {}),
    phase: view.phase, dayNumber: view.dayNumber,
    dayStage: snapshot.dayStage,
    pendingDeclaration: snapshot.pendingDeclaration, declarationResult: snapshot.declarationResult,
    executedToday: snapshot.executedToday, dayPreview: snapshot.dayPreview,
    ...(snapshot.pendingNomination ? { pendingNomination: snapshot.pendingNomination } : {}),
    ...(snapshot.phaseDeadline ? { phaseDeadline: snapshot.phaseDeadline } : {}),
    players: view.players.map(player => {
      const revealed = snapshot.revealedIdentities?.find(identity => identity.seat === player.seat);
      if (view.kind === 'storyteller' && 'role' in player && 'status' in player && 'votes' in player) {
        return { seat: player.seat, alive: player.alive, role: player.role, alignment: player.alignment,
          drunk: player.status.drunk, poisoned: player.status.poisoned, deadVoteAvailable: player.votes === 'unlimited' || player.votes > 0 };
      }
      return { seat: player.seat, alive: player.alive,
        ...(revealed ? { role: revealed.role, alignment: revealed.alignment } : {}),
        ...(view.kind === 'player' && view.self.seat === player.seat && !player.alive && snapshot.deadVoteAvailable !== undefined
          ? { deadVoteAvailable: snapshot.deadVoteAvailable } : {}),
      };
    }),
    ...(view.kind === 'player' ? { self: { completedDeclarationIntents: snapshot.completedDeclarationIntents ? [...snapshot.completedDeclarationIntents] : undefined, remaining: snapshot.knownAbilityRemaining, seat: view.self.seat, role: view.self.identity?.role ?? null, alignment: view.self.identity?.alignment ?? null } } : {}),
    ...(view.kind === 'player' && view.self.identity?.role === 'butler' && snapshot.voting
      && view.players.find(player => player.seat === view.self.seat)?.alive && snapshot.butlerVote
      ? { butlerVote: snapshot.butlerVote } : {}),
    actions: snapshot.actions,
    logHead: snapshot.logHead,
    decisions: snapshot.decisions.map(({ decision, canAnswer, deadline, delegated }) => mapDecision(decision, canAnswer, deadline, delegated)),
    voting: snapshot.voting, nominations: view.dayState.nominations, pendingExecution: view.dayState.pendingExecution,
    executionResolved: snapshot.executionResolved, verdict: view.verdict,
    ...(snapshot.error ? { error: '操作无法完成，请检查当前阶段或刷新后重试' } : {}),
  });
}

function record(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function seats(value: unknown): number[] { return array(value).map(item => record(item).seat).filter((seat): seat is number => typeof seat === 'number'); }
function roles(value: unknown): string[] { return array(value).map(item => typeof item === 'string' ? item : record(item).id).filter((id): id is string => typeof id === 'string'); }

function mapDecision(decision: { readonly id: string; readonly kind: string; readonly ownerSeat?: number; readonly question: unknown }, canAnswer: boolean, deadline?: number, delegated?: boolean): DecisionDto {
  const question = record(decision.question);
  const storyteller = decision.kind === 'storyteller';
  const form = storyteller ? record(question.form) : {};
  const count = record(question.count);
  const type = form.type === 'grimoire' ? 'grimoire' : form.type === 'information' ? 'information' : form.type === 'confirmation' ? 'confirmation' : storyteller && question.type === 'registerPlayer' ? 'registerPlayer' : form.type === 'recognition' ? 'recognition' : form.type === 'pairInformation' ? 'pairInformation' : form.type === 'bluffs' ? 'bluffs'
    : question.type === 'choosePlayer' || question.type === 'chooseRole' || question.type === 'chooseAlignment' ? question.type : 'freeform';
  const min = type === 'bluffs' ? Number(form.count ?? 3) : type === 'choosePlayer' ? Number(count.min ?? 1) : 1;
  const max = type === 'bluffs' ? Number(form.count ?? 3) : type === 'choosePlayer' ? Number(count.max ?? 1) : 1;
  const pairs = type === 'pairInformation' ? array(form.pairs).map(value => {
    const pair = record(value); return { first: pair.first, second: pair.second, roles: roles(pair.roles) };
  }) : [];
  return decisionSchema.parse({
    id: decision.id, kind: decision.kind, type, prompt: typeof question.prompt === 'string' ? question.prompt : '请作出选择', canAnswer,
    ...(deadline !== undefined ? { deadline, delegated } : {}),
    ...(decision.ownerSeat !== undefined ? { ownerSeat: decision.ownerSeat } : {}),
    ...(typeof question.actorSeat === 'number' ? { actorSeat: question.actorSeat } : {}),
    ...(typeof question.roleId === 'string' ? { roleId: question.roleId } : {}),
    candidates: type === 'choosePlayer' ? seats(question.candidates) : type === 'pairInformation' ? [...new Set(pairs.flatMap(pair => [pair.first, pair.second]))] : [], min, max,
    roles: type === 'bluffs' ? roles(form.roles) : type === 'chooseRole' ? roles(question.candidates) : type === 'pairInformation' ? [...new Set(pairs.flatMap(pair => pair.roles))] : [],
    pairs,
    ...(type === 'information' ? { information: form } : {}),
    ...(type === 'grimoire' ? { grimoire: form } : {}),
    ...(type === 'registerPlayer' ? { registration: { player: record(question.player).seat, allowed: question.allowed } } : {}),
    allowNone: form.allowNone === true, ...(typeof form.noneType === 'string' ? { noneType: form.noneType } : {}),
    ...(storyteller && question.reference !== undefined ? { reference: question.reference } : {}),
    ...(type === 'recognition' ? { reference: { audience: form.audience, demon: form.demon, minions: form.minions } } : {}),
  });
}
