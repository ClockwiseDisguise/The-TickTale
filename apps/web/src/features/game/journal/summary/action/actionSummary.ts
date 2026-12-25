import type { JournalEntry } from '@ticktale/core';
import { journalRoleName } from '../../journalRendering';
import {
  abilityLabel, combinedChoicesClause, compactEntry, joinNames, registrationClause, seatName, sentence, subject,
  type JournalReader,
} from '../../summaryText';
import {
  actionActor, actorSubjectWithSource, deathOutcomeClause, eventOf, eventsOf,
  historicalMalady, impairmentCauseText, isSystemEntry, protectionNames,
} from '../shared';
import { summarizeEffectsAndStatuses, summarizeIdentityAndAlignment, summarizePrivateStates } from '../effects';
import { receivedSummary } from '../received';
import { preRules } from './preRules';
import { storytellerRules } from './storytellerRules';
import { specialRules } from './specialRules';
import type { ActionSummaryContext, ActionRule } from './context';

const actionRules: readonly ActionRule[] = [...preRules, ...storytellerRules, ...specialRules];

export function actionSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string {
  const actionId = entries.find(entry => entry.actionId)?.actionId;
  const historicalStart = actionId ? history.find(entry => entry.actionId === actionId && entry.event.type === 'action.started')?.event : undefined;
  const ownStart = eventOf(entries, 'action.started');
  const start = ownStart ?? (historicalStart?.type === 'action.started' ? historicalStart : undefined);
  if (reader.storyteller && reader.eventRoles && start?.abilityKey === 'summon') {
    // A Legion summon can replace the actor too. Describe the choice with the roles at its start.
    const eventRoles = new Map(reader.eventRoles);
    for (const change of eventsOf(entries, 'identity.changed').reverse()) eventRoles.set(change.seat, change.before);
    reader = { ...reader, eventRoles };
  }
  const result = eventOf(entries, 'action.resolved');
  const system = start?.system || entries.some(isSystemEntry);
  const administrative = entries.every(entry => ['action.started', 'action.resolved', 'ruling.made'].includes(entry.event.type));
  const actorSeat = actionActor(entries, history);
  const { who: actorWho, roleOverride } = actorSubjectWithSource(actorSeat, start?.role, start, reader);
  const resultEntry = entries.find(entry => entry.event === result);
  const malady = historicalMalady(history, actorSeat, (resultEntry ?? entries.at(-1))!.seq);
  const cause = impairmentCauseText(start, result, malady);
  const choiceEvents = entries.flatMap(entry =>
    entry.event.type === 'choice.made' || entry.event.type === 'choice.passed' ? [entry.event] : []);

  const context: ActionSummaryContext = {
    entries, history, reader, actionId, start, ownStart, result,
    actorSeat, system, administrative, malady, cause, actorWho, roleOverride, choiceEvents,
  };
  for (const rule of actionRules) {
    const text = rule(context);
    if (text !== undefined) return text;
  }

  // 转移记录已包含原选。只折叠确实与本次单目标选择对应的记录，玩家仍按原选回看。
  const redirectEntry = reader.storyteller && choiceEvents.length === 1 ? entries.find(({ event }) => {
    if (event.type !== 'rule.applied' || !event.redirect) return false;
    const selected = choiceEvents[0]!;
    return selected.type === 'choice.made' && 'seats' in selected.selection && selected.selection.seats.length === 1
      && selected.chooserSeat === event.redirect.chooserSeat && selected.selection.seats[0] === event.targetSeat
      && entries.some(item => item.event === selected && item.seq === event.redirect!.choiceSeq);
  }) : undefined;
  const receipt = receivedSummary(redirectEntry ? entries.filter(item => item.event !== choiceEvents[0]) : entries, history, reader);
  const grimoire = entries.filter(entry => entry.event.type === 'grimoire.display');
  const misregistrations = eventsOf(entries, 'registration.resolved')
    .filter(item => JSON.stringify(item.before) !== JSON.stringify(item.after))
    .map(item => `（${registrationClause(item, reader, true)}）`);

  if (receipt) {
    const deaths = eventsOf(entries, 'death.resolved');
    const consequences = [
      ...deaths.map(death => sentence(deathOutcomeClause(death, actorSeat, reader, false))),
      ...summarizeEffectsAndStatuses(entries, reader),
      ...summarizePrivateStates(entries, reader),
      ...summarizeIdentityAndAlignment(entries, reader),
      ...entries.filter(entry => {
        const event = entry.event;
        return event.type === 'setup.applied'
          || event.type === 'rule.applied' && !(event.rule === 'abilityConsumed' && result) && event.rule !== 'appearedDead'
          || event.type === 'life.changed' && (event.alive || !deaths.some(death => death.seat === event.seat && death.outcome === 'killed'));
      })
        .map(entry => compactEntry(entry, reader)),
    ];
    const impairedReceipt = entries.some(({ event, seq }) => event.type === 'information.received' && event.channel === 'ability'
      && (actorSeat === undefined || event.recipientSeat === actorSeat) && historicalMalady(history, event.recipientSeat, seq));
    return `${[...new Set(consequences)].join('')}${receipt}${impairedReceipt ? '' : misregistrations.join('')}`;
  }

  if (grimoire.length) {
    const opened = grimoire.find(entry => entry.event.type === 'grimoire.display' && entry.event.state === 'opened');
    const authorized = eventOf(grimoire, 'grimoire.display');
    const ended = grimoire.at(-1)?.event;
    return !opened && authorized?.state === 'authorized' && ended?.type === 'grimoire.display' && ended.state === 'ended'
      ? `${subject(authorized.recipientSeat, undefined, reader)}获准查看魔典，本次未打开。`
      : compactEntry(opened ?? grimoire.at(-1)!, reader);
  }

  // Po charging (passed choice + scheduled outcome):
  if (choiceEvents.length === 1 && choiceEvents[0]!.type === 'choice.passed' && journalRoleName(choiceEvents[0]!.displayRole) === '珀') {
    if (reader.selfSeat === choiceEvents[0]!.chooserSeat) return '你选择本夜不袭击并蓄力。';
    if (result?.outcome === 'ineffective') return `${actorWho}选择本夜不袭击并蓄力，${cause}，蓄力未成功。`;
    return `${actorWho}选择本夜不袭击并蓄力，下个夜晚可袭击3名玩家。`;
  }

  const chosenSeats = choiceEvents.flatMap(item => item.type === 'choice.made' && 'seats' in item.selection ? item.selection.seats : []);
  const exchange = choiceEvents.find(item => item.choiceOperation === 'exchange');
  const source = reader.storyteller && exchange?.grantedByOther && start && actorSeat !== exchange.chooserSeat
    ? `${subject(actorSeat, start.role, reader)}发动能力，` : '';
  const summonTarget = reader.storyteller && start?.abilityKey === 'summon'
    ? eventsOf(entries, 'ruling.made').find(ruling => ruling.rule === 'choosePlayer' && ruling.role === 'summoner')?.answer : undefined;
  let choice = redirectEntry ? undefined : combinedChoicesClause(choiceEvents, reader, exchange ? undefined : roleOverride);
  if (start?.abilityKey === 'summon' && start.role === 'summoner') {
    const early = entries[0]?.phase === 'night' && entries[0].day === 1;
    const role = choiceEvents.flatMap(item => item.type === 'choice.made' && 'role' in item.selection ? [item.selection.role] : [])[0];
    if (early && choiceEvents.some(item => item.type === 'choice.passed'))
      return `${actorWho}本夜不提前召唤恶魔，保留第三夜的召唤机会。`;
    if (reader.storyteller && actorSeat === undefined && Array.isArray(summonTarget) && typeof summonTarget[0] === 'number') {
      const selected = eventsOf(entries, 'ruling.made').find(ruling => ruling.rule === 'chooseRole')?.answer;
      const demon = typeof selected === 'string' ? journalRoleName(selected) : '恶魔';
      choice = `说书人代行召唤师能力，选择让${seatName(summonTarget[0], reader)}成为${demon}`;
    } else if (role && chosenSeats.length === 1) {
      choice = `${actorWho}选择让${seatName(chosenSeats[0]!, reader)}${early ? '提前' : ''}成为${journalRoleName(role)}`;
    } else if (role && Array.isArray(summonTarget) && typeof summonTarget[0] === 'number') {
      choice = `${actorWho}选择了${journalRoleName(role)}，说书人指定${seatName(summonTarget[0], reader)}为召唤对象`;
    }
  }
  if (reader.storyteller && start?.role === 'hatter' && start.abilityKey === 'changeCharacters') {
    const picks = eventsOf(entries, 'choice.made').flatMap(event => 'role' in event.selection
      ? [{ seat: event.chooserSeat, role: event.selection.role }] : []);
    const holder = picks.find(pick => pick.role === 'lil-monsta');
    const replacement = holder && eventsOf(entries, 'identity.changed').find(change => change.seat === holder.seat);
    if (holder && replacement) {
      const others = choiceEvents.filter(event => event.chooserSeat !== holder.seat);
      const rest = combinedChoicesClause(others, reader);
      choice = `${rest ? sentence(rest) : ''}${seatName(holder.seat, reader)}选择照看小怪宝，并选择成为${journalRoleName(replacement.after)}`;
    }
    if (eventsOf(entries, 'identity.changed').some(change => change.after === 'legion'))
      choice = `${choice ? sentence(choice) : ''}帽匠换角产生军团，所有邪恶玩家一同变为军团`;
  }
  const attack = eventOf(entries, 'attack.declared');
  if (attack?.kind === 'pass' && !choice && !result && entries.every(({ event }) =>
    event.type === 'action.started' || event.type === 'attack.declared'
    || event.type === 'ruling.made' && event.rule === 'choosePlayer' && Array.isArray(event.answer) && !event.answer.length)) {
    return `${actorWho}本夜未袭击。`;
  }
  const delegatedAttack = reader.storyteller && attack?.selectedRole && attack.targets.length
    && eventsOf(entries, 'ruling.made').some(ruling => ruling.rule === 'choosePlayer' && Array.isArray(ruling.answer)
      && ruling.answer.length === attack.targets.length && ruling.answer.every((seat, index) => seat === attack.targets[index]));
  const choiceClause = choice && source + choice + (delegatedAttack ? `，说书人指定${joinNames(attack.targets, reader)}为目标` : '');

  const deaths = eventsOf(entries, 'death.resolved');
  const firstDeath = deaths[0];
  const commonDeath = deaths.length > 1 && firstDeath && firstDeath.sourceSeat !== null
    && new Set(deaths.map(d => d.seat)).size === deaths.length
    && deaths.every(d => d.sourceSeat === firstDeath.sourceSeat && d.outcome === 'killed' && !d.bypassedPreventions?.length
      && d.hostSeat === undefined && d.originActionId === firstDeath.originActionId && d.tags.join() === firstDeath.tags.join());
  if ((reader.storyteller || reader.settlement) && commonDeath && firstDeath
    && entries.every(item => ['action.started', 'action.resolved', 'death.resolved'].includes(item.event.type))) {
    return subject(firstDeath.sourceSeat ?? undefined, start?.role, reader) + '的能力导致' + joinNames(deaths.map(d => d.seat), reader) + '死亡。';
  }
  const effectAndStatusParts = summarizeEffectsAndStatuses(entries, reader);
  if (reader.storyteller) {
    for (const entry of entries) {
      if (entry.event.type === 'interaction.applied' && entry.event.stage === 'alignmentChange'
        && ['pit-hag-goon', 'pit-hag-ogre'].includes(entry.event.ruleId)) effectAndStatusParts.push(compactEntry(entry, reader));
    }
  }
  if (reader.storyteller && eventsOf(entries, 'interaction.applied').some(event =>
    event.stage === 'alignmentChange' && event.ruleId === 'boffin-goon')) {
    effectAndStatusParts.push('恶魔不能因科学怪人授予的莽夫能力转为善良，阵营不变。');
  }
  if (reader.storyteller && start?.role === 'vigormortis' && eventsOf(entries, 'interaction.applied').some(event =>
    event.ruleId === 'mastermind-vigormortis' && event.stage === 'abilityRetention') && deaths.some(death => death.outcome === 'killed'))
    effectAndStatusParts.push('死亡的主谋保留能力。');
  const privateStateParts = summarizePrivateStates(entries, reader);
  const identityParts = summarizeIdentityAndAlignment(entries, reader);
  const setupParts = entries.filter(entry => entry.event.type === 'setup.applied').map(entry => compactEntry(entry, reader));
  const ruleParts = entries.filter(entry =>
    entry !== redirectEntry && entry.event.type === 'rule.applied' && !(entry.event.rule === 'abilityConsumed' && result) && entry.event.rule !== 'appearedDead'
  ).map(entry => compactEntry(entry, reader));
  const summonedZombuul = start?.abilityKey === 'summon'
    ? eventsOf(entries, 'identity.changed').find(change => change.after === 'zombuul')?.seat : undefined;
  const revivalParts = entries.flatMap(entry => {
    const change = entry.event;
    if (change.type !== 'life.changed' || !change.alive) return [];
    if (change.seat === summonedZombuul) {
      identityParts.push(seatName(change.seat, reader) + '视为已死亡一次，仍显示为死亡。');
      return [];
    }
    return [compactEntry(entry, reader)];
  });
  const standaloneLifeDeaths = entries.filter(entry =>
    entry.event.type === 'life.changed' && !entry.event.alive &&
    !deaths.some(death => death.seat === (entry.event as Extract<JournalEntry['event'], { type: 'life.changed' }>).seat && death.outcome === 'killed')
  ).map(entry => compactEntry(entry, reader));

  const hasConsequences = deaths.length > 0 || effectAndStatusParts.length > 0 || privateStateParts.length > 0
    || identityParts.length > 0 || setupParts.length > 0 || ruleParts.length > 0 || revivalParts.length > 0 || standaloneLifeDeaths.length > 0;

  if (choiceClause && result?.abilityKey === 'master' && result.outcome === 'ineffective' && reader.storyteller
    && entries.every(({ event }) => ['action.started', 'choice.made', 'action.resolved', 'ruling.made'].includes(event.type)
      || event.type === 'privateState.changed' && event.key === 'master' && event.state === 'ended')) {
    const expired = eventOf(entries, 'privateState.changed');
    const previous = expired && !chosenSeats.includes(expired.targetSeat) ? `，原主人${seatName(expired.targetSeat, reader)}不再影响其投票` : '';
    return `${choiceClause}，${cause}，本次选择无效${previous}。`;
  }

  // Choice + ineffective with no state/death consequences -> single clean sentence:
  if (choiceClause && result?.outcome === 'ineffective' && !hasConsequences && reader.selfSeat === undefined) {
    const actionLabel = abilityLabel(result.abilityKey);
    return `${choiceClause}，${cause}，${actionLabel}无效。${misregistrations.join('')}`;
  }

  // Choice + noChange with no state/death consequences -> role-specific explanation:
  if (choiceClause && result?.outcome === 'noChange' && !hasConsequences && reader.selfSeat === undefined) {
    const targetLabel = result.targetSeat !== undefined ? seatName(result.targetSeat, reader) : '目标';
    if (result.abilityKey === 'gamble') return `${choiceClause}，猜测正确，未造成死亡。${misregistrations.join('')}`;
    if (result.abilityKey === 'exorcise') return `${choiceClause}，${targetLabel}未被视为恶魔，未产生效果。${misregistrations.join('')}`;
    if (result.abilityKey === 'charm') return `${choiceClause}，${targetLabel}未被视为恶魔，未发生身份交换。${misregistrations.join('')}`;
    if (result.abilityKey === 'transform') return `${choiceClause}，因该角色已在场，未发生角色变化。${misregistrations.join('')}`;
    if (result.abilityKey === 'inebriate') return `${choiceClause}，因该角色不在场，未产生效果。${misregistrations.join('')}`;
    if (result.abilityKey === 'resurrect') {
      const why = result.reason === 'notDead' ? '并非死亡状态' : '未被视为镇民';
      return `${choiceClause}，因${targetLabel}${why}，复活失败。${misregistrations.join('')}`;
    }
    if (result.abilityKey === 'shot') {
      return `${actorWho}向${targetLabel}开枪，因${targetLabel}未被视为恶魔，未造成死亡。${misregistrations.join('')}`;
    }
    return `${choiceClause}，未产生变化。${misregistrations.join('')}`;
  }

  // Choice + death(s) (e.g. Demon attack, Assassin, Gambler wrong guess, Godfather):
  const parts: string[] = redirectEntry ? [compactEntry(redirectEntry, reader)] : [];
  let choiceEmitted = false;
  const poison = entries.find(({ event }) => event.type === 'effect.changed' && event.role === 'zhen'
    && event.kind === 'poisoned' && event.state === 'active' && event.targetSeat === firstDeath?.seat);
  if (choiceClause && poison && firstDeath && poison.seq < entries.find(item => item.event === firstDeath)!.seq) {
    parts.push(sentence(choiceClause), ...effectAndStatusParts);
    effectAndStatusParts.length = 0;
    for (const death of deaths) parts.push(sentence(deathOutcomeClause(death, actorSeat, reader, false)));
    choiceEmitted = true;
  } else if (choiceClause && deaths.length > 0) {
    if (delegatedAttack && deaths.length === attack.targets.length && deaths.every((death, index) =>
      death.seat === attack.targets[index] && death.outcome === 'killed' && death.sourceSeat === actorSeat && !death.bypassedPreventions?.length)) {
      parts.push(`${choice}，说书人指定的${joinNames(attack.targets, reader)}死亡。`);
    } else if (reader.storyteller && commonDeath && firstDeath?.sourceSeat === actorSeat && attack?.kind === 'attack'
      && !attack.selectedRole && deaths.length === chosenSeats.length && deaths.every((death, i) => death.seat === chosenSeats[i])) {
      parts.push(`${actorWho}袭击了${joinNames(chosenSeats, reader)}，${deaths.length}人全部死亡。`);
    } else if (reader.storyteller && (attack && !attack.selectedRole || start?.abilityKey === 'assassinate') && chosenSeats.length === 1 && deaths.length === 1
      && firstDeath && firstDeath.seat === chosenSeats[0] && firstDeath.sourceSeat === actorSeat
      && !firstDeath.bypassedPreventions?.length && firstDeath.hostSeat === undefined
      && (firstDeath.outcome === 'killed' || firstDeath.outcome === 'prevented' && firstDeath.preventedBy?.length
        && firstDeath.preventedBy.every(p => p.seat !== firstDeath.seat))) {
      const result = firstDeath.outcome === 'killed' ? `${firstDeath.seat === actorSeat ? '自己' : '对方'}死亡`
        : `${protectionNames(firstDeath, reader)}阻止了这次死亡`;
      parts.push(`${choiceClause}，${result}。`);
    } else if (result?.abilityKey === 'gamble' && deaths.length === 1 && deaths[0]!.seat === actorSeat && deaths[0]!.outcome === 'killed') {
      parts.push(`${choiceClause}，猜测错误，${seatName(actorSeat, reader)}死亡。`);
    } else {
      const deathClauses = commonDeath && firstDeath?.sourceSeat === actorSeat
        ? [joinNames(deaths.map(d => d.seat), reader) + '死亡']
        : deaths.map(death => deathOutcomeClause(death, actorSeat, reader, true));
      parts.push(`${choiceClause}，${deathClauses.join('；')}。`);
    }
    choiceEmitted = true;
  } else if (choiceClause && revivalParts.length === 1 && chosenSeats.length === 1 && entries.some(e => e.event.type === 'life.changed' && e.event.alive && e.event.seat === chosenSeats[0])) {
    parts.push(`${actorWho}复活了${seatName(chosenSeats[0]!, reader)}。`);
    choiceEmitted = true;
  } else if (choiceClause) {
    const coveredSeats = new Set<number>([
      ...eventsOf(entries, 'privateState.changed').filter(s => s.state === 'active').map(s => s.targetSeat),
      ...eventsOf(entries, 'effect.changed').filter(e => e.state === 'active').map(e => e.targetSeat),
    ]);
    const confirmedChoice = result?.outcome === 'effective' && chosenSeats.length > 0 && chosenSeats.every(seat => coveredSeats.has(seat));
    if (result?.outcome === 'effective' && result.abilityKey === 'transform' && identityParts.length === 1) {
      parts.push(`${actorWho}使${identityParts[0]}`);
      identityParts.length = 0;
      choiceEmitted = true;
    } else if (!confirmedChoice) {
      parts.push(sentence(choiceClause));
      choiceEmitted = true;
    }
  }

  if (!choiceEmitted || deaths.length === 0) {
    for (const death of deaths) parts.push(sentence(deathOutcomeClause(death, actorSeat, reader, false)));
  }

  // Pukka scheduled poison: combine effect + scheduled into one sentence instead of two!
  if (result?.outcome === 'scheduled' && result.abilityKey === 'poison' && effectAndStatusParts.length === 1) {
    parts.push(effectAndStatusParts[0]!.replace(/。$/u, '，将在后续夜晚结算致死。'));
  } else {
    parts.push(...effectAndStatusParts);
  }

  parts.push(...privateStateParts, ...identityParts, ...setupParts, ...ruleParts);
  if (!(choiceEmitted && revivalParts.length === 1 && chosenSeats.length === 1)) {
    parts.push(...revivalParts);
  }
  parts.push(...standaloneLifeDeaths);

  if (result && !grimoire.length) {
    const concrete = deaths.length > 0 || effectAndStatusParts.length > 0 || privateStateParts.length > 0
      || identityParts.length > 0 || setupParts.length > 0 || ruleParts.length > 0 || revivalParts.length > 0;
    const pukkaCombined = result.outcome === 'scheduled' && result.abilityKey === 'poison' && effectAndStatusParts.length === 1;
    const choiceAlreadyDescribed = choiceEmitted && (['effective', 'passed'].includes(result.outcome)
      || result.outcome === 'scheduled' && result.abilityKey === 'observe');
    if (!pukkaCombined && !choiceAlreadyDescribed && (!concrete || result.outcome === 'ineffective' || result.outcome === 'scheduled')) {
      let text = compactEntry(resultEntry!, reader);
      if (start?.mode === 'simulated') text = text.replace('（醉酒或中毒）', '（模拟能力）');
      else if (malady) text = text.replace('（醉酒或中毒）', `（当时${malady}）`);
      parts.push(text);
    }
  }

  if (misregistrations.length) parts.push(misregistrations.join(''));

  if (!parts.length) {
    const informative = entries.filter(entry => entry.event.type !== 'action.started');
    if (informative.length) parts.push(...informative.map(entry => compactEntry(entry, reader)));
    else if (start) parts.push(compactEntry(entries[0]!, reader));
  }
  return [...new Set(parts)].join('');
}
