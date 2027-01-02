import { renderInformation as chineseInformation, unhandledInformation } from '@ticktale/characters/reference';
import { publicRoleDescription } from '@ticktale/content/roles';
import { demonNotice, tableRole, type GameInformation } from '@ticktale/core';
import { currentLocale, getCopy } from '../../../shared/i18n';

type Name = (seat: number) => string;

// Keep names, secret words, questions and Storyteller-written clues outside the conversion.
function chinese(m: GameInformation, name: Name, label: (text: string) => string) {
  switch (m.type) {
    case 'tableNotice': return m.text;
    case 'secretWord': return label('你的秘密词是') + '「' + m.word + '」。';
    case 'langzhongWord': return label('你得知的词语是') + '「' + m.word + '」。';
    case 'secretPhrase': return label('你的秘密短语是') + '「' + m.phrase + '」。';
    case 'artistAnswer': return label('问题') + '「' + m.question + label('」的答案：' + { yes: '是', no: '否', unknown: '我不知道' }[m.answer] + '。');
    case 'savantStatements': return label('第一条：') + m.statements[0] + label('；第二条：') + m.statements[1] + '。';
    case 'fishermanAdvice': return label('给你的建议：') + m.advice;
    case 'amnesiacFeedback': return label(chineseInformation({ ...m, question: '\uE002' })).replace('\uE002', () => m.question);
    case 'amnesiacClue': {
      const values: string[] = [];
      const keep = (text: string) => '\uE002' + (values.push(text) - 1) + '\uE003';
      const template = chineseInformation({ ...m, lines: m.lines?.map(keep),
        value: typeof m.value === 'string' && m.value ? keep(m.value) : m.value }, seat => keep(name(seat)));
      return label(template).replace(/\uE002(\d+)\uE003/g, (_, index) => values[Number(index)]!);
    }
    default: return label(chineseInformation(m, seat => '\uE002' + seat + '\uE003'))
      .replace(/\uE002(-?\d+)\uE003/g, (_, seat) => name(Number(seat)));
  }
}

/** Only the delivered message is available here. Never infer a player's actual character. */
export function renderInformation(m: GameInformation, name: Name = seat => getCopy().seat(seat)): string {
  const { english, label } = getCopy();
  if (!english) return currentLocale() === 'zh-TW' ? chinese(m, name, label) : chineseInformation(m, name);
  const role = (id: string) => label(publicRoleDescription(id)?.name ?? tableRole(id)?.name ?? id);
  const players = (people: readonly { seat: number }[], join = ', ') => people.map(p => name(p.seat)).join(join) || 'none';
  switch (m.type) {
    case 'tableNotice': return m.text;
    case 'nightWake': return `You saw ${name(m.seat)} wake.`;
    case 'abilityState': return m.permanent ? 'You have no ability, even if you change character.' : m.active ? 'You have your ability back.' : 'You have lost your ability.';
    case 'abilityChoice': return `The ${role(m.role)} chose ${players(m.players)}.`;
    case 'alignment': return `You are now ${m.alignment}.`;
    case 'permanentCaretaker': return 'You are babysitting Lil’ Monsta for the rest of the game.';
    case 'preacherChosen': return 'The Preacher chose you. You have no ability.';
    case 'secretWord': return `Your secret word is “${m.word}”.`;
    case 'langzhongWord': return `You learn the word “${m.word}”.`;
    case 'secretPhrase': return `Your secret phrase is “${m.phrase}”.`;
    case 'puzzlemasterDemon': return `${name(m.player.seat)} is the Demon.`;
    case 'bountyHunterPlayer': return `${name(m.player.seat)} is evil.`;
    case 'villageIdiotAlignment': return `${name(m.player.seat)} is ${m.alignment}.`;
    case 'madnessAlignment': return `Be mad that ${name(m.player.seat)} is ${m.alignment} until the source of this ability acts again.`;
    case 'kingRole': return `The ${role(m.role)} is alive.`;
    case 'kingKnown': return `${name(m.player.seat)} is the King.`;
    case 'choirboyDemon': return `${name(m.player.seat)} is the Demon who killed the King.`;
    case 'noblePlayers': return `Exactly one of these players is evil: ${players(m.players)}.`;
    case 'stewardPlayer': return `${name(m.player.seat)} is good.`;
    case 'knightPlayers': return `Neither ${players(m.players, ' nor ')} is the Demon.`;
    case 'shugenjaDirection': case 'qintianjianDirection': return m.direction === 'equal'
      ? 'The nearest evil players are equally far away in both directions.' : `The nearest evil player is ${m.direction}.`;
    case 'generalAdvantage': return m.advantage === 'neither' ? 'The Storyteller thinks neither team is winning.' : `The Storyteller thinks ${m.advantage} is winning.`;
    case 'highPriestessPlayer': return `The Storyteller suggests you talk to ${name(m.player.seat)}.`;
    case 'nightwatchmanKnown': return `${name(m.player.seat)} is the Nightwatchman.`;
    case 'fishermanAdvice': return `Advice: ${m.advice}`;
    case 'bingbiPlayer': case 'balloonistPlayer': return `You learn ${name(m.player.seat)}.`;
    case 'dreamerRoles': return `${name(m.player.seat)} is either the ${role(m.goodRole)} or the ${role(m.evilRole)}.`;
    case 'abilityMalfunctionCount': return `Players whose abilities worked abnormally due to another character since dawn: ${m.count}.`;
    case 'demonVoted': return m.yes ? 'A Demon voted today.' : 'No Demon voted today.';
    case 'minionNominated': return m.yes ? 'A Minion nominated today.' : 'No Minion nominated today.';
    case 'yinlurenHit': return m.yes ? 'An evil player chose or affected at least one of these players.' : 'No evil player chose or affected these players.';
    case 'fangshiRoles': return `Characters in play: ${m.roles.map(role).join(', ')}.`;
    case 'heshangTriggered': return 'Your ability just triggered.';
    case 'chongfeiException': return `The Storyteller made an exception and prevented you from ${{ death: 'dying', poisoned: 'being poisoned', drunk: 'becoming drunk' }[m.effect]}.`;
    case 'gudiaoRole': return `The curse marker moved to the ${role(m.role)}.`;
    case 'tixingguanRole': return `The first player you nominated is the ${role(m.role)}.`;
    case 'yinyangshiRoles': return `Two of these characters are in play: ${m.roles.map(role).join(', ')}.`;
    case 'yishiAnswer': return `The ${role(m.role)} was ${m.yes ? '' : 'not '}in play when you made your claim.`;
    case 'zhifuDeath': return m.yes ? 'An Outsider, Minion or Demon died today or tonight.' : 'No Outsider, Minion or Demon died today or tonight.';
    case 'dianxiaoerGuests': return `Your regulars are ${players(m.players, ' and ')}. One of them is drunk.`;
    case 'sameAlignment': return `${players(m.players, ' and ')} ${m.yes ? 'share an alignment' : 'have different alignments'}.`;
    case 'artistAnswer': return `“${m.question}” — ${{ yes: 'Yes', no: 'No', unknown: 'I don’t know' }[m.answer]}.`;
    case 'savantStatements': return `1. ${m.statements[0]}\n2. ${m.statements[1]}`;
    case 'jugglerCount': return `Correct guesses: ${m.count}.`;
    case 'demonKillerAmongTwo': return `One of ${players(m.players, ' and ')} is the Demon who ${m.trigger === 'selection' ? 'chose' : 'killed'} you.`;
    case 'madness': return `Until dawn on day ${m.untilDawn}, be mad that you are the ${role(m.role)} or you might be executed.`;
    case 'identity': return `You are the ${role(m.role)} (${m.alignment}).`;
    case 'wokeCount': return `Chosen players who woke due to their own ability: ${m.count}.`;
    case 'outsiderRoles': return `Outsiders in play: ${m.roles.map(role).join(', ') || 'none'}.`;
    case 'lunaticChoice': {
      const choice = m.roles?.length ? m.roles.map(role).join(', ') : m.targets.length ? players(m.targets) : '';
      return `${name(m.player.seat)} is the Lunatic.${choice ? ' They chose ' + choice + '.' : ''}`;
    }
    case 'evilNeighborPairs': return `Pairs of neighbouring evil players: ${m.count}.`;
    case 'evilNeighborCount': return `Evil living neighbours: ${m.count}.`;
    case 'demonMinionDistance': return `Distance from the Demon to the nearest Minion: ${m.count}.`;
    case 'deadEvilCount': return `Dead evil players: ${m.count}.`;
    case 'twoPlayersOneRole': return `Either ${players(m.players, ' or ')} is the ${role(m.role)}.`;
    case 'demonAmongTwo': return m.yes ? `At least one of ${players(m.players, ' and ')} is a Demon.` : `Neither ${players(m.players, ' nor ')} is a Demon.`;
    case 'playerRole': return `${name(m.player.seat)} is the ${role(m.role)}.`;
    case 'executedRole': return `${name(m.player.seat)} died by execution today and was the ${role(m.role)}.`;
    case 'noTownsfolk': return 'There is no Townsfolk to show.';
    case 'noOutsiders': return 'There are no Outsiders in play.';
    case 'noMinions': return 'There is no Minion to show.';
    case 'noExecutionToday': return 'Nobody died by execution today.';
    case 'roleInPlay': return m.selected ? `The ${role(m.role)} chose you.` : `The ${role(m.role)} is in play.`;
    case 'abilityGrant': return `You ${m.direction === 'given' ? 'gave' : 'gained'} the ${role(m.role)}’s ability.`;
    case 'teamRecognition': {
      if (demonNotice(m)) return `Demon: ${players(m.demons)}.`;
      const minions = m.minions.map(p => name(p.seat) + (m.audience === 'demon' && m.marionetteSeats?.includes(p.seat) ? ' (Marionette)' : ''));
      return `Possible Demons: ${players(m.demons)}. Possible Minions: ${minions.join(', ') || 'none'}.`;
    }
    case 'alignmentPlayers': return `${m.alignment === 'good' ? 'Good' : 'Evil'} players: ${players(m.players)}.`;
    case 'evilRecognition': return `Demon: ${name(m.demon.seat)}. Minions: ${players(m.minions)}.`;
    case 'demonBluffs': return `Demon bluffs: ${m.bluffs.map(role).join(', ') || 'none'}.`;
    case 'amnesiacFeedback': return `“${m.question}” — ${{ cold: 'Cold', warm: 'Warm', hot: 'Hot', correct: 'Bingo' }[m.feedback]}.`;
    case 'amnesiacClue': {
      if (m.invitation) return `You may ${m.invitation === 'publicInvitation' ? 'publicly' : 'privately'} choose a player today.`;
      if (m.afterExecution) return 'You may choose a living player after the execution.';
      if (typeof m.value === 'boolean') return m.value ? 'Yes.' : 'No.';
      if (typeof m.value === 'number') return `You learn the number ${m.value}.`;
      const parts = [m.targets?.length && players(m.targets), m.results?.map(role).join(', '), ...m.lines ?? [], m.value].filter(Boolean);
      return parts.length ? 'You learn: ' + parts.join(', ') : 'You received a clue.';
    }
    default: return unhandledInformation(m);
  }
}
