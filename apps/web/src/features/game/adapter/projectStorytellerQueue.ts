import type { GameDto } from '@ticktale/protocol';
import type { NightAction } from '../model';
import { roleById } from '../../../shared/roles/catalog';

type Scheduled = GameDto['actions'][number];
const setupRole = { minionRecognition: '__minions', demonRecognition: '__demon', demonBluffs: '__bluffs' } as const;

export function setupQueueGroup(summary: Scheduled, schedule: readonly Scheduled[] = [], uiRole: (id: string | undefined) => string = id => id ?? '', actorRoleId?: string): { groupId: string; queueLabel?: string; queueRoleId?: string } {
  const recognition = summary.setup?.kind === 'minionRecognition' || summary.setup?.kind === 'demonRecognition';
  if (recognition) return { groupId: `recognition:${summary.night}`, queueLabel: '邪恶互认', queueRoleId: '__recognition' };
  if (summary.setup?.kind === 'demonBluffs') {
    const own = schedule.find(item => item.night === summary.night && item.actorSeat === summary.actorSeat
      && (item.roleId === summary.roleId || roleById(uiRole(item.roleId))?.category === 'demon')
      && !item.setup && !item.id.startsWith('decision-action:'));
    const role = uiRole(own?.roleId ?? (roleById(uiRole(summary.roleId)) ? summary.roleId : actorRoleId) ?? summary.roleId);
    return { groupId: own?.id ?? summary.id, queueLabel: roleById(role)?.name ?? '恶魔行动', queueRoleId: roleById(role) ? role : '__bluffs' };
  }
  return { groupId: summary.id };
}

/** The authoritative schedule supplies future slots; card receipts supply only their progress. */
export function projectStorytellerQueue(game: Pick<GameDto, 'actions'> & Partial<Pick<GameDto, 'players'>>, cards: readonly NightAction[], round: number,
  uiRole: (id: string | undefined) => string, seatId: (seat: number) => string = String): NightAction[] {
  // A dusk ruling can still belong to D(n) after the clock has moved to N(n+1).
  // Only a live decision can cross that boundary. Never pull in its old history.
  const scheduled = game.actions.filter(summary => summary.night === round && !summary.id.startsWith('decision-action:'));
  // A delayed child may still carry the ID of the previous night's action.
  // Keep its causal parent, but place it in this night's matching scheduled slot.
  const current = cards.filter(card => card.round === round || !!card.decision).map(card => {
    if (!card.parentActionId || card.phaseKey !== `N${round}`
      || !game.actions.some(old => old.id === card.groupId && old.night < round)) return card;
    const slot = scheduled.find(item => !item.setup && seatId(item.actorSeat) === card.actorId
      && uiRole(item.roleId) === card.roleId && item.state !== 'queued' && item.state !== 'skipped');
    return slot ? { ...card, groupId: slot.id } : card;
  });
  // A first-round replacement can also have no visible actor. Only skip the deal.
  const identityCards = current.filter(card => card.decisionType === 'initialIdentity');
  const result: NightAction[] = [];
  // Dealing is confirmed through the existing preparation flow, not a second summary card.
  const used = new Set(identityCards.map(card => card.id));
  // Legion has one collective night kill. Its other owners are fallback
  // executors, not independent future choices. Preserve every real decision.
  const collective = scheduled.filter(slot => !slot.setup && slot.roleId === 'legion');
  const representative = collective.find(slot => !['queued', 'skipped'].includes(slot.state)
    || current.some(card => card.groupId === slot.id)) ?? collective.find(slot => slot.state === 'queued');
  // Consecutive steps for the same owner and ability share a tab. Separate
  // actors, setup, and intervening night actions keep their own positions.
  const tabIds = new Map<string, string>();
  for (const [index, slot] of scheduled.entries()) {
    if (slot.setup) continue;
    const previous = slot.actorSeat === 0
      ? scheduled.find(other => other.actorSeat === 0 && !other.setup && other.roleId === slot.roleId)
      : scheduled[index - 1];
    if (previous && !previous.setup && previous.actorSeat === slot.actorSeat && previous.roleId === slot.roleId)
      tabIds.set(slot.id, tabIds.get(previous.id) ?? previous.id);
  }
  const tabOf = (card: NightAction) => card.groupId && (tabIds.get(card.groupId) ?? card.groupId);
  // A pre-setup assignment can precede the scheduled demon bluff send.
  const assignments = current.filter(card => card.choiceOperation === 'assign' && !scheduled.some(s => s.id === card.groupId));
  for (const card of current) {
    if (!used.has(card.id) && assignments.some(first => first.actionId === card.actionId && first.groupId === card.groupId)) {
      result.push(card);
      used.add(card.id);
    }
  }
  // Several actors can share the engine's deal action. Separate their tabs before
  // the schedule exists, then put each choice before its one matching night slot.
  // A choice never replaces a pending slot or inherits its command ID.
  const beforeSlot = new Map<string, NightAction[]>();
  for (const card of current) {
    if (used.has(card.id) || !card.preparation) continue;
    used.add(card.id);
    const slots = scheduled.filter(slot => !slot.setup && seatId(slot.actorSeat) === card.actorId && uiRole(slot.roleId) === card.roleId);
    if (slots.length === 1) {
      const groupId = slots[0]!.id;
      const choices = beforeSlot.get(groupId) ?? [];
      choices.push({ ...card, groupId });
      beforeSlot.set(groupId, choices);
    } else {
      const groupId = JSON.stringify(['deal', card.groupId ?? card.actionId ?? card.id, card.actorId, card.roleId]);
      result.push({ ...card, groupId });
    }
  }
  for (const summary of scheduled) {
    result.push(...(beforeSlot.get(summary.id) ?? []));
    const linked = current.filter(card => !used.has(card.id) && card.groupId === summary.id);
    linked.forEach(card => used.add(card.id));
    const children = linked.filter(card => card.decision || round !== 1 || card.roleId !== uiRole('drunk'));
    const roleId = summary.setup ? setupRole[summary.setup.kind] : uiRole(summary.roleId);
    const placeholder: NightAction = {
      id: summary.id, groupId: summary.id, actionId: summary.id, phaseKey: `N${summary.night}`, round: summary.night,
      actorId: seatId(summary.actorSeat), roleId, mode: 'M3', stage: 'complete',
      status: summary.state === 'queued' ? 'waiting' : summary.state === 'skipped' ? 'skipped'
        : ['running', 'choosing', 'submitted'].includes(summary.state) ? 'active' : 'done',
      targets: summary.targets.map(seatId), roleTargets: summary.roleTargets.map(uiRole),
      targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], canAnswer: false,
      result: summary.state === 'queued' ? '尚未开始' : summary.state === 'skipped' ? '已跳过'
        : ['running', 'choosing', 'submitted'].includes(summary.state) ? '进行中' : '已结算',
      ...(summary.setup ? { recipientIds: summary.setup.recipientSeats.map(seatId) } : {}),
    };
    if (summary.setup) {
      // Keep the real payload for each recipient until the timeline groups the send.
      // An empty recognition/bluff editor can be replaced once the message arrives.
      const delivered = children.some(card => card.cardStage === 'delivered' && card.information);
      const steps = children.filter(card => card.decision || card.information || card.cardStage === 'failed'
        || card.effects?.length || card.targets.length || card.roleTargets.length
        || card.decisionType && (!delivered || !['recognition', 'bluffs'].includes(card.decisionType)));
      const assignment = summary.setup.kind === 'demonBluffs' ? assignments.find(card => card.actorId === seatId(summary.actorSeat)) : undefined;
      if (!children.length && placeholder.status === 'skipped') continue;
      const group = setupQueueGroup(summary, scheduled, uiRole, game.players?.find(player => player.seat === summary.actorSeat)?.role);
      if (!steps.length) steps.push(children.at(-1) ?? placeholder);
      for (const step of steps) {
        result.push({ ...step, ...group, ...(assignment?.groupId ? { groupId: assignment.groupId } : {}),
          displayId: step === steps[0] ? summary.id : step.id, roleId,
          status: steps.length === 1 ? placeholder.status : step.status,
          actorId: seatId(summary.actorSeat), recipientIds: summary.setup.recipientSeats.map(seatId) });
      }
    } else if (children.length) {
      // A triggered ability can require a different player to act during this
      // wake. Keep all its steps together without promoting passive deliveries.
      const triggers = new Set(children.flatMap(card =>
        card.parentActionId && card.actionId && card.actorId !== placeholder.actorId
          && (card.decision || card.decisionKind) ? [card.actionId] : []));
      const steps = children.map(card => card.actionId && triggers.has(card.actionId)
        ? { ...card, groupId: card.actionId } : card);
      if (placeholder.status === 'active' && !steps.some(card => ['active', 'delegated'].includes(card.status)))
        result.push(...steps.slice(0, -1), { ...steps.at(-1)!, status: 'active' });
      else result.push(...steps);
    }
    else if ((round !== 1 || summary.roleId !== 'drunk') && !['completed', 'received', 'skipped'].includes(summary.state)) {
      if (placeholder.status === 'waiting' && collective.includes(summary) && representative !== summary) continue;
      // A later conditional wake may be separated by unrelated seats. Suppress
      // only its preview. Real decisions always keep their own scheduled slot.
      const represented = result.some(card => !card.preparation &&
        (tabOf(card) === tabOf(placeholder) || (card.actorId === placeholder.actorId && card.roleId === roleId
          && card.phaseKey === placeholder.phaseKey && !card.queueRoleId)));
      if (placeholder.status !== 'waiting' || !represented) result.push(placeholder);
    }
  }
  // Death triggers, independent rulings and new inserted actions still keep their actual records.
  result.push(...current.filter(card => !used.has(card.id) && (card.decision || round !== 1 || card.roleId !== uiRole('drunk'))));
  return result.map(card => {
    const groupId = tabOf(card);
    return groupId ? { ...card, groupId } : card;
  });
}
