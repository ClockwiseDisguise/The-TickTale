import type { PlayerTiming } from './player-timing.js';
import { sampleSpeechTime } from './speech-timing.js';

interface FloorTurn {
  seq: number;
  speaker?: number;
  targets: readonly number[];
  addressed?: number;
  ai: boolean;
  phase: string;
}
interface AddressedToken {
  seq: number;
  phase: string;
  by?: number;
  target: number;
  expiresAt: number;
  turn: number;
}
const pairKey = (a: number, b: number) => a < b ? `${a}-${b}` : `${b}-${a}`;
const firstNightRoles = new Set([
  'washerwoman', 'librarian', 'investigator', 'chef', 'clockmaker', 'grandmother',
  'empath', 'fortuneteller', 'chambermaid', 'dreamer', 'noble', 'steward',
]);
export const firstNightInformation = (role?: string | null) => !!role && firstNightRoles.has(role.replaceAll('-', '').toLowerCase());

/** Count delivered public turns, not gaps in the room-wide message sequence (which can include whispers). */
export function createFloorManager(timing: PlayerTiming, now: () => number, random: () => number) {
  let day = -1;
  let turn = 0;
  let latest = -1;
  let chainDepth = 0;
  let breatheUntil = 0;
  let lastActivity = now();
  let token: AddressedToken | undefined;
  const recent: FloorTurn[] = [];
  const targetUntil = new Map<number, number>();
  const pairUntil = new Map<string, number>();
  const pairSpeakersUntil = new Map<number, number>();
  const recentAngles = new Map<number, readonly string[]>();
  const claims = new Map<number, string>();

  function beginDay(nextDay: number) {
    if (nextDay <= day) return;
    day = nextDay;
    turn = chainDepth = breatheUntil = 0;
    lastActivity = now();
    latest = -1;
    token = undefined;
    recent.length = 0;
    targetUntil.clear();
    pairUntil.clear();
    pairSpeakersUntil.clear();
  }

  const cooling = (seat: number) => (targetUntil.get(seat) ?? 0) > turn;
  const pairCooling = (a: number, b: number) => (pairUntil.get(pairKey(a, b)) ?? 0) > turn;
  function observe(input: FloorTurn) {
    if (input.seq <= latest) return;
    latest = input.seq;
    lastActivity = now();
    turn++;
    if (input.ai) {
      if (++chainDepth >= timing.breatheChainLimit) {
        chainDepth = 0;
        breatheUntil = now() + sampleSpeechTime(timing.breatheGapMs, random);
      }
    } else {
      breatheUntil = Math.min(breatheUntil, now() + 1500);
    }
    const { speaker, targets, addressed, seq, phase } = input;
    recent.push(input);
    if (recent.length > 6) recent.shift();
    if (token && (speaker === token.target || phase !== token.phase || turn - token.turn >= 2)) token = undefined;
    for (const target of targets) {
      if (speaker === target) continue;
      if (recent.slice(-4).filter(row => row.speaker !== target && row.targets.includes(target)).length >= 3) {
        targetUntil.set(target, turn + 3);
      }
      if (speaker === undefined) continue;
      const exchange = recent.filter(row => (row.speaker === speaker && row.targets.includes(target))
        || (row.speaker === target && row.targets.includes(speaker))).slice(-4);
      if (exchange.length === 4 && exchange.every((row, index) => !index || row.speaker !== exchange[index - 1]!.speaker)) {
        pairUntil.set(pairKey(speaker, target), turn + 4);
        pairSpeakersUntil.set(speaker, turn + 4);
        pairSpeakersUntil.set(target, turn + 4);
        token = undefined;
      }
    }
    if (addressed !== undefined && addressed !== speaker && (speaker === undefined || !pairCooling(speaker, addressed))) {
      token = { target: addressed, by: speaker, seq, phase, turn, expiresAt: now() + 18_000 };
    } else if (token && !input.ai && token.by === speaker) {
      // The router debounces human bursts under their final sequence.
      token.seq = seq;
    }
  }

  function priority() {
    if (token && now() >= token.expiresAt) token = undefined;
    return token;
  }

  function canSpeak(input: {
    seat: number; alive: boolean; fresh: boolean; unusedVote: boolean; aliveCount: number;
    spoke: boolean; directlyAddressed: boolean; from?: number; pushTarget?: number;
  }) {
    const { seat, from, directlyAddressed, pushTarget } = input;
    if (from !== undefined && pairCooling(seat, from)) return false;
    if (directlyAddressed) return true;
    if ((pairSpeakersUntil.get(seat) ?? 0) > turn) return false;
    if (pushTarget !== undefined && (cooling(pushTarget) || pairCooling(seat, pushTarget))) return false;
    if (from !== undefined && cooling(from) && !cooling(seat)) return false;
    if (input.alive) return true;
    return !input.spoke && (input.fresh || (input.unusedVote && input.aliveCount <= 5));
  }
  return {
    beginDay,
    observe,
    cooling,
    pairCooling,
    canSpeak,
    priority,
    clearPriority(seq: number) { if (token?.seq === seq) token = undefined; },
    breathing: () => now() < breatheUntil,
    quiet: () => now() - lastActivity >= timing.silenceWatchdogMs,
    watchdogFired() { lastActivity = now(); },
    angles: (seat: number) => recentAngles.get(seat),
    usedAngle(seat: number, angle: string) { recentAngles.set(seat, [...recentAngles.get(seat) ?? [], angle].slice(-2)); },
    recordClaim(seat: number, text: string, roles: ReadonlySet<string>) {
      if (/我退水|撤回身份/u.test(text)) claims.delete(seat);
      else if (roles.size === 1 && /我(?:这边|这把|这局)?(?:是|跳|认|报|拿到)/u.test(text)) claims.set(seat, [...roles][0]!);
    },
    claimedRole: (seat: number) => claims.get(seat),
    uniqueClaimant(roles: ReadonlySet<string>) {
      const matches = [...claims].filter(([, role]) => roles.has(role));
      return matches.length === 1 ? matches[0]![0] : undefined;
    },
    hint(seat: number) {
      const avoid = [...targetUntil.keys()].filter(target => target !== seat && cooling(target));
      const blocked = [...new Set(recent.flatMap(row => row.speaker && pairCooling(row.speaker, seat) ? [row.speaker] : []))];
      const targets = [...new Set([...avoid, ...blocked])];
      if (targets.length) return `刚才已集中讨论${targets.join('、')}号，别再追问他们，转向其他未核对的线索。`;
    },
  };
}
