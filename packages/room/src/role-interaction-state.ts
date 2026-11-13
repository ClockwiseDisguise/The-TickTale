import type { NightProgress, PendingDecision } from '@ticktale/core';

export interface RoleActionSummary {
  readonly id: string;
  readonly night: number;
  readonly actorSeat: number;
  readonly roleId: string;
  readonly state: NightProgress['state'] | 'choosing' | 'submitted' | 'received';
  readonly targets: readonly number[];
  readonly roleTargets: readonly string[];
  readonly results?: readonly unknown[];
}
interface Action extends Omit<RoleActionSummary, 'state' | 'targets' | 'roleTargets' | 'results'> {
  state: RoleActionSummary['state']; targets: number[]; roleTargets: string[]; results: unknown[];
  perceivedRole: string; visible: boolean; decisionIds: string[];
  order: number;
  identityRevision: number;
}

/** Session-local, observational ledger. Choices never assert effect success. */
export function createRoleInteractionState(perceived: (seat: number) => string | undefined) {
  const actions = new Map<string, Action>();
  const identityRevisions = new Map<number, number>();
  let next = 0;
  function progress(event: NightProgress) {
    const previous = actions.get(event.id);
    if (previous) { previous.state = event.state; return; }
    actions.set(event.id, { ...event, identityRevision: identityRevisions.get(event.actorSeat) ?? 0, perceivedRole: perceived(event.actorSeat) ?? event.roleId,
      targets: [], roleTargets: [], results: [], visible: false, decisionIds: [] });
  }
  function opened(decision: PendingDecision, night: number) {
    if (decision.kind === 'vote') return;
    const question = decision.question as { actorSeat?: number; roleId?: string };
    const seat = decision.ownerSeat ?? question.actorSeat;
    if (seat === undefined || !question.roleId) return;
    let action = [...actions.values()].findLast(action => action.night === night && action.actorSeat === seat
      && !['queued', 'completed', 'skipped'].includes(action.state));
    if (!action) {
      const id = `decision-action:${night}:${next++}`;
      action = { id, night, actorSeat: seat, roleId: question.roleId, identityRevision: identityRevisions.get(seat) ?? 0, perceivedRole: perceived(seat) ?? question.roleId,
        state: 'running', order: Number.POSITIVE_INFINITY, targets: [], roleTargets: [], results: [], visible: false, decisionIds: [] };
      actions.set(id, action);
    }
    if (!action.decisionIds.includes(decision.id)) action.decisionIds.push(decision.id);
    if (decision.ownerSeat !== undefined) { action.visible = true; action.state = 'choosing'; }
  }
  function answered(decision: PendingDecision, answer: unknown) {
    const action = [...actions.values()].find(action => action.decisionIds.includes(decision.id));
    if (!action) return;
    if (decision.kind === 'choose') {
      const question = decision.question as { type?: string };
      if (question.type === 'choosePlayer' && Array.isArray(answer)) {
        action.targets = answer.map(value => typeof value === 'number' ? value : (value as { seat: number }).seat);
      } else if (question.type === 'chooseRole') {
        action.roleTargets = typeof answer === 'string' ? [answer] : [];
      }
      action.state = 'submitted';
    } else {
      const question = decision.question as { form?: { type?: string } };
      if (question.form && ['confirmation', 'information', 'pairInformation', 'recognition', 'bluffs'].includes(question.form.type ?? '')) {
        // Never copy an arbitrary freeform answer or a grimoire into the ledger.
        action.results.push(structuredClone(answer));
      }
    }
  }
  function complete(night: number) {
    for (const action of actions.values()) if (action.night === night && !['skipped', 'queued'].includes(action.state)) action.state = 'completed';
  }
  function project(storyteller: boolean, seat: number | null): RoleActionSummary[] {
    return [...actions.values()].filter(action => storyteller || (action.actorSeat === seat && action.visible))
      .sort((a, b) => a.night - b.night || a.order - b.order)
      .map(action => ({ id: action.id, night: action.night, actorSeat: action.actorSeat,
        roleId: storyteller ? action.roleId : action.perceivedRole,
        state: !storyteller && action.state === 'skipped' ? 'completed' : action.state,
        targets: [...action.targets], roleTargets: [...action.roleTargets],
        ...(storyteller && action.results.length ? { results: structuredClone(action.results) } : {}),
      }));
  }
  function identityChanged(seat: number) {
    identityRevisions.set(seat, (identityRevisions.get(seat) ?? 0) + 1);
  }
  /** Known choices survive failed effects, but never a change to a new identity instance. */
  function knownTarget(seat: number, roleId: string): number | undefined {
    return [...actions.values()].findLast(action => action.actorSeat === seat && action.perceivedRole === roleId
      && action.identityRevision === (identityRevisions.get(seat) ?? 0) && action.visible && action.targets.length > 0)?.targets[0];
  }
  return { progress, opened, answered, complete, project, identityChanged, knownTarget };
}
