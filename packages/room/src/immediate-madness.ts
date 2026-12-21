import type { CharacterRegistry, GameEngine } from '@ticktale/core';
import type { ChatEntry } from './chat-log.js';
import { RoomError } from './errors.js';
import type { RoomGameCommand } from './game-command.js';

type Judgment = Extract<RoomGameCommand, { type: 'judgeMadness' }>;
type Speech = NonNullable<Judgment['speech']>;
type Statement = { seat: number; seq: number; body: string; expiresAt: number };
export interface ImmediateMadnessView {
  readonly role: string;
  readonly seat: number;
  readonly queued: boolean;
  readonly windowMs: number;
  readonly statements: readonly Statement[];
}

// A newer utterance by this speaker supersedes the old one, whatever the wording.
// The time ceiling also applies while waiting for a ruling or the next night slot.
const lifetime = 30_000;

export function createImmediateMadness(engine: () => GameEngine, registry: CharacterRegistry, now: () => number,
  inPlay: () => boolean, witnessAllowed: () => boolean) {
  const latest = new Map<number, Statement & { day: number; phase: string; instanceId: string }>();
  let pending: { command: Judgment; instanceId: string; seq?: number } | undefined;

  function current(target: number, evidence: string, speech: Speech, game = engine(), source = game.immediateMadnessSource): boolean {
    if (!inPlay()) return false;
    const { state } = game;
    if (!source || !state.players.some(p => p.seat === target && p.alive)) return false;
    const last = latest.get(target);
    if (pending && (source.instanceId !== pending.instanceId || last?.seq !== pending.seq)) return false;
    const time = now();
    if (speech.kind === 'public') return !!last && last.seq === speech.seq && last.body === evidence
      && last.instanceId === source.instanceId && last.phase === state.phase && last.day === state.dayNumber
      && last.expiresAt > time && last.expiresAt <= time + lifetime;
    return witnessAllowed() && speech.phase === state.phase && speech.round === state.dayNumber + Number(state.phase === 'night')
      && speech.at <= time && time - speech.at < lifetime && (!last || last.expiresAt - lifetime < speech.at);
  }

  function view(): ImmediateMadnessView | undefined {
    if (!inPlay()) return;
    const game = engine();
    const source = game.immediateMadnessSource;
    if (!source) return;
    const statements = pending ? [] : [...latest.values()].filter(s => current(s.seat, s.body, { kind: 'public', seq: s.seq }, game, source))
      .sort((a, b) => b.seq - a.seq).map(({ seat, seq, body, expiresAt }) => ({ seat, seq, body, expiresAt }));
    return { seat: source.seat, role: source.role, statements, queued: !!pending, windowMs: lifetime };
  }

  return {
    view, current,
    recordPublic(seat: number, entry: ChatEntry): boolean {
      if (!inPlay()) return false;
      const { state, immediateMadnessSource: source } = engine();
      if (!source) return false;
      latest.set(seat, { seat, seq: entry.seq, body: entry.body, expiresAt: entry.at + lifetime,
        day: state.dayNumber, phase: state.phase, instanceId: source.instanceId });
      return true;
    },
    begin(command: Judgment) {
      if (!command.speech) return;
      if (pending || !current(command.target, command.evidence, command.speech)) {
        throw new RoomError('invalid-game', '请使用该玩家当前向他人表达的言论，已过时或已改口的发言不可追罚。');
      }
      pending = { command, instanceId: engine().immediateMadnessSource!.instanceId, seq: latest.get(command.target)?.seq };
    },
    finish(command: Judgment) {
      if (pending?.command !== command) return;
      if (latest.get(command.target)?.seq === pending.seq) latest.delete(command.target);
      pending = undefined;
    },
    get expired() {
      const request = pending?.command;
      return !!request?.speech && !current(request.target, request.evidence, request.speech);
    },
    get reviewing() { return pending?.command.speech; },
    automatic(): Judgment | undefined {
      if (pending || !latest.size) return;
      for (const [seat, entry] of latest) if (entry.expiresAt <= now()) latest.delete(seat);
      if (!latest.size) return;
      const tool = view();
      if (!tool) return;
      const suggest = registry.get(tool.role)?.hooks.suggestMadnessReview;
      const candidate = suggest && tool.statements.find(s => suggest(s.body));
      if (candidate) return { type: 'judgeMadness', intentId: `review-public-${candidate.seq}`, target: candidate.seat,
        evidence: candidate.body, speech: { kind: 'public', seq: candidate.seq } };
    },
  };
}
