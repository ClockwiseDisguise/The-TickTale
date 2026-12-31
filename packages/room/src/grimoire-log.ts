import { tableBookVisibility, tableFactSeats, disclosedJournal, grimoireEntryAllowed, grimoireOutcomeReason, type GrimoireSeat, type JournalEntry, type JournalEvent } from '@ticktale/core';

// 原日志、普通玩家的日志流和魔典不共享游标、编号或缓存。只保留原文案所需的关联。
export function projectGrimoireLog(entries: readonly JournalEntry[], players: readonly GrimoireSeat[]): JournalEntry[] {
  const visible = new Set(players.filter(p => p.role !== null).map(p => p.seat));
  const visibleAt = tableBookVisibility(entries, visible);
  const hidden = new Set<string>();
  const started = new Set<string>();
  const settled = new Set<string>();
  const confirmed = new Set<string>();
  const chosen = new Set<string>();
  const ids = new Map<string, string>();
  const sequences = new Map<number, number>();
  function localId(key: string) {
    if (!ids.has(key)) ids.set(key, 'g' + (ids.size + 1));
    return ids.get(key)!;
  }
  function clean(event: JournalEvent): JournalEvent {
    switch (event.type) {
      case 'action.started':
        return { type: event.type, role: event.role, mode: event.mode, abilityKey: event.abilityKey,
          ...(event.sourceRole && { sourceRole: event.sourceRole }),
          ...(event.parentActionId && { parentActionId: localId(event.parentActionId) }) };
      case 'action.resolved':
        // 选择对象来自 choice.made。consideredSeats 和 referenceMessage 是生成答案的依据。
        return { type: event.type, role: event.role, abilityKey: event.abilityKey, outcome: event.outcome,
          ...(event.targetSeat && !event.referenceMessage && { targetSeat: event.targetSeat }),
          ...(grimoireOutcomeReason(event.reason) && { reason: event.reason }),
          ...(event.originActionId && { originActionId: localId(event.originActionId) }) };
      case 'attack.declared':
        return { type: event.type, role: event.role, abilityKey: event.abilityKey, sourceRole: event.sourceRole,
          abilityInstanceId: localId(event.abilityInstanceId), batchId: localId(event.batchId),
          mode: event.mode, night: event.night, kind: event.kind, targets: event.targets,
          ...(event.selectedRole && { selectedRole: event.selectedRole }) };
      case 'effect.changed':
        return { type: event.type, effectId: localId(event.effectId), targetSeat: event.targetSeat, sourceSeat: event.sourceSeat,
          kind: event.kind, state: event.state, role: event.role, ...(event.prevented && { prevented: true }),
          ...(event.originActionId && { originActionId: localId(event.originActionId) }) };
      case 'death.resolved':
        return { ...event, tags: event.tags.filter(tag => ['execution', 'demon-ability', 'pierce'].includes(tag)),
          ...(event.originActionId && { originActionId: localId(event.originActionId) }) };
      case 'public.claim': {
        const { claim } = event;
        return 'intentId' in claim ? { ...event, claim: { ...claim, intentId: localId(claim.intentId) } } : event;
      }
      case 'declaration.resolved': return { ...event, intentId: localId(event.intentId) };
      case 'group-choice.resolved': return { ...event, groupId: localId(event.groupId) };
      case 'ability.announced':
        // 公开文字可以照常呈现。结构化数据只保留已公开的座位和生效标记。
        return event.fact?.key === 'geling.audience' || event.fact?.key === 'banshee.activation'
          ? event : { type: event.type, text: event.text };
      default: return event;
    }
  }

  const candidates: JournalEntry[] = [];
  for (const raw of disclosedJournal(entries)) {
    const { event, actorSeat } = raw;
    const actionId = raw.actionId ?? raw.presentation?.actionId;
    if (actionId && event.type === 'action.started') {
      started.add(actionId);
      if (event.system) hidden.add(actionId);
    }
    if (actionId) {
      // 一些能力（如传教士、食人魔）以确认选择或状态落地结束，没有单独的 resolved。
      if (event.type === 'ruling.made' || event.type === 'information.received') confirmed.add(actionId);
      if (event.type === 'choice.made' || event.type === 'choice.passed') chosen.add(actionId);
      if (event.type === 'action.resolved' || event.type === 'death.resolved' || raw.category === 'state'
        || event.type === 'rule.applied' || event.type === 'setup.applied') settled.add(actionId);
    }
    if (event.type === 'action.started' && event.system) continue;
    if (event.type === 'group-choice.resolved' && event.visibility !== 'public') continue;
    const row: JournalEntry = { id: raw.id, day: raw.day, phase: raw.phase, category: raw.category,
      seq: raw.seq, audience: raw.audience, event: clean(event), ...(actorSeat && { actorSeat }), ...(actionId && { actionId }) };
    const allowed = visibleAt(raw.seq);
    // 清理公告会去掉扩展事实，先核对原本引用的所有座位。
    const announced = event.type === 'ability.announced' ? tableFactSeats(event.fact) : undefined;
    if (announced?.some(seat => !allowed.has(seat)) || !grimoireEntryAllowed(row, allowed)) {
      // 无权看某个目标时，整次行动都不显示，避免余下的结果句泄露或误导。
      if (actionId && grimoireEntryAllowed(row)) hidden.add(actionId);
      continue;
    }
    candidates.push(row);
  }

  const result: JournalEntry[] = [];
  for (const row of candidates) {
    const { actionId, event } = row;
    if (actionId && hidden.has(actionId)) continue;
    // 没有玩家选择的疯狂判定会被原日志直接写成说书人的审核意见。
    // 只留下有实际选择的行动。公开处决、死亡和状态仍按自己的事件展示。
    if ((event.type === 'action.started' || event.type === 'action.resolved')
      && event.abilityKey === 'madness' && (!actionId || !chosen.has(actionId))) continue;
    if (actionId && started.has(actionId) && !settled.has(actionId)
      && !(chosen.has(actionId) && confirmed.has(actionId))) continue;
    if (event.type === 'rule.applied' && event.redirect) {
      const choiceSeq = sequences.get(event.redirect.choiceSeq);
      if (choiceSeq === undefined) continue;
      row.event = { ...event, redirect: { ...event.redirect, choiceSeq } };
    }
    const seq = result.length + 1;
    sequences.set(row.seq, seq);
    result.push({ ...row, seq, id: 'g' + seq, ...(actionId && { actionId: localId(actionId) }) });
  }
  return structuredClone(result);
}
