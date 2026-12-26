import type { GameDto, SimulationState } from '@ticktale/protocol';
import { SinglePlayerError } from './error.js';

type Observation = NonNullable<SimulationState['nightObservation']>;
type Wake = { actionId: string; seat: number; setup?: boolean };
// Recognition and bluffs are separate host decisions during the same physical wake.
// All later actions, even by the same player, keep their own identity.
const key = ({ actionId, seat, setup }: Wake) => (setup ? 'evil-setup' : actionId) + '/' + seat;
const unique = (seats: number[]) => [...new Set(seats)];

/** A storyteller selecting a red herring, confirming a kill, etc. does not wake the actor. */
function currentWakes(game: GameDto): Wake[] {
  const wakes: Wake[] = [];
  for (const d of game.decisions) {
    const actionId = d.presentation?.actionId ?? d.id;
    if (d.kind === 'choose') {
      if (d.ownerSeat) wakes.push({ actionId, seat: d.ownerSeat });
      continue;
    }
    if (d.type === 'recognition' && d.reference && typeof d.reference === 'object'
      && 'recipientSeats' in d.reference && Array.isArray(d.reference.recipientSeats)) {
      for (const seat of d.reference.recipientSeats) if (typeof seat === 'number') {
        wakes.push({ actionId, seat, setup: d.roleId === 'system-evil-information' });
      }
    } else if (d.actorSeat && ['grimoire', 'informationPlan', 'information', 'pairInformation', 'subjectiveInformation',
      'dreamerInformation', 'roleListInformation', 'bluffs'].includes(d.type)) {
      wakes.push({ actionId, seat: d.actorSeat, setup: d.roleId === 'system-evil-information' });
    }
  }
  if (game.grimoire?.id && !wakes.some(w => w.seat === game.grimoire?.actorSeat)) {
    const seat = game.grimoire.actorSeat;
    const card = game.actionCards?.findLast(c => c.actorSeat === seat && c.content.type === 'grimoireReceipt' && !c.content.completed);
    if (card) wakes.push({ actionId: card.actionId, seat });
  }
  return wakes;
}

type Eyes = {
  open: boolean;
  together: Set<string>;
  seen: Map<string, Observation['seen'][number]>;
};

/** One instance per simulation. Advance on every settled operation, even when a different
 * seat is selected. Never copy role IDs, information answers, or storyteller targets. */
export function createNightObservation() {
  const eyes = new Map<number, Eyes>();
  const consumed = new Set<string>();
  let night = 0;
  function update(game: GameDto | null, live: boolean, viewer?: number, change?: { night: number; open: boolean })
    : Pick<SimulationState, 'nightObservation' | 'wakeCues'> {
    const active = game && (game.operation === 'enterNight' || game.phase === 'night' && game.lifecycle === 'running');
    const round = active ? game.dayNumber + 1 : 0;
    if (round !== night) {
      night = round;
      eyes.clear();
      consumed.clear();
    }
    const observers = game?.nightObservers ?? [];
    const complete = !!game?.phaseCompletions?.some(c => c.phaseKey === 'N' + round);
    if (change) {
      if (live || !viewer || !observers.includes(viewer)) throw new SinglePlayerError(403, 'forbidden');
      if (!active || complete || change.night !== round) throw new SinglePlayerError(400, 'invalid-game');
    }
    if (!active || !game) return {};
    const evil = new Set(game.players.filter(p => p.alignment === 'evil').map(p => p.seat));
    const current = complete ? [] : currentWakes(game);
    const cards = (game.actionCards ?? []).filter(c => c.phaseKey === 'N' + round && c.viewer === 'storyteller');
    const deliveries: Wake[] = [];
    for (const card of cards) {
      if (card.viewer !== 'storyteller' || card.stage !== 'delivered' || card.content.type !== 'information'
        || card.storytellerDetails.questionType === 'initialIdentity'
        || ['abilityState', 'preacherChosen', 'nightWake'].includes(card.content.message.type)) continue;
      const seat = card.storytellerDetails.recipientSeat;
      const { type } = card.content.message;
      if (seat) deliveries.push({ actionId: card.actionId, seat, setup: type === 'teamRecognition' || type === 'demonBluffs' });
    }

    if (live) {
      if (!observers.length) return {};
      // Delivered cards can still be waiting for the host to show them in person.
      const cues = new Map<string, NonNullable<SimulationState['wakeCues']>[number]>();
      for (const { actionId, seat } of [...current, ...deliveries]) {
        if (!evil.has(seat) || !observers.some(observer => observer !== seat)) continue;
        const cue = cues.get(actionId) ?? { actionId, observers: [], waking: [] };
        cue.observers = unique([...cue.observers, ...observers.filter(o => o !== seat)]);
        cue.waking = unique([...cue.waking, seat]);
        cues.set(actionId, cue);
      }
      return cues.size ? { wakeCues: [...cues.values()] } : {};
    }

    for (const observer of eyes.keys()) if (!observers.includes(observer)) eyes.delete(observer);
    for (const seat of observers) if (!eyes.has(seat)) eyes.set(seat, { open: false, together: new Set(), seen: new Map() });
    const remember = (e: Eyes, wake: Wake) => {
      const id = key(wake);
      if (!e.seen.has(id)) e.seen.set(id, { seat: wake.seat, targets: [] });
      return e.seen.get(id)!;
    };
    // Finish the preceding action before processing an eye toggle or a new wake.
    for (const card of cards) {
      if (card.viewer !== 'storyteller' || card.storytellerDetails.questionKind !== 'choose'
        || card.storytellerDetails.parallelChoiceId || card.content.type !== 'selection' || !card.content.seats.length
        || !card.actorSeat || consumed.has(card.cardId)) continue;
      consumed.add(card.cardId);
      const wake = { actionId: card.actionId, seat: card.actorSeat };
      for (const [seat, e] of eyes) if (seat !== wake.seat && e.open) {
        remember(e, wake).targets.push(...card.content.seats);
      }
    }
    for (const wake of deliveries) {
      if (consumed.has(key(wake))) continue;
      consumed.add(key(wake));
      for (const [seat, e] of eyes) if (seat !== wake.seat && (e.open || evil.has(wake.seat))) remember(e, wake);
    }
    for (const [seat, e] of eyes) {
      const others = current.filter(w => w.seat !== seat);
      const together = others.filter(w => evil.has(w.seat));
      const starting = together.some(w => !e.together.has(key(w)));
      if ((e.together.size && !together.length) || complete) e.open = false;
      if (starting) e.open = true;
      e.together = new Set(together.map(key));
      if (change && seat === viewer) e.open = change.open;
      if (e.open) for (const w of others) remember(e, w);
    }
    const e = viewer && eyes.get(viewer);
    if (!viewer || !e) return {};
    const awake = e.open ? unique(current.map(w => w.seat).filter(s => s !== viewer)) : [];
    const inProgress = new Set(current.map(key));
    const seen = [...e.seen].flatMap(([id, row]) => e.open && inProgress.has(id) && !row.targets.length
      ? [] : [{ seat: row.seat, targets: [...row.targets] }]);
    return { nightObservation: { seat: viewer, night, complete, open: e.open, awake,
      together: awake.filter(s => evil.has(s)), seen } };
  }
  return { update };
}
