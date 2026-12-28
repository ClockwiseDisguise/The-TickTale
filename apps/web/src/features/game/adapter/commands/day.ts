import { STORYTELLER_SEAT } from '@ticktale/core';
import { dayCommand, numberSeat } from '../../day/dayCommand';
import { STORYTELLER_ID } from '../../text/playerName';
import type { CommandContext, CommandHandlers } from './context';

export function createDayHandlers(ctx: CommandContext) {
  return {
    publicClaim: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    privateVisit: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    customClaim: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    alsaahirClaim: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    damselGuess: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    jugglerClaim: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    klutzClaim: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    slayerClaim: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    moonchildClaim: (command) => ctx.gameCommand(dayCommand(command, ctx.backendRole)),
    judgeMadness: (command) => {
      ctx.requireStoryteller();
      return ctx.gameCommand({
        type: 'judgeMadness',
        target: numberSeat(command.id),
        evidence: command.text?.trim() ?? '',
        intentId: command.intentId!,
        ...(command.speech ? { speech: command.speech } : {}),
      });
    },
    recordPhraseTrigger: (command) => {
      ctx.requireStoryteller();
      const phraseKey = command.phraseKey?.trim();
      if (!phraseKey || (command.channel !== 'public' && command.channel !== 'private')) throw new Error('请选择有效的短语触发信息');
      const count = command.value;
      if (count !== undefined && (!Number.isSafeInteger(count) || count < 1 || count > 1000)) throw new Error('触发次数须为正整数');
      return ctx.gameCommand({
        type: 'recordPhraseTrigger',
        seat: numberSeat(command.id),
        phraseKey,
        channel: command.channel,
        ...(count !== undefined ? { count } : {}),
        intentId: command.intentId ?? crypto.randomUUID(),
      });
    },
    useStorytellerAbility: (command) => {
      ctx.requireStoryteller();
      const abilityId = command.abilityId?.trim();
      const targets = (command.ids ?? []).map(numberSeat);
      if (!abilityId || !targets.length && abilityId !== 'yaggababble.kill') throw new Error('请选择至少一名目标玩家');
      return ctx.gameCommand({
        type: 'useStorytellerAbility',
        seat: numberSeat(command.id),
        abilityId,
        targets,
        ...(command.instanceId ? { instanceId: command.instanceId } : {}),
        intentId: command.intentId ?? crypto.randomUUID(),
      });
    },
    reviewDeclaration: (command) => {
      ctx.requireStoryteller();
      return ctx.gameCommand({
        type: 'reviewDeclaration',
        id: command.id ?? '',
        actor: numberSeat(command.actorId),
        day: command.value!,
        allow: command.yes === true,
        ...(command.yes && command.statementTruth !== undefined ? { statementTruth: command.statementTruth } : {}),
        ...(command.yes && command.registration ? { registration: command.registration } : {}),
      });
    },
    storytellerKill: (command) => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'storytellerKill', target: numberSeat(command.id) });
    },
    nominate: (command) => {
      if (command.actorId && command.actorId !== String(ctx.selfSeat())) throw new Error('只能以自己的座位提名');
      const nominee = command.id === STORYTELLER_ID ? STORYTELLER_SEAT : numberSeat(command.id);
      return ctx.gameCommand({ type: 'nominate', nominee });
    },
    vote: (command) => {
      const latest = ctx.latest()!;
      const vote = latest.game?.voting;
      const seat = ctx.selfSeat();
      if (!vote || seat === undefined || ctx.host() || (command.actionId && command.actionId !== vote.id) || (command.voterId && command.voterId !== String(seat)) || (command.voteTargetId && command.voteTargetId !== String(vote.nominee))) throw new Error('本轮投票或投票身份已失效');
      const index = vote.order.indexOf(seat);
      if (index < vote.cursor || index < 0 || (!latest.game?.manualProgression && index === vote.cursor && ctx.now() >= vote.deadline)) throw new Error('指针已经过你的座位或计票已截止');
      if (command.value !== undefined) {
        return ctx.send({ type: 'vote.set', payload: { roomId: ctx.roomId, voteId: vote.id, votes: command.value, raised: command.value > 0, useDeadVote: command.useDeadVote === true } });
      }
      return ctx.send({ type: 'vote.set', payload: { roomId: ctx.roomId, voteId: vote.id, raised: command.yes === true, useDeadVote: command.useDeadVote === true } });
    },
    advanceVote: (command) => {
      ctx.requireStoryteller();
      const vote = ctx.latest()!.game?.voting;
      if (!vote || command.actionId && command.actionId !== vote.id) throw new Error('本轮投票已失效');
      return ctx.send({ type: 'vote.advance', payload: { roomId: ctx.roomId, voteId: vote.id } });
    },
    dawn: () => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'enterDay' });
    },
    night: () => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'enterNight' });
    },
    execute: (command) => {
      ctx.requireStoryteller();
      if (command.yes === false && ctx.latest()!.game?.pendingExecution !== null) throw new Error('处决后的死亡结果将按规则自动结算');
      return ctx.gameCommand({ type: 'execute' });
    },
    nominations: () => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'nominations' });
    },
    startVote: () => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'startVote' });
    },
    endNominations: () => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'endNominations' });
    },
    lastCall: () => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'lastCall' });
    },
    extend: () => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'extend' });
    },
    forceFinish: (command) => {
      ctx.requireStoryteller();
      return ctx.gameCommand({ type: 'forceEnd', winner: command.faction ?? 'good', reason: command.text?.trim() || '说书人手动结束对局' });
    },
  } satisfies Partial<CommandHandlers>;
}
