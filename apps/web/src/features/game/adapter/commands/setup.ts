import { TIME_FIELDS } from '@ticktale/protocol';
import { workshopPlayerLimit } from '../../../scripts/roles';
import { numberSeat } from '../../day/dayCommand';
import type { CommandContext, CommandHandlers } from './context';

const unique = <T,>(items: readonly T[]): T[] => [...new Set(items)];

export function createSetupHandlers(ctx: CommandContext) {
  return {
    time: (command) => {
      if (!ctx.host() && !ctx.aiHost()) throw new Error('此操作仅房主或说书人可用');
      const field = TIME_FIELDS.find(field => field.key === command.key);
      if (!field || command.value === undefined || !Number.isInteger(command.value) || command.value < field.min || command.value > field.max) throw new Error('时间超出允许范围');
      if (!ctx.latest()!.game && ctx.aiHost()) return ctx.send({ type: 'room.setTime', payload: { roomId: ctx.roomId, key: field.key, value: command.value } });
      if (!ctx.latest()!.game) { ctx.requireSetup(); ctx.preparation()!.time(field.key, command.value); ctx.publishPreparation(); return; }
      return ctx.send({ type: 'room.setTime', payload: { roomId: ctx.roomId, key: field.key, value: command.value } });
    },
    script: (command) => {
      ctx.requirePublicSetup();
      const selected = command.script;
      if (!selected) throw new Error('请选择可用剧本');
      // 剧本库存的是后端 RoleId；未启用或未注册的角色一律拒绝，避免把开不了局的剧本写进房间。
      const latest = ctx.latest()!;
      const enabled = new Set(latest.roles.filter(role => role.enabled).map(role => role.id));
      const roles = unique(selected.roles);
      if (!roles.length) throw new Error('剧本未包含任何角色');
      if (!roles.every(role => enabled.has(role))) throw new Error('该剧本含当前不可用角色');
      const maxPlayers = workshopPlayerLimit(selected);
      if (maxPlayers === null) throw new Error('当前剧本无法组成可开局的角色配置');
      const script = { id: selected.id, name: selected.name, roles, minPlayers: selected.minPlayers, maxPlayers };
      if (latest.room.members.some(member => !member.ai && member.seat !== null && member.seat <= latest.room.seatCount && member.seat > maxPlayers)) {
        throw new Error(`本剧本最多支持 ${maxPlayers} 人，请先调整超出范围的真人座位。`);
      }
      if (ctx.aiHost()) return ctx.send({ type: 'room.setScript', payload: { roomId: ctx.roomId, script } });
      const local = ctx.preparation()!;
      const apply = () => {
        if (ctx.preparation() !== local) return;
        local.script(script);
        ctx.publishPreparation();
      };
      if (latest.room.seatCount > maxPlayers) {
        return ctx.send({ type: 'room.setSeatCount', payload: { roomId: ctx.roomId, seatCount: maxPlayers } }).then(apply);
      }
      apply(); return;
    },
    preset: (command) => {
      ctx.requireSetup();
      ctx.preparation()!.preset(numberSeat(command.id), command.text ? ctx.backendRole(command.text) : undefined);
      ctx.publishPreparation();
    },
    roleChoice: (command) => {
      ctx.requireSetup();
      if (command.key) ctx.preparation()!.choice(numberSeat(command.id), command.key, command.text ? ctx.backendRole(command.text) : '');
      ctx.publishPreparation();
    },
    outsiderAdjustment: (command) => {
      ctx.requireSetup();
      if (command.value !== undefined) ctx.preparation()!.outsiderAdjustment(numberSeat(command.id), command.value);
      ctx.publishPreparation();
    },
    reserveMarionette: (command) => {
      ctx.requireSetup();
      ctx.preparation()!.reserveMarionette(command.enabled);
      ctx.publishPreparation();
    },
    randomize: () => {
      ctx.requireSetup();
      ctx.preparation()!.randomize();
      ctx.publishPreparation();
    },
    distribute: () => {
      if (ctx.aiHost()) return ctx.send({ type: 'game.start', payload: { roomId: ctx.roomId } });
      ctx.requireSetup();
      return ctx.send({ type: 'game.start', payload: { roomId: ctx.roomId, configuration: ctx.preparation()!.submission() } });
    },
  } satisfies Partial<CommandHandlers>;
}
