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
  uiRole: (id: string | undefined) => string): NightAction[] {
  const current = cards.filter(card => card.round === round);
  const identityCards = current.filter(card => card.decisionType === 'initialIdentity'
    || round === 1 && !card.actorId && card.content?.type === 'information' && card.content.message.type === 'identity');
  const result: NightAction[] = [];
  // Dealing is confirmed through the existing preparation flow, not a second summary card.
  const used = new Set(identityCards.map(card => card.id));
  // decision-action entries are a legacy fallback for unscheduled decisions, not additional planned slots.
  const scheduled = game.actions.filter(summary => summary.night === round && !summary.id.startsWith('decision-action:'));
  // Storyteller-owned abilities may run at several points in one night.
  // Keep one tab, but retain the separate action ids and every decision.
  const virtualGroups = new Map<string, string>();
  for (const slot of scheduled) {
    if (slot.actorSeat !== 0 || slot.setup) continue;
    const first = scheduled.find(other => other.actorSeat === 0 && !other.setup && other.roleId === slot.roleId);
    if (first && first !== slot) virtualGroups.set(slot.id, first.id);
  }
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
    const slots = scheduled.filter(slot => !slot.setup && String(slot.actorSeat) === card.actorId && uiRole(slot.roleId) === card.roleId);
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
      actorId: String(summary.actorSeat), roleId, mode: 'M3', stage: 'complete',
      status: summary.state === 'queued' ? 'waiting' : summary.state === 'skipped' ? 'skipped'
        : ['running', 'choosing', 'submitted'].includes(summary.state) ? 'active' : 'done',
      targets: summary.targets.map(String), roleTargets: summary.roleTargets.map(uiRole),
      targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], canAnswer: false,
      result: summary.state === 'queued' ? '尚未开始' : summary.state === 'skipped' ? '已跳过'
        : ['running', 'choosing', 'submitted'].includes(summary.state) ? '进行中' : '已结算',
      ...(summary.setup ? { recipientIds: summary.setup.recipientSeats.map(String) } : {}),
    };
    if (summary.setup) {
      // Keep the real payload for each recipient until the timeline groups the send.
      // An empty recognition/bluff editor can be replaced once the message arrives.
      const delivered = children.some(card => card.cardStage === 'delivered' && card.information);
      const steps = children.filter(card => card.decision || card.information || card.cardStage === 'failed'
        || card.effects?.length || card.targets.length || card.roleTargets.length
        || card.decisionType && (!delivered || !['recognition', 'bluffs'].includes(card.decisionType)));
      const assignment = summary.setup.kind === 'demonBluffs' ? assignments.find(card => card.actorId === String(summary.actorSeat)) : undefined;
      if (!children.length && placeholder.status === 'skipped') continue;
      const group = setupQueueGroup(summary, scheduled, uiRole, game.players?.find(player => player.seat === summary.actorSeat)?.role);
      if (!steps.length) steps.push(children.at(-1) ?? placeholder);
      for (const step of steps) {
        result.push({ ...step, ...group, ...(assignment?.groupId ? { groupId: assignment.groupId } : {}),
          displayId: step === steps[0] ? summary.id : step.id, roleId,
          status: steps.length === 1 ? placeholder.status : step.status,
          actorId: String(summary.actorSeat), recipientIds: summary.setup.recipientSeats.map(String) });
      }
    } else if (children.length) {
      if (placeholder.status === 'active' && !children.some(card => ['active', 'delegated'].includes(card.status)))
        result.push(...children.slice(0, -1), { ...children.at(-1)!, status: 'active' });
      else result.push(...children);
    }
    else if ((round !== 1 || summary.roleId !== 'drunk') && !['completed', 'received', 'skipped'].includes(summary.state)) result.push(placeholder);
  }
  // Death triggers, independent rulings and new inserted actions still keep their actual records.
  result.push(...current.filter(card => !used.has(card.id) && (card.decision || round !== 1 || card.roleId !== uiRole('drunk'))));
  return result.map(card => {
    const groupId = card.groupId && virtualGroups.get(card.groupId);
    return groupId ? { ...card, groupId } : card;
  });
}
