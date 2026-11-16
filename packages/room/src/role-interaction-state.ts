import type { JournalEntry, NightProgress, PendingDecision } from '@ticktale/core';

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
  playerId?: string;
  playerState?: RoleActionSummary['state'];
}

/** Session-local, observational ledger. Choices never assert effect success. */
export function createRoleInteractionState(perceived: (seat: number) => string | undefined) {
  const actions = new Map<string, Action>();
  const identityRevisions = new Map<number, number>();
  const pendingChoices: { action: Action; kind: 'player' | 'role' }[] = [];
  const journalActions = new Map<string, Action>();
  const playerActionSeq = new Map<number, number>();
  let deliveredSeq = 0;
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
      && action.identityRevision === (identityRevisions.get(seat) ?? 0)
      && !['queued', 'completed', 'skipped', 'received'].includes(action.state));
    if (!action) {
      const id = `decision-action:${night}:${next++}`;
      action = { id, night, actorSeat: seat, roleId: question.roleId, identityRevision: identityRevisions.get(seat) ?? 0, perceivedRole: perceived(seat) ?? question.roleId,
        state: 'running', order: Number.POSITIVE_INFINITY, targets: [], roleTargets: [], results: [], visible: false, decisionIds: [] };
      actions.set(id, action);
    }
    if (!action.decisionIds.includes(decision.id)) action.decisionIds.push(decision.id);
    if (decision.ownerSeat !== undefined) {
      if (!action.playerId) {
        const sequence = (playerActionSeq.get(seat) ?? 0) + 1;
        playerActionSeq.set(seat, sequence);
        action.playerId = `role-action:${seat}:${sequence}`;
      }
      action.visible = true; action.state = 'choosing'; action.playerState = 'choosing';
    }
  }
  function answered(decision: PendingDecision, answer: unknown) {
    const action = [...actions.values()].find(action => action.decisionIds.includes(decision.id));
    if (!action) return;
    if (decision.kind === 'choose') {
      const question = decision.question as { type?: string };
      if (question.type === 'choosePlayer' && Array.isArray(answer)) {
        action.targets = answer.map(value => typeof value === 'number' ? value : (value as { seat: number }).seat);
        pendingChoices.push({ action, kind: 'player' });
      } else if (question.type === 'chooseRole') {
        action.roleTargets = typeof answer === 'string' ? [answer] : [];
        pendingChoices.push({ action, kind: 'role' });
      }
      action.state = 'submitted';
      action.playerState = 'submitted';
    } else {
      const question = decision.question as { form?: { type?: string } };
      if (question.form && ['confirmation', 'information', 'pairInformation', 'recognition', 'bluffs'].includes(question.form.type ?? '')) {
        // Never copy an arbitrary freeform answer or a grimoire into the ledger.
        action.results.push(structuredClone(answer));
      }
    }
  }
  /** Bind only accepted own choices, then recognize delivery from that same ability action. */
  function delivered(entry: JournalEntry) {
    if (entry.seq <= deliveredSeq) return;
    deliveredSeq = entry.seq;
    if (entry.phase !== 'night' || entry.audience.kind !== 'seat') return;
    const event = entry.event;
    if (event.type === 'choice.made' || event.type === 'choice.passed') {
      const index = pendingChoices.findIndex(choice => choice.action.actorSeat === event.chooserSeat
        && choice.action.roleId === event.displayRole && choice.kind === event.choiceKind
        && choice.action.night === entry.day + 1);
      if (index < 0) return;
      const { action } = pendingChoices.splice(index, 1)[0]!;
      if (event.type === 'choice.made' && entry.actionId) journalActions.set(`${entry.actionId}:${event.chooserSeat}`, action);
    } else if (event.type === 'information.received' && event.channel === 'ability' && entry.actionId) {
      const action = journalActions.get(`${entry.actionId}:${event.recipientSeat}`);
      if (action && action.playerState === 'submitted' && action.roleId === event.displayRole
        && action.night === entry.day + 1 && entry.audience.seat === action.actorSeat
        && action.identityRevision === (identityRevisions.get(action.actorSeat) ?? 0)) {
        action.state = 'received'; action.playerState = 'received';
      }
    }
  }
  function complete(night: number) {
    for (const action of actions.values()) if (action.night === night) {
      if (!['skipped', 'queued'].includes(action.state)) action.state = 'completed';
      if (action.visible) action.playerState = 'completed';
    }
  }
  function project(storyteller: boolean, seat: number | null): RoleActionSummary[] {
    return [...actions.values()].filter(action => storyteller || (action.actorSeat === seat && action.visible))
      .sort((a, b) => a.night - b.night || a.order - b.order)
      .map(action => ({ id: storyteller ? action.id : action.playerId!, night: action.night, actorSeat: action.actorSeat,
        roleId: storyteller ? action.roleId : action.perceivedRole,
        state: storyteller ? action.state : action.playerState!,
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
  return { progress, opened, answered, delivered, complete, project, identityChanged, knownTarget };
}
