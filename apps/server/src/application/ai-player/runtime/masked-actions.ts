import { isMaskedForm, privateForms, type publicForms } from '@ticktale/characters/reference';
import type { SnapshotDto } from '@ticktale/protocol';
import type { ActionPlan } from './room-ai-actions.js';

export type PublicInput = typeof publicForms[number];

/** Generate only the inputs visible to a human. No hidden role enters the player prompt or command. */
export function planMaskedAction(snapshot: SnapshotDto, key: string, form: string, alive: boolean): ActionPlan | undefined {
  const game = snapshot.game;
  if (!game?.self || !isMaskedForm(form) || alive === (form === 'publicAfterDeath')) return;
  const stage = game.dayStage;
  const privateAction = privateForms.some(value => value === form);
  const ordinary = stage === 'chat' || stage === 'nominations';
  const available = form === 'publicNominee' ? stage === 'debate' && game.pendingNomination?.nominee === game.self.seat
    : form === 'publicEarlyTarget' ? stage === 'chat'
    : form === 'publicAfterExecution' ? stage === 'complete'
    : privateAction || form === 'publicAfterDeath' ? ordinary || stage === 'execution' || stage === 'complete'
    : ordinary || (form === 'publicTarget' || form === 'publicTeams' || form === 'publicInvitation') && stage === 'debate';
  if (!available) return;
  const options: { id: string; description: string; targetSeats?: number[] }[] = [];
  const commands: Record<string, NonNullable<ActionPlan['optionCommands']>[string]> = {};
  function add(description: string, text: string, targetSeats?: number[]) {
    const id = String(options.length + 1);
    options.push({ id, description, targetSeats });
    commands[id] = privateAction ? { type: 'privateVisit', request: { type: form, ...(text ? { question: text } : {}) } }
      : { type: 'publicClaim', claim: { type: 'custom', tag: form as PublicInput, text } };
  }
  const players = game.players;
  switch (form) {
    case 'privateQuestion': case 'publicStatement':
      for (const { seat } of players) for (const alignment of ['善良', '邪恶']) {
        const text = seat + '号玩家是' + alignment + '阵营' + (privateAction ? '吗？' : '。');
        add(text, text, [seat]);
      }
      break;
    case 'privateInvitation': case 'publicInvitation':
    case 'privateTarget': case 'publicTarget': case 'publicEarlyTarget': case 'publicAfterDeath': case 'publicAfterExecution':
      for (const player of players) if (!form.startsWith('publicAfter') || player.alive)
        add('选择' + player.seat + '号', String(player.seat), [player.seat]);
      break;
    case 'publicRole': case 'publicPairs': {
      const names = new Map(snapshot.roles?.map(role => [role.id, role.name]));
      for (const role of snapshot.setup.script?.roles ?? []) {
        const name = names.get(role) ?? role;
        if (form === 'publicRole') add('选择' + name, role);
        else for (const { seat } of players) add(seat + '号与' + name, JSON.stringify([{ target: seat, role }]), [seat]);
      }
      break;
    }
    case 'publicTeams':
      for (const a of players) for (const b of players) if (a.seat !== b.seat)
        add('第一组' + a.seat + '号，第二组' + b.seat + '号', JSON.stringify([[a.seat], [b.seat]]), [a.seat, b.seat]);
      break;
    default: add('发动能力', privateAction ? '' : '发动能力');
  }
  if (options.length) return { key, ability: form, deadlineAt: game.phaseDeadline, optionCommands: commands,
    task: { kind: 'ability', allowSkip: form !== 'publicAfterDeath', prompt: (privateAction ? '私下' : '公开') + '发动能力。请选择一项。', options } };
}
