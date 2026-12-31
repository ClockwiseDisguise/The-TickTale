import type { JournalEntry, JournalEvent } from '../journal/index.js';
import { STORYTELLER_SEAT } from './granted-ability.js';
import { tableClaim } from '../table/records.js';

// 魔典的传输白名单，与原日志的 audience、过滤器及权限完全分开。
const outcomeReasons = new Set(['impaired', 'simulated', 'abilityGained', 'nightSuppressed', 'targetIneligible', 'notDead']);

export function grimoireOutcomeReason(reason: string | undefined) {
  return reason && outcomeReasons.has(reason) ? reason : undefined;
}

const nomineeSeat = (target?: number) => target === STORYTELLER_SEAT ? undefined : target;

// undefined 表示该事件不可展示。新事件在这里完成审核前不会通过。
export function grimoireEventSeats(event: JournalEvent): (number | null | undefined)[] | undefined {
  switch (event.type) {
    case 'choice.made': return [event.chooserSeat, ...('seats' in event.selection ? event.selection.seats : [])];
    case 'choice.passed': return [event.chooserSeat];
    case 'action.started':
      if (event.system || event.abilityInstanceId || event.abilityLineage) return;
      return [];
    case 'action.resolved':
      if (event.referenceMessage || event.consideredSeats || (event.reason !== undefined
        && !outcomeReasons.has(event.reason))) return;
      return [event.targetSeat];
    case 'attack.declared': return event.livingDemonSeats ? undefined : event.targets;
    case 'status.changed': case 'identity.changed': case 'alignment.changed':
    case 'life.announced': case 'life.changed': return [event.seat];
    case 'death.resolved': return [event.seat, event.sourceSeat, event.hostSeat,
      ...(event.preventedBy ?? []).map(p => p.seat), ...(event.bypassedPreventions ?? []).map(p => p.seat)];
    case 'effect.changed': return event.key === undefined ? [event.targetSeat, event.sourceSeat] : undefined;
    case 'privateState.changed': return [event.ownerSeat, event.targetSeat];
    case 'setup.applied':
      if (!event.selectedRole && (event.rule === 'redHerring' || event.rule === 'outsiderDelta')) return [event.targetSeat];
      return;
    case 'rule.applied':
      if (event.winner || event.votesBefore !== undefined || event.votesAfter !== undefined
        || !['abilityConsumed', 'appearedDead', 'immediateExecution', 'nightInterrupted',
        'nominationInvalidated', 'redirect', 'choiceRedirected'].includes(event.rule)) return;
      return [nomineeSeat(event.targetSeat), event.redirect?.seat, event.redirect?.sourceSeat, event.redirect?.chooserSeat];
    case 'phase.changed': return [];
    case 'nomination.made': case 'vote.completed': return [event.nominator, nomineeSeat(event.nominee)];
    case 'vote.settled': return event.tallyConcealed || event.visibility === 'blind' ? undefined : [event.nominator, nomineeSeat(event.nominee)];
    case 'vote.cast':
      if (event.tallyConcealed || event.privateDebits || event.visibility === 'blind') return;
      return [nomineeSeat(event.nominee), ...event.casts.map(cast => cast.voter)];
    case 'vote.handsShown': return [nomineeSeat(event.nominee), ...event.casts.map(cast => cast.voter)];
    case 'execution.resolved': return event.concealed ? undefined : [nomineeSeat(event.seat)];
    case 'public.claim': {
      const claim = event.claim;
      const extra = tableClaim(claim);
      if (extra) return !extra.valid ? undefined : extra.target ? [event.seat, extra.target] : [event.seat];
      if (claim.type === 'custom' && ['klutz', 'psychopath', 'magician-wraith', 'alchemist-spy', 'alchemist-wraith', 'alchemist-widow'].includes(claim.tag)) {
        const target = Number(claim.text);
        if (Number.isSafeInteger(target) && target > 0) return [event.seat, target];
      }
      return [event.seat, ...('target' in claim ? [claim.target] : 'guesses' in claim ? claim.guesses.map(g => g.target.seat) : [])];
    }
    case 'declaration.resolved': return [event.actor, event.target];
    case 'ability.announced': {
      const fact = event.fact;
      if (!fact) return [];
      if (fact.key === 'banshee.activation' && fact.value === true) return [fact.seat];
      if (fact.key === 'geling.audience' && Array.isArray(fact.value) && fact.value.every(v => typeof v === 'number'))
        return [fact.seat, ...fact.value];
      return;
    }
    case 'group-choice.resolved':
      if (event.visibility !== 'public') return;
      // 炸弹人的公开指认以数字存储目标座号。未定义的复合答案不随魔典发送。
      if (typeof event.value === 'number') return [event.seat, event.value];
      if (typeof event.value === 'object' && event.value !== null) return;
      return [event.seat];
    default: return;
  }
}

export function grimoireEntryAllowed(entry: JournalEntry, visible?: ReadonlySet<number>): boolean {
  if (entry.presentation || (visible && entry.actorSeat !== undefined && !visible.has(entry.actorSeat))) return false;
  if (visible && entry.audience.kind === 'seat' && !visible.has(entry.audience.seat)) return false;
  if (entry.event.type === 'execution.resolved' && entry.audience.kind !== 'public') return false;
  if ('abilityKey' in entry.event && (entry.event.abilityKey === 'proxyChoice'
    || !/^[a-zA-Z0-9_-]+$/.test(entry.event.abilityKey))) return false;
  const refs = grimoireEventSeats(entry.event);
  return !!refs && (!visible || refs.every(seat => seat == null || visible.has(seat)));
}
