import { allowsPlayerCount } from '@ticktale/core';
import { notify } from '../../../../shared/ui/useToast';
import { numberSeat } from '../../day/dayCommand';
import type { DecisionAnswer } from '../../model';
import { emptyInformation, informationChoice } from '../decisionDrafts';
import { tableSeats } from '../tableSeats';
import type { CommandContext, CommandHandlers } from './context';

const unique = <T,>(items: readonly T[]): T[] => [...new Set(items)];

export function createDecisionsHandlers(ctx: CommandContext) {
  const grimoire = (type: 'grimoire.open' | 'grimoire.close' | 'grimoire.finish' | 'grimoire.wait') =>
    (command: { id?: string }) => {
      if (!command.id || command.id !== ctx.latest()?.game?.grimoire?.id) throw new Error('魔典授权已失效');
      return ctx.send({ type, payload: { roomId: ctx.roomId, grantId: command.id } });
    };

  return {
    answer: (command) => {
      const decision = ctx.current(command);
      if (command.answer === undefined) throw new Error('请填写答复');
      const mutableGroup = !!(decision.group?.mutableUntilDeadline || decision.group?.shareDrafts);
      return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: command.answer } }, mutableGroup ? undefined : decision.id);
    },
    abandon: (command) => {
      const decision = ctx.current(command);
      return ctx.send({ type: 'decision.abandon', payload: { roomId: ctx.roomId, decisionId: decision.id } }, decision.id);
    },
    selectInformation: (command) => {
      ctx.requireStoryteller();
      const decision = ctx.current(command);
      if (decision.type !== 'pairInformation') throw new Error('此行动不是组合信息');
      const draft = ctx.drafts.information[decision.id] ??= emptyInformation();
      const choices = informationChoice(decision, ctx.drafts, ctx.uiRole, tableSeats(ctx.latest()?.room).id);
      if (command.key === 'none') {
        if (command.yes && !decision.allowNone) throw new Error('当前行动不允许选择“无信息”');
        draft.none = !!command.yes;
        if (draft.none) { draft.players = [null, null]; draft.roleId = null; }
      } else if (command.key === 'role') {
        if (command.id && !choices.eligibleRoles.includes(command.id)) throw new Error('所选角色不在当前可选范围内');
        draft.roleId = command.id || null;
        draft.none = false;
      } else if (command.key === 'players') {
        const ids = command.ids;
        const allowedPair = ids && ids.length <= 2 && unique(ids).length === ids.length && choices.eligiblePairs.some(pair => ids.every(id => pair.includes(id)));
        if (!ids || (ids.length > 0 && !allowedPair)) throw new Error('所选玩家不在当前可选范围内');
        draft.players = [ids[0] ?? null, ids[1] ?? null];
        draft.none = false;
      } else if (command.key === 'player1' || command.key === 'player2') {
        const slot = command.key === 'player1' ? 0 : 1;
        if (command.id && !choices.eligiblePlayers[slot].includes(command.id)) throw new Error('所选玩家不在当前可选范围内');
        draft.players[slot] = command.id || null;
        draft.none = false;
      } else throw new Error('无效的信息选择');
      ctx.publish();
    },
    submitAction: (command) => {
      const decision = ctx.current(command);
      if (decision.type === 'bluffs') {
        ctx.requireStoryteller();
        const roles = (command.roleIds ?? []).map(ctx.backendRole);
        if (decision.bluffRecipients) {
          const groups = decision.bluffRecipients.map((_, index) => roles.slice(index * decision.max, (index + 1) * decision.max));
          if (roles.length !== groups.length * decision.max || groups.some(group => unique(group).length !== decision.max)
            || !roles.every(role => decision.roles.includes(role))) throw new Error('请为每名玩家选择不同的伪装角色。');
          return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: groups } }, decision.id);
        }
        if (roles.length !== decision.max || unique(roles).length !== roles.length || !roles.every(role => decision.roles.includes(role))) throw new Error(`请选择 ${decision.max} 个不同的可用伪装角色`);
        ctx.drafts.bluffs[decision.id] = roles;
        return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: roles } }, decision.id);
      }
      if (decision.type === 'choosePlayer') {
        const ids = (command.ids ?? []).map(id => numberSeat(id, ctx.snapshot().seats));
        const missing = decision.requiredSeats?.filter(seat => !ids.includes(seat));
        if (decision.atLeastOneOf && !decision.atLeastOneOf.some(seat => ids.includes(seat))) throw new Error('至少保留一名恶魔。');
        if (missing?.length) throw new Error(`必须选中${missing.map(seat => seat + '号').join('、')}。`);
        if (!allowsPlayerCount(decision, ids.length) || unique(ids).length !== ids.length || !ids.every(id => decision.candidates.includes(id))) throw new Error('请从可选范围内选择目标玩家');
        if (decision.roleAssignments) {
          const roles = (command.roleIds ?? []).map(ctx.backendRole);
          const pool = decision.roleAssignments;
          if (roles.length !== ids.length || unique(roles).length !== roles.length
            || !roles.every((role, i) => pool.find(row => row.seat === ids[i])?.roles.includes(role)))
            throw new Error('请为每名玩家指定不同的可选角色。');
          return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: { seats: ids, roles } } }, decision.id);
        }
        if (decision.roles.length) {
          const [role] = (command.roleIds ?? []).map(ctx.backendRole);
          if (!role || command.roleIds?.length !== 1 || !decision.roles.includes(role)) throw new Error('请选择一个可用角色');
          return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: { seats: ids, role } } }, decision.id);
        }
        const mutableGroup = !!(decision.group?.mutableUntilDeadline || decision.group?.shareDrafts);
        return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: ids } }, mutableGroup ? undefined : decision.id);
      }
      if (decision.type === 'chooseRole') {
        const roles = (command.roleIds ?? []).map(ctx.backendRole);
        if (!roles.length && decision.allowNone) return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: null } }, decision.id);
        if (decision.roleSets) {
          if (unique(roles).length !== roles.length || !decision.roleSets.some(set => roles.length === set.count && roles.every(id => set.roles.includes(id))))
            throw new Error('请选择一组完整且不重复的角色。');
          return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: roles } }, decision.id);
        }
        if (roles.length !== 1 || !decision.roles.includes(roles[0]!)) throw new Error('请从可选范围内选择角色');
        return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: roles[0]! } }, decision.id);
      }
      throw new Error('请使用当前行动的组合选择');
    },
    resolve: (command) => {
      ctx.requireStoryteller();
      const decision = ctx.current(command);
      if (decision.type === 'bluffs') {
        const roles = ctx.drafts.bluffs[decision.id];
        if (!roles || roles.length !== decision.max || !roles.every(role => decision.roles.includes(role))) throw new Error(`请先确认 ${decision.max} 个有效伪装`);
        return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer: roles } }, decision.id);
      }
      if (decision.type !== 'pairInformation') throw new Error('当前行动需由对应玩家本人提交');
      const choice = informationChoice(decision, ctx.drafts, ctx.uiRole, tableSeats(ctx.latest()?.room).id);
      if (!choice.ready) throw new Error('请选择有效的两名玩家与角色组合');
      if (choice.noneSelected && !decision.noneType) throw new Error('当前暂不支持提交“无信息”');
      const answer: DecisionAnswer = choice.noneSelected ? { type: decision.noneType! } : { type: 'twoPlayersOneRole', players: choice.players.map(id => ({ seat: numberSeat(id!, ctx.snapshot().seats) })), role: ctx.backendRole(choice.roleId!) };
      return ctx.send({ type: 'decision.answer', payload: { roomId: ctx.roomId, decisionId: decision.id, answer } }, decision.id);
    },
    control: (command) => {
      ctx.requireStoryteller();
      return ctx.send({ type: 'storyteller.control', payload: { roomId: ctx.roomId, mode: command.yes ? 'automated' : 'human' } });
    },
    setRoutineConfirmation: (command) => {
      ctx.requireStoryteller();
      return ctx.send({ type: 'room.setRoutineConfirmation', payload: { roomId: ctx.roomId, confirmRoutineActions: command.yes === true } }).then(() => {
        notify('设置已更新，将从下一项行动确认起应用。', 'info');
      });
    },
    grimoireOpen: grimoire('grimoire.open'),
    grimoireClose: grimoire('grimoire.close'),
    grimoireFinish: grimoire('grimoire.finish'),
    grimoireWait: grimoire('grimoire.wait'),
    groupChoiceClock: (command) => {
      ctx.requireStoryteller();
      const groupId = command.id?.trim();
      if (!groupId) throw new Error('缺少群体选择标识');
      return ctx.gameCommand({
        type: 'groupChoiceClock',
        groupId,
        ...(command.value !== undefined ? { deadlineAt: command.value } : {}),
        ...(command.yes !== undefined ? { freeze: command.yes } : {}),
      });
    },
  } satisfies Partial<CommandHandlers>;
}
