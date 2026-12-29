import { amnesiacFeedback } from '@ticktale/characters/reference';
import { allRoleDescriptions } from '@ticktale/content/roles';
import type { GameDto } from '@ticktale/protocol';
import type { ActionPlan } from './room-ai-actions.js';

/** Same public catalogue for every seat, regardless of script or actual ability. */
const abilityGuesses = [
  '我能得知其他玩家的阵营', '我能得知其他玩家的角色', '我能保护玩家免于死亡', '我的能力与提名或投票有关',
  ...allRoleDescriptions.filter(role => role.id !== 'Amnesiac').map(role => role.name),
];

export function planAmnesiacGuess(role: string, key: string, game: Pick<GameDto, 'dayStage' | 'phaseDeadline'>, alive: boolean): ActionPlan[] | undefined {
  if (role !== 'amnesiac') return;
  if (!alive || !['chat', 'nominations', 'execution', 'complete'].includes(game.dayStage ?? '')) return [];
  const levels = Object.values(amnesiacFeedback).map(item => item.label).join('、');
  const prompt = `失忆者每天可私下猜测一次自己的能力。根据已收到的线索和历次反馈，猜测部分能力或某个角色的能力，可以猜剧本外角色。反馈由远到近为${levels}。`;
  const options = abilityGuesses.map(question => ({ id: question, description: question }));
  const optionCommands = Object.fromEntries(abilityGuesses.map(question => [question, {
    type: 'privateVisit' as const, request: { type: 'amnesiac', question },
  }]));
  return [{ key, ability: 'amnesiac', deadlineAt: game.phaseDeadline, optionCommands,
    task: { kind: 'ability', allowSkip: true, options, prompt } }];
}
