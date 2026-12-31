import { aiSpeechConfigSchema } from '@ticktale/protocol';
import { validateRoomKey, validateRoomTitle } from '../../../lobby/validation';
import { numberSeat } from '../../day/dayCommand';
import type { CommandContext, CommandHandlers } from './context';

export function createRoomHandlers(ctx: CommandContext) {
  return {
    tableAction: ({ action }) => ctx.send({ type: 'room.tableAction', payload: { roomId: ctx.roomId, action } }),
    transferHost: (command) => {
      if (!ctx.roomHost() || !command.id) throw new Error('仅房主可以转让房主身份');
      return ctx.send({ type: 'room.transferHost', payload: { roomId: ctx.roomId, targetId: command.id } });
    },
    renameRoom: (command) => {
      if (!ctx.roomHost()) throw new Error('仅房主可以修改房间名称');
      const title = command.text?.trim() ?? '';
      const invalid = validateRoomTitle(title);
      if (invalid) throw new Error(invalid);
      return ctx.send({ type: 'room.rename', payload: { roomId: ctx.roomId, title } });
    },
    setRoomKey: (command) => {
      if (!ctx.roomHost()) throw new Error('仅房主可以修改房间密钥');
      const latest = ctx.latest();
      if (latest?.room.status !== 'lobby' || latest.game) throw new Error('仅可在准备阶段修改房间密钥');
      if (command.removeKey) return ctx.send({ type: 'room.setKey', payload: { roomId: ctx.roomId, roomKey: null } });
      const roomKey = command.text ?? '';
      const invalid = validateRoomKey(roomKey);
      if (invalid) throw new Error(invalid);
      // 密钥原文不修剪，与房间域的 normalizeRoomKey 口径一致。
      return ctx.send({ type: 'room.setKey', payload: { roomId: ctx.roomId, roomKey } });
    },
    chooseStoryteller: (command) => {
      if (!ctx.roomHost() || (command.key !== 'human' && command.key !== 'ai')) throw new Error('仅房主可以选择说书人');
      return ctx.send({ type: 'room.chooseStoryteller', payload: { roomId: ctx.roomId, kind: command.key } });
    },
    transferStoryteller: (command) => {
      if (!ctx.roomHost() && !ctx.host()) throw new Error('仅房主或说书人可以转让说书人');
      if (ctx.latest()?.game) throw new Error('对局开始后不能更换说书人');
      if (!command.id) throw new Error('请选择要接任说书人的成员');
      return ctx.send({ type: 'room.transferStoryteller', payload: { roomId: ctx.roomId, targetId: command.id } });
    },
    retryStoryteller: () => ctx.send({ type: 'storyteller.retry', payload: { roomId: ctx.roomId } }),
    deliveryDelay: (command) => {
      ctx.requirePublicSetup();
      const { minSeconds, maxSeconds } = command;
      if (minSeconds === undefined || maxSeconds === undefined || minSeconds < 0 || minSeconds > maxSeconds
        || ![minSeconds, maxSeconds].every(value => Number.isSafeInteger(value) && Number.isSafeInteger(value * 1000))) throw new Error('请输入合法的随机延迟范围');
      return ctx.send({ type: 'room.setDeliveryDelay', payload: { roomId: ctx.roomId, minSeconds, maxSeconds } });
    },
    aiSpeech: (command) => {
      if (!ctx.roomHost()) throw new Error('仅房主可以设置 AI 发言节奏');
      const latest = ctx.latest();
      if (latest?.room.status !== 'lobby' || latest?.game) throw new Error('仅可在开局准备时设置 AI 发言节奏');
      const config = aiSpeechConfigSchema.safeParse(command.aiSpeech);
      if (!config.success) throw new Error('请输入合法的 AI 发言节奏设置');
      return ctx.send({ type: 'room.setAiSpeech', payload: { roomId: ctx.roomId, ...config.data } });
    },
    sit: (command) => ctx.send({ type: 'room.sit', payload: { roomId: ctx.roomId, seat: numberSeat(command.id) } }),
    stand: () => ctx.send({ type: 'room.stand', payload: { roomId: ctx.roomId } }),
    assignSeat: (command) => {
      ctx.requireSetup();
      if (!command.id) throw new Error('请选择要入座的成员');
      return ctx.send({ type: 'room.assignSeat', payload: { roomId: ctx.roomId, targetId: command.id, seat: numberSeat(String(command.value)) } });
    },
    removePlayer: (command) => {
      ctx.requireSetup();
      const target = ctx.snapshot().seats.find(seat => seat.id === command.id)?.playerId;
      if (!target) throw new Error('该座位尚无玩家');
      return ctx.send({ type: 'room.removeFromSeat', payload: { roomId: ctx.roomId, targetId: target } });
    },
    kick: (command) => {
      const latest = ctx.latest()!;
      const target = latest.room.members.find(member => member.accountId === command.id);
      if (target?.ai) ctx.requirePublicSetup();
      else if (!ctx.roomHost()) throw new Error('仅房主可以移出成员');
      if (latest.game) throw new Error('对局开始后不能移出成员');
      if (!command.id) throw new Error('请选择要移出的成员');
      if (command.id === ctx.profileId) throw new Error('不能移出自己');
      return ctx.send({ type: 'room.kick', payload: { roomId: ctx.roomId, targetId: command.id } });
    },
    leave: () => {
      const latest = ctx.latest()!;
      const spectator = latest.room.status === 'playing' && latest.room.extras?.canRequest && ctx.selfSeat() === undefined;
      if (latest.room.status !== 'lobby' && !spectator)
        throw new Error(latest.room.status === 'playing'
          ? '对局进行中不能离开房间；可以先返回大厅，对局结束后由房主解散房间'
          : '对局已结束，房间将在超时后自动解散，或由房主解散');
      const roles = [ctx.roomHost() ? '房主' : '', ctx.host() ? '说书人' : ''].filter(Boolean);
      if (roles.length) throw new Error(`请先转让${roles.join('与')}身份再离开房间`);
      return ctx.send({ type: 'room.leave', payload: { roomId: ctx.roomId } });
    },
    close: () => {
      if (!ctx.roomHost()) throw new Error('仅房主可以解散房间');
      const latest = ctx.latest()!;
      const game = latest.game;
      if (latest.room.status === 'playing' && game && game.lifecycle !== 'ended' && game.lifecycle !== 'failed') {
        throw new Error('请在对局结束后再解散房间');
      }
      return ctx.send({ type: 'room.close', payload: { roomId: ctx.roomId } });
    },
    abortRoom: ({ gameId }) => {
      if (!ctx.roomHost()) throw new Error('仅房主可以中止对局并解散房间');
      const latest = ctx.latest();
      if (latest?.room.status !== 'playing' || latest.game?.id !== gameId || latest.game.lifecycle === 'ended') {
        throw new Error('对局已变化，请重新核对房间状态');
      }
      return ctx.send({ type: 'room.abort', payload: { roomId: ctx.roomId, gameId } });
    },
    addSeat: () => {
      ctx.requireSetup();
      return ctx.send({ type: 'room.addSeat', payload: { roomId: ctx.roomId } });
    },
    fillAiSeats: () => {
      ctx.requirePublicSetup();
      return ctx.send({ type: 'room.fillAiSeats', payload: { roomId: ctx.roomId } });
    },
    clearAiSeats: () => {
      ctx.requirePublicSetup();
      return ctx.send({ type: 'room.clearAiSeats', payload: { roomId: ctx.roomId } });
    },
    addAiAtSeat: (command) => {
      ctx.requirePublicSetup();
      return ctx.send({ type: 'room.addAiAtSeat', payload: { roomId: ctx.roomId, seat: numberSeat(command.id) } });
    },
    setAiPersona: (command) => {
      ctx.requirePublicSetup();
      if (!command.id || !command.text) throw new Error('请选择人设');
      return ctx.send({ type: 'room.setAiPersona', payload: { roomId: ctx.roomId, memberId: command.id, personaId: command.text } });
    },
    setSeatCount: (command) => {
      ctx.requirePublicSetup();
      const seatCount = command.value;
      if (seatCount === undefined || !Number.isInteger(seatCount)) throw new Error('请填写有效的座位人数');
      return ctx.send({ type: 'room.setSeatCount', payload: { roomId: ctx.roomId, seatCount } });
    },
    removeSeat: (command) => {
      ctx.requireSetup();
      return ctx.send({ type: 'room.removeSeat', payload: { roomId: ctx.roomId, seat: numberSeat(command.id) } });
    },
  } satisfies Partial<CommandHandlers>;
}
