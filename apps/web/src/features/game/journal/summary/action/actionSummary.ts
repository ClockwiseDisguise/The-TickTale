import type { JournalEntry } from '@ticktale/core';
import { journalRoleName } from '../../journalRendering';
import {
  abilityLabel, combinedChoicesClause, compactEntry, joinNames, registrationClause, seatName, sentence, subject, survivalClause,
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
  const firstChoice = eventOf(entries, 'choice.made');
  const actorSeat = actionActor(entries, history) ?? firstChoice?.chooserSeat;
  const role = start?.role ?? result?.role ?? (firstChoice?.chooserSeat === actorSeat ? firstChoice?.displayRole : undefined);
  const { who: actorWho, roleOverride } = actorSubjectWithSource(actorSeat, role, start, reader);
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
  const misregistrations = reader.storyteller ? eventsOf(entries, 'registration.resolved')
    .filter(item => JSON.stringify(item.before) !== JSON.stringify(item.after))
    .map(item => registrationClause(item, reader, true)).filter(Boolean).map(sentence) : [];

  const display = () => {
    const opened = grimoire.find(entry => entry.event.type === 'grimoire.display' && entry.event.state === 'opened');
    const authorized = eventOf(grimoire, 'grimoire.display');
    const ended = grimoire.at(-1)?.event;
    return !opened && authorized?.state === 'authorized' && ended?.type === 'grimoire.display' && ended.state === 'ended'
      ? `${subject(authorized.recipientSeat, undefined, reader)}获准查看魔典，但未查看。`
      : compactEntry(opened ?? grimoire.at(-1)!, reader);
  };

  if (receipt) {
    const deaths = eventsOf(entries, 'death.resolved');
    const consequences = [
      ...(grimoire.length ? [display()] : []),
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
    return `${consequences.join('')}${receipt}${impairedReceipt ? '' : misregistrations.join('')}`;
  }

  if (grimoire.length && !choiceEvents.length && entries.every(({ event }) =>
    ['grimoire.display', 'action.started', 'action.resolved', 'ruling.made'].includes(event.type))) return display();

  // A passed choice alone does not establish that the charge succeeded.
  if (choiceEvents.length === 1 && choiceEvents[0]!.type === 'choice.passed' && journalRoleName(choiceEvents[0]!.displayRole) === '珀'
    && !choiceEvents[0]!.grantedByOther && !choiceEvents[0]!.choiceContext) {
    const who = roleOverride ?? subject(choiceEvents[0]!.chooserSeat, choiceEvents[0]!.displayRole, reader);
    if (!reader.storyteller || !result) return `${who}选择蓄力。`;
    if (result.outcome === 'ineffective') return `${who}${cause}未能蓄力。`;
    if (result.outcome === 'scheduled') return `${who}完成蓄力，下一夜可袭击3名玩家。`;
  }

  const chosenSeats = choiceEvents.flatMap(item => item.type === 'choice.made' && 'seats' in item.selection ? item.selection.seats : []);
  const ownSelection = choiceEvents.length > 0 && choiceEvents.every(item => item.chooserSeat === actorSeat
    && !item.choiceContext && (!item.choiceOperation || item.choiceOperation === 'kill') && !item.grantedByOther
    && item.displayRole === (start?.role ?? result?.role ?? choiceEvents[0]!.displayRole));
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
      return `${actorWho}不提前召唤恶魔，保留第三夜的召唤机会。`;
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
      choice = `${rest ? sentence(rest) : ''}${seatName(holder.seat, reader)}选择照看小怪宝并成为${journalRoleName(replacement.after)}`;
    }
    if (eventsOf(entries, 'identity.changed').some(change => change.after === 'legion'))
      choice = `${choice ? sentence(choice) : ''}帽匠换角产生军团，所有邪恶玩家一同变为军团`;
  }
  const attacks = eventsOf(entries, 'attack.declared');
  const attack = attacks[0];
  const attackTargets = attacks.flatMap(item => item.targets);
  const ability = start?.abilityKey ?? result?.abilityKey;
  const directAttack = ownSelection && (attacks.length
    ? attacks.every(item => item.kind === 'attack' && !item.selectedRole && item.role === role)
      && attackTargets.length === chosenSeats.length && attackTargets.every((seat, i) => seat === chosenSeats[i])
    : ability === 'kill' && chosenSeats.length > 0);
  if (attack?.kind === 'pass' && !choice && !result && entries.every(({ event }) =>
    event.type === 'action.started' || event.type === 'attack.declared'
    || event.type === 'ruling.made' && event.rule === 'choosePlayer' && Array.isArray(event.answer) && !event.answer.length)) {
    return `${actorWho}未发动袭击。`;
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
  const effects = eventsOf(entries, 'effect.changed');
  const states = eventsOf(entries, 'privateState.changed');
  // Only the actor's own effect can stand in for their choice. In particular a
  // different source poisoning the same target is not evidence of success.
  const coveredSeats = new Set([
    ...states.filter(s => s.state === 'active' && s.ownerSeat === actorSeat && s.role === choiceEvents[0]?.displayRole).map(s => s.targetSeat),
    ...effects.filter(e => !e.prevented && e.state === 'active' && e.sourceSeat === actorSeat && e.role === choiceEvents[0]?.displayRole
      && (e.kind === 'poisoned' || ['sailor', 'courtier'].includes(e.role))).map(e => e.targetSeat),
  ]);
  const confirmedChoice = ownSelection && chosenSeats.length > 0 && chosenSeats.every(seat => coveredSeats.has(seat))
    && (!result || result.outcome === 'effective' || result.outcome === 'scheduled' && result.abilityKey === 'poison');

  const identityParts = summarizeIdentityAndAlignment(entries, reader);
  const change = eventOf(entries, 'identity.changed');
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
    return `${choiceClause}，选择${cause}未生效${previous}。`;
  }

  // Choice + ineffective with no state/death consequences -> single clean sentence:
  if (choiceClause && result?.outcome === 'ineffective' && !hasConsequences && reader.selfSeat === undefined) {
    if (ownSelection && chosenSeats.length === 1 && choiceEvents.length === 1
      && (result.targetSeat === undefined || result.targetSeat === chosenSeats[0])) {
      const target = chosenSeats[0] === actorSeat ? '自己' : seatName(chosenSeats[0]!, reader);
      const failed: Record<string, string> = {
        monk: '守护' + target, witch: '诅咒' + target, professor: '复活' + target, assassin: '刺杀' + target,
        poisoner: '使' + target + '中毒', pukka: '使' + target + '中毒',
      };
      if (Object.hasOwn(failed, result.role))
        return `${actorWho}${cause}未能${failed[result.role]}。${misregistrations.join('')}`;
    }
    const failure = cause === '因能力失效' ? '能力未生效' : `${abilityLabel(result.abilityKey)}${cause}未生效`;
    return `${choiceClause}，${failure}。${misregistrations.join('')}`;
  }

  if (choiceClause && result?.outcome === 'scheduled' && result.abilityKey === 'poison' && !hasConsequences)
    return `${choiceClause}，毒效将在后续夜晚结算。`;

  if (choiceClause && ownSelection && result?.outcome === 'effective' && !hasConsequences && chosenSeats.length === 1
    && result.targetSeat === chosenSeats[0] && result.abilityKey === 'curse' && result.role === 'witch') {
    const target = result.targetSeat === actorSeat ? '自己' : seatName(chosenSeats[0]!, reader);
    return `${actorWho}诅咒了${target}。${misregistrations.join('')}`;
  }

  // Choice + noChange with no state/death consequences -> role-specific explanation:
  if (choiceClause && result?.outcome === 'noChange' && !hasConsequences && reader.selfSeat === undefined) {
    const targetLabel = result.targetSeat !== undefined && (chosenSeats.length !== 1 || result.targetSeat !== chosenSeats[0])
      ? seatName(result.targetSeat, reader) : chosenSeats[0] === actorSeat ? '自己' : '对方';
    if (result.abilityKey === 'gamble') return `${choiceClause}，判断正确。${misregistrations.join('')}`;
    if (result.abilityKey === 'exorcise') return `${choiceClause}，${targetLabel}未被视为恶魔。${misregistrations.join('')}`;
    if (result.abilityKey === 'charm') return `${choiceClause}，${targetLabel}未被视为恶魔，双方未交换角色。${misregistrations.join('')}`;
    if (result.abilityKey === 'transform') return `${choiceClause}，但该角色已在场，换角失败。${misregistrations.join('')}`;
    if (result.abilityKey === 'inebriate') return `${choiceClause}，但该角色不在场。${misregistrations.join('')}`;
    if (result.abilityKey === 'resurrect') {
      const why = result.reason === 'notDead' ? '仍存活' : result.reason === 'notTownsfolk' ? '未被视为镇民' : undefined;
      if (why && ownSelection && chosenSeats.length === 1 && result.targetSeat === chosenSeats[0])
        return `${seatName(chosenSeats[0]!, reader)}${why}，${actorWho}未能将其复活。${misregistrations.join('')}`;
      return `${choiceClause}，${why ? targetLabel + why + '，' : ''}复活失败。${misregistrations.join('')}`;
    }
    if (result.abilityKey === 'shot') {
      return `${choiceClause}，${targetLabel}未被视为恶魔，无人死亡。${misregistrations.join('')}`;
    }
    return `${choiceClause}，未生效。${misregistrations.join('')}`;
  }

  // Choice + death(s) (e.g. Demon attack, Assassin, Gambler wrong guess, Godfather):
  const parts: string[] = redirectEntry ? [compactEntry(redirectEntry, reader)] : [];
  if (grimoire.length) parts.push(display());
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
    } else if (reader.storyteller && commonDeath && firstDeath?.sourceSeat === actorSeat && directAttack
      && deaths.length === chosenSeats.length && deaths.every((death, i) => death.seat === chosenSeats[i])) {
      parts.push(`${actorWho}先后袭击了${joinNames(chosenSeats, reader)}，${deaths.length}人全部死亡。`);
    } else if (reader.storyteller && ownSelection && (directAttack || ability === 'assassinate')
      && chosenSeats.length === 1 && deaths.length === 1 && firstDeath && firstDeath.seat === chosenSeats[0]
      && firstDeath.sourceSeat === actorSeat && firstDeath.hostSeat === undefined && !firstDeath.tags.includes('execution')
      && (!firstDeath.originActionId || firstDeath.originActionId === actionId)) {
      const self = firstDeath.seat === actorSeat;
      const protectedSelf = firstDeath.preventedBy?.find(item => item.seat === firstDeath.seat);
      const target = self ? '自己' : subject(firstDeath.seat, protectedSelf?.role, reader);
      const verb = ability === 'assassinate' ? '刺杀' : '袭击';
      const bypass = protectionNames(firstDeath, reader, true);
      if (firstDeath.outcome === 'killed') {
        const kill = self && verb === '袭击' ? '自杀' : (verb === '刺杀' ? '刺杀了' : '杀死了') + target;
        parts.push(`${actorWho}${bypass ? `无视${bypass}的保护，` : ''}${kill}。`);
      } else if (firstDeath.outcome === 'prevented') {
        const lead = self ? `${actorWho}${verb}了自己` : `${target}遭${actorWho}${verb}`;
        parts.push(`${lead}，${survivalClause(firstDeath, reader)}。`);
      } else {
        parts.push(`${actorWho}${verb}了${target}，未造成新的死亡。`);
      }
    } else if (result?.abilityKey === 'gamble' && deaths.length === 1 && firstDeath && firstDeath.seat === actorSeat
      && firstDeath.sourceSeat === actorSeat && firstDeath.outcome !== 'noChange') {
      const outcome = firstDeath.outcome === 'killed' ? '因猜错而死亡' : `猜测错误，但${survivalClause(firstDeath, reader)}`;
      parts.push(`${choiceClause}，${outcome}。`);
    } else {
      const deathClauses = commonDeath && firstDeath?.sourceSeat === actorSeat
        ? [joinNames(deaths.map(d => d.seat), reader) + '死亡']
        : deaths.map(death => deathOutcomeClause(death, actorSeat, reader, true));
      parts.push(`${choiceClause}，${deathClauses.join('；')}。`);
    }
    choiceEmitted = true;
  } else if (choiceClause && ownSelection && (start?.role ?? choiceEvents[0]?.displayRole) === 'professor'
    && revivalParts.length === 1 && chosenSeats.length === 1 && entries.some(e => e.event.type === 'life.changed' && e.event.alive && e.event.seat === chosenSeats[0])) {
    parts.push(`${actorWho}复活了${seatName(chosenSeats[0]!, reader)}。`);
    revivalParts.length = 0;
    choiceEmitted = true;
  } else if (choiceClause) {
    const drunk = effects[0];
    const ownDrink = ownSelection && effects.length === 1 && effectAndStatusParts.length === 1 && drunk
      && drunk.sourceSeat === actorSeat && drunk.role === start?.role && drunk.kind === 'drunk' && drunk.state === 'active' && !drunk.prevented;
    if (ownDrink && drunk.role === 'innkeeper' && confirmedChoice && chosenSeats.length === 2 && chosenSeats.includes(drunk.targetSeat)
      && privateStateParts.length === 1 && states.length === 2 && states.every(s => s.key === 'protection' && s.state === 'active')) {
      const target = drunk.targetSeat === actorSeat ? '自己' : seatName(drunk.targetSeat, reader);
      parts.push(privateStateParts[0]!.replace(/。$/u, '') + `，${target}醉酒至下个黄昏。`);
      privateStateParts.length = 0;
      effectAndStatusParts.length = 0;
      choiceEmitted = true;
    } else if (ownDrink && drunk.role === 'sailor' && chosenSeats.length === 1
      && (drunk.targetSeat === actorSeat || drunk.targetSeat === chosenSeats[0])) {
      const partner = chosenSeats[0] === actorSeat ? '自己' : seatName(chosenSeats[0]!, reader);
      const drinker = drunk.targetSeat === actorSeat ? '自己' : '对方';
      parts.push(chosenSeats[0] === actorSeat ? `${actorWho}选择自己，醉酒至下个黄昏。` : `${actorWho}与${partner}共饮，${drinker}醉酒至下个黄昏。`);
      effectAndStatusParts.length = 0;
      choiceEmitted = true;
    } else if (ownSelection && start?.role === 'huntsman' && chosenSeats.length === 1 && change && change.seat === chosenSeats[0]
      && identityParts.length === 1 && eventsOf(entries, 'identity.changed').length === 1 && !eventOf(entries, 'alignment.changed')
      && eventsOf(entries, 'information.received').every(item => item.actualMessage.type === 'identity' && item.actualMessage.role === change.after)) {
      const prior = { ...reader, eventRoles: new Map(reader.eventRoles).set(change.seat, change.before) };
      const informed = eventOf(entries, 'information.received') ? '，对方已获知新身份' : '';
      parts.push(`${actorWho}将${seatName(change.seat, prior)}变为${journalRoleName(change.after)}${informed}。`);
      identityParts.length = 0;
      choiceEmitted = true;
    } else if (ownSelection && chosenSeats.length === 1 && change?.seat === chosenSeats[0] && result?.outcome === 'effective'
      && result.abilityKey === 'transform' && identityParts.length === 1) {
      parts.push(`${actorWho}使${identityParts[0]}`);
      identityParts.length = 0;
      choiceEmitted = true;
    } else if (!confirmedChoice) {
      parts.push(sentence(choiceClause));
      choiceEmitted = true;
    }
  }

  if (!choiceEmitted) {
    for (const death of deaths) parts.push(sentence(deathOutcomeClause(death, actorSeat, reader, false)));
  }

  parts.push(...privateStateParts, ...effectAndStatusParts, ...identityParts, ...setupParts, ...ruleParts, ...revivalParts, ...standaloneLifeDeaths);

  if (result && !grimoire.length) {
    const poisonDescribed = result.outcome === 'scheduled' && result.abilityKey === 'poison' && effects.some(effect =>
      effect.state === 'active' && !effect.prevented && effect.kind === 'poisoned' && effect.sourceSeat === actorSeat && effect.role === result.role
      && (result.targetSeat === undefined || effect.targetSeat === result.targetSeat));
    const choiceAlreadyDescribed = choiceEmitted && (['effective', 'passed'].includes(result.outcome)
      || result.outcome === 'scheduled' && result.abilityKey === 'observe');
    if (!poisonDescribed && !choiceAlreadyDescribed && (!hasConsequences || result.outcome === 'ineffective' || result.outcome === 'scheduled')) {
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
  return parts.join('');
}
