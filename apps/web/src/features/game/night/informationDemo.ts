import { roleById } from '../catalog';
import type { NightAction, Seat, SecretSeat } from '../model';
import type { AnswerChoice } from './types';

export const ANSWER_INFORMATION_ROLES = ['Empath', 'Fortuneteller', 'Undertaker'];
export interface DemoInformationContext {
  seats: (Seat & SecretSeat)[];
  scriptRoles: string[];
  round: number;
  redHerrings: Record<string, string>;
  execution?: { round: number; roleId: string };
}

// Deliberately a demo-service implementation, never imported by UI components.
export function demoAnswerChoice(action: NightAction, context: DemoInformationContext): AnswerChoice {
  const { seats, scriptRoles, round, redHerrings, execution } = context;
  const actor = seats.find(seat => seat.id === action.actorId);
  const unreliable = !!actor?.drunk || !!actor?.poisoned;
  let kind: AnswerChoice['kind'];
  let options: AnswerChoice['options'];
  if (action.setup === 'redHerring') {
    kind = 'player';
    options = seats.filter(seat => seat.playerId).map(seat => ({ id: seat.id, label: `${seat.number}号 · ${seat.name}`, enabled: seat.trueFaction === 'good' }));
  } else if (action.roleId === 'Empath') {
    kind = 'number';
    const living = seats.filter(seat => seat.playerId && seat.alive);
    const at = living.findIndex(seat => seat.id === action.actorId);
    const neighbors = at < 0 || living.length < 2 ? [] : [...new Set([living[(at - 1 + living.length) % living.length]!, living[(at + 1) % living.length]!])];
    const evil = neighbors.filter(seat => seat.trueFaction === 'evil').length;
    options = [0, 1, 2].map(value => ({ id: String(value), label: String(value), enabled: unreliable || value === evil }));
  } else if (action.roleId === 'Fortuneteller') {
    kind = 'boolean';
    const answer = action.targets.some(id => id === redHerrings[action.actorId] || roleById(seats.find(seat => seat.id === id)?.trueRole)?.category === 'demon');
    const complete = action.targets.length === 2 && new Set(action.targets).size === 2 && !!redHerrings[action.actorId];
    options = [{ id: 'yes', label: '是', enabled: complete && (unreliable || answer) }, { id: 'no', label: '否', enabled: complete && (unreliable || !answer) }];
  } else {
    kind = 'role';
    const executedRole = execution?.round === round - 1 ? execution.roleId : undefined;
    options = scriptRoles.map(id => ({ id, label: roleById(id)!.name, enabled: unreliable || id === executedRole }));
    options.push({ id: 'none', label: '无人死于处决', enabled: unreliable || !executedRole });
  }
  const selectedId = action.answerId ?? null;
  return { kind, options, selectedId, ready: options.some(option => option.id === selectedId && option.enabled) };
}
