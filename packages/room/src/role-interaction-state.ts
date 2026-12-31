import type { JournalEntry, NightProgress, PendingDecision } from '@ticktale/core';

export interface RoleActionSummary {
  readonly id: string;
  readonly night: number;
  readonly actorSeat: number;
  readonly roleId: string;
  readonly setup?: NightProgress['setup'];
  readonly state: NightProgress['state'] | 'choosing' | 'submitted' | 'received';
  readonly targets: readonly number[];
  readonly roleTargets: readonly string[];
  readonly results?: readonly unknown[];
}
export interface AcceptedRoleActionStatus {
  readonly id: string;
  readonly night: number;
  readonly actorSeat: number;
  readonly roleId: string;
  readonly state: 'received' | 'completed';
}
interface Action extends Omit<RoleActionSummary, 'state' | 'targets' | 'roleTargets' | 'results'> {
  state: RoleActionSummary['state']; targets: number[]; roleTargets: string[]; results: unknown[];
  perceivedRole: string; visible: boolean; decisionIds: string[];
  order: number;
  identityRevision: number;
  playerId?: string;
  playerState?: RoleActionSummary['state'];
  acceptedChoice?: true;
}
interface ChoiceReceipt {
  readonly action: Action;
  readonly displayRole: string;
}

/** Session-local, observational ledger. Choices never assert effect success. */
export function createRoleInteractionState(perceived: (seat: number) => string | undefined) {
  const actions = new Map<string, Action>();
  const identityRevisions = new Map<number, number>();
  const pendingChoices: (ChoiceReceipt & { kind: 'player' | 'role' })[] = [];
  const journalActions = new Map<string, ChoiceReceipt>();
  const seenReceipts = new Set<string>();
  const playerActionSeq = new Map<number, number>();
  let next = 0;
  function status(action: Action, state: AcceptedRoleActionStatus['state']): AcceptedRoleActionStatus | undefined {
    if (!action.playerId || !action.acceptedChoice) return undefined;
    return { id: `${action.playerId}:${state}`, night: action.night, actorSeat: action.actorSeat, roleId: action.perceivedRole, state };
  }
  function progress(event: NightProgress) {
    // Seat zero owns scheduled storyteller abilities. It has no player ledger.
    if (event.actorSeat < 0) return;
    const previous = actions.get(event.id);
    if (previous) { previous.state = event.state; return; }
    actions.set(event.id, { ...event, identityRevision: identityRevisions.get(event.actorSeat) ?? 0, perceivedRole: (event.actorSeat ? perceived(event.actorSeat) : undefined) ?? event.roleId,
      targets: [], roleTargets: [], results: [], visible: false, decisionIds: [] });
  }
  function opened(decision: PendingDecision, night: number) {
    if (decision.kind === 'vote') return;
    const question = decision.question as { actorSeat?: number; roleId?: string };
    const seat = decision.ownerSeat ?? question.actorSeat;
    if (seat === undefined || seat <= 0 || !question.roleId) return;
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
      const question = decision.question as { type?: string; roleId?: string };
      const displayRole = question.roleId;
      if (!displayRole) return;
      if (question.type === 'choosePlayer' && answer && typeof answer === 'object' && 'seats' in answer
        && Array.isArray(answer.seats)) {
        action.targets = [...answer.seats];
        action.roleTargets = 'roles' in answer && Array.isArray(answer.roles) ? [...answer.roles]
          : 'role' in answer && typeof answer.role === 'string' ? [answer.role] : [];
        pendingChoices.push({ action, displayRole, kind: 'player' });
        for (const _ of action.roleTargets) pendingChoices.push({ action, displayRole, kind: 'role' });
      } else if (question.type === 'choosePlayer' && Array.isArray(answer)) {
        action.targets = answer.map(value => typeof value === 'number' ? value : (value as { seat: number }).seat);
        pendingChoices.push({ action, displayRole, kind: 'player' });
      } else if (question.type === 'chooseRole') {
        action.roleTargets = typeof answer === 'string' ? [answer] : Array.isArray(answer) ? [...answer] : [];
        pendingChoices.push({ action, displayRole, kind: 'role' });
      }
      action.state = 'submitted';
      action.playerState = 'submitted';
    } else {
      const question = decision.question as { form?: { type?: string } };
      if (question.form && ['confirmation', 'information', 'pairInformation', 'recognition', 'bluffs'].includes(question.form.type ?? '')) {
        // Never copy an arbitrary freeform answer or a grimoire into the ledger.
        action.results.push(structuredClone(answer));
        if (action.setup?.kind === 'demonBluffs' && question.form.type === 'bluffs'
          && Array.isArray(answer) && answer.every(role => typeof role === 'string')) {
          action.roleTargets = [...answer];
        }
      }
    }
  }
  /** Bind only accepted own choices, then recognize delivery from that same ability action. */
  function delivered(entry: JournalEntry): AcceptedRoleActionStatus | undefined {
    if (entry.phase !== 'night' || entry.audience.kind !== 'seat') return;
    const event = entry.event;
    if (event.type !== 'choice.made' && event.type !== 'choice.passed' && event.type !== 'information.received') return;
    if (seenReceipts.has(entry.id)) return;
    seenReceipts.add(entry.id);
    if (event.type === 'choice.made' || event.type === 'choice.passed') {
      // The offered ability role matches the authorized receipt even for simulated actions.
      const index = pendingChoices.findIndex(choice => choice.action.actorSeat === event.chooserSeat
        && choice.displayRole === event.displayRole && choice.kind === event.choiceKind
        && choice.action.night === entry.day + 1
        && choice.action.identityRevision === (identityRevisions.get(event.chooserSeat) ?? 0));
      if (index < 0) return;
      const { action, displayRole } = pendingChoices.splice(index, 1)[0]!;
      action.acceptedChoice = true;
      if (event.type === 'choice.made' && entry.actionId) journalActions.set(`${entry.actionId}:${event.chooserSeat}`, { action, displayRole });
    } else if (event.type === 'information.received' && event.channel === 'ability' && entry.actionId) {
      const receipt = journalActions.get(`${entry.actionId}:${event.recipientSeat}`);
      if (!receipt || receipt.displayRole !== event.displayRole) return;
      const { action } = receipt;
      if (action.playerState === 'submitted'
        && action.night === entry.day + 1 && entry.audience.seat === action.actorSeat
        && action.identityRevision === (identityRevisions.get(action.actorSeat) ?? 0)) {
        action.state = 'received'; action.playerState = 'received';
        return status(action, 'received');
      }
    }
  }
  function complete(night: number): readonly AcceptedRoleActionStatus[] {
    const completed: AcceptedRoleActionStatus[] = [];
    for (const action of actions.values()) if (action.night === night) {
      if (!['skipped', 'queued'].includes(action.state)) action.state = 'completed';
      if (action.visible && action.playerState !== 'completed') {
        action.playerState = 'completed';
        const record = status(action, 'completed');
        if (record) completed.push(record);
      }
    }
    return completed;
  }
  function project(storyteller: boolean, seat: number | null): RoleActionSummary[] {
    return [...actions.values()].filter(action => storyteller || (action.actorSeat === seat && action.visible))
      .sort((a, b) => a.night - b.night || a.order - b.order)
      .map(action => ({ id: storyteller ? action.id : action.playerId!, night: action.night, actorSeat: action.actorSeat,
        roleId: storyteller ? action.roleId : action.perceivedRole,
        state: storyteller ? action.state : action.playerState!,
        targets: [...action.targets], roleTargets: [...action.roleTargets],
        ...(storyteller && action.results.length ? { results: structuredClone(action.results) } : {}),
        ...(storyteller && action.setup ? { setup: structuredClone(action.setup) } : {}),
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
  function releaseSeat(seat: number) {
    identityChanged(seat);
    // Keep the storyteller's historical rows, but detach all receipts for the previous occupant.
    for (const action of actions.values()) if (action.actorSeat === seat) action.visible = false;
    for (const [id, receipt] of journalActions) if (receipt.action.actorSeat === seat) journalActions.delete(id);
    for (let i = pendingChoices.length - 1; i >= 0; i--)
      if (pendingChoices[i]!.action.actorSeat === seat) pendingChoices.splice(i, 1);
    playerActionSeq.delete(seat);
  }
  return { progress, opened, answered, delivered, complete, project, identityChanged, releaseSeat, knownTarget };
}
