import type { JournalEntry } from '@ticktale/core';
import { journalRoleName } from '../../journalRendering';
import { abilityNames, joinNames, sentence } from '../../summaryText';
import { recognitionSummary } from '../received';
import { actionActor, deathOutcomeClause, eventsOf, protectionNames, type EventOf } from '../shared';
import type { ActionRule } from './context';

const liveOrDieShieldRule: ActionRule = ctx => {
  const { reader, start, result, entries, history } = ctx;
  if (reader.storyteller && start?.abilityKey === 'liveOrDie' && start.role === 'alhadikhia'
    && result?.outcome === 'effective') {
    const attempts = eventsOf(entries, 'death.resolved');
    const batch = attempts.slice(-3);
    const shield = batch[0]?.preventedBy?.find(source => source.role === 'princess');
    if (shield && new Set(batch.map(death => death.seat)).size === 3
      && batch.every(death => death.outcome === 'prevented' && death.preventedBy?.some(source =>
        source.role === 'princess' && source.seat === shield.seat))) {
      const prior = attempts.slice(0, -3).map(death => sentence(deathOutcomeClause(death, actionActor(entries, history), reader, false))).join('');
      return `${prior}三人均存活，哈迪寂亚触发集体死亡。${protectionNames(batch[0]!, reader)}保护了${joinNames(batch.map(death => death.seat), reader)}。`;
    }
  }
  return undefined;
};

// The access log records authorization, actual opening and expiry independently.
// An impaired ability changes what is shown, not whether the viewer opened it.
const administrativeGrimoireRule: ActionRule = ctx => {
  const { administrative, start, result, history, entries } = ctx;
  if (administrative && (start?.abilityKey ?? result?.abilityKey) === 'grimoire'
    && history.some(item => item.event.type === 'grimoire.display' && item.event.recipientSeat === actionActor(entries, history)
      && item.day === entries[0]!.day && item.phase === entries[0]!.phase)) return '';
  return undefined;
};

const administrativeScheduledPassRule: ActionRule = ctx => {
  const { administrative, result, actionId, ownStart, history } = ctx;
  if (administrative && result?.outcome === 'scheduled' && actionId && !ownStart
    && history.some(item => item.actionId === actionId && item.event.type === 'choice.passed')) return '';
  return undefined;
};

const administrativeCoveredRulingRule: ActionRule = ctx => {
  const { administrative, actionId, result, history, entries } = ctx;
  if (administrative && actionId && (!result || result.outcome === 'effective')) {
    const receipts = history.filter((entry): entry is JournalEntry & { event: EventOf<'information.received'> } =>
      entry.actionId === actionId && entry.day === entries[0]!.day && entry.phase === entries[0]!.phase && entry.event.type === 'information.received');
    const covered = entries.every(entry => {
      const event = entry.event;
      if (event.type !== 'ruling.made') return true;
      if (['statement', 'madness'].includes(event.abilityKey)) return false;
      return receipts.some(receipt => {
        if (receipt.seq <= entry.seq) return false;
        const message = receipt.event.actualMessage;
        if (event.answer === true) return true;
        if (typeof event.answer === 'string' && (message.type === 'roleInPlay' || message.type === 'abilityGrant'))
          return journalRoleName(event.answer) === journalRoleName(message.role);
        if (Array.isArray(event.answer) && message.type === 'demonBluffs')
          return event.answer.length === message.bluffs.length && event.answer.every(role => typeof role === 'string' && message.bluffs.includes(role));
        return event.answer !== undefined && JSON.stringify(event.answer) === JSON.stringify(message);
      });
    });
    if (receipts.length && covered) return '';
  }
  return undefined;
};

const systemAdministrativeRule: ActionRule = ctx => {
  const { system, administrative, result, start } = ctx;
  if (system && administrative) {
    if (result?.outcome === 'effective') return '';
    const key = start?.abilityKey ?? result?.abilityKey ?? '';
    const label = abilityNames[key.split(':')[0]!] ?? (key === 'bluffs' ? '恶魔伪装' : '系统行动');
    return result ? `${label}${{ ineffective: '未生效', noChange: '未产生变化', passed: '已跳过', scheduled: '将在后续结算' }[result.outcome]}。`
      : `开始处理${label}。`;
  }
  return undefined;
};

const recognitionRule: ActionRule = ctx => {
  const { start, ownStart, entries, reader, history } = ctx;
  if (start?.abilityKey === 'recognition' || start?.abilityKey.startsWith('recognition:') || entries.some(entry => entry.event.type === 'information.received' && ['evilRecognition','teamRecognition','demonBluffs'].includes(entry.event.actualMessage.type))) {
    return recognitionSummary(entries, reader, history, ownStart ?? (start?.system ? start : undefined));
  }
  return undefined;
};

export const preRules: readonly ActionRule[] = [
  liveOrDieShieldRule,
  administrativeGrimoireRule,
  administrativeScheduledPassRule,
  administrativeCoveredRulingRule,
  systemAdministrativeRule,
  recognitionRule,
];
