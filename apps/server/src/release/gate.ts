import { readFileSync, statSync } from 'node:fs';
import { RoomError } from '@ticktale/room';

type Scope = 'ordinary' | 'legacy' | 'simulator';
type LegacyOperation = 'read' | 'create' | 'operate';
interface Build { revision: string; sharedRoomEntry: boolean; serverSha256: string; webSha256: string; knowledgeSha256: string; presetsSha256: string }
function digest(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f\d]{64}$/u.test(value)) throw new Error('发布哈希不完整');
  return value;
}
function buildInfo(file: string | URL) {
  let raw: string;
  try { raw = readFileSync(file, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  const data: Partial<Build> = JSON.parse(raw);
  if (typeof data?.sharedRoomEntry !== 'boolean' || typeof data.revision !== 'string' || !/^[a-f\d]{40}$/u.test(data.revision))
    throw new Error('发布标识不完整');
  return Object.freeze({ revision: data.revision, sharedRoomEntry: data.sharedRoomEntry, serverSha256: digest(data.serverSha256), webSha256: digest(data.webSha256), knowledgeSha256: digest(data.knowledgeSha256), presetsSha256: digest(data.presetsSha256) });
}

function markerExists(path: string | URL) {
  try { statSync(path); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}
export function createReleaseGate(options: { now: () => number; marker?: string | URL; verification?: string | URL; stamp?: string | URL }) {
  const marker = options.marker ?? new URL('../../../../.data/.release-drain', import.meta.url);
  const verification = options.verification ?? new URL('../../../../.data/.release-verify', import.meta.url);
  let awaitingCommit = markerExists(verification);
  const build = buildInfo(options.stamp ?? new URL('../../release.json', import.meta.url));
  const processStartedAt = options.now();
  const active: Record<Scope, Set<string>> = { ordinary: new Set(), legacy: new Set(), simulator: new Set() };
  const legacyRequests = { read: 0, create: 0, operate: 0 };
  let lastLegacyRequestAt: number | null = null;
  let legacyHandles = 0;
  const draining = () => markerExists(marker);
  // A verifying boot has no authenticated sockets. Once committed, ordinary requests do no filesystem I/O.
  const verifying = () => awaitingCommit && (awaitingCommit = markerExists(verification));
  return {
    draining, verifying,
    games(scope: Scope) {
      return {
        start(gameId: string) {
          if (active[scope].has(gameId)) return;
          if (draining()) throw new RoomError('game-busy', '维护排空中，暂时无法开新局');
          active[scope].add(gameId);
        },
        stop(gameId: string) { active[scope].delete(gameId); },
      };
    },
    legacyHandle() {
      legacyHandles++;
      let open = true;
      return () => { if (open) { legacyHandles--; open = false; } };
    },
    noteLegacy(operation: LegacyOperation) { legacyRequests[operation]++; lastLegacyRequestAt = options.now(); },
    status() {
      const paused = draining();
      return { schema: 1, processStartedAt, build, verifying: verifying(), draining: paused, drained: paused && !active.ordinary.size && !active.legacy.size && !active.simulator.size,
        active: { ordinary: active.ordinary.size, legacy: active.legacy.size, simulator: active.simulator.size }, legacyHandles,
        legacyRequests: { ...legacyRequests }, lastLegacyRequestAt };
    },
  };
}
export type ReleaseGate = ReturnType<typeof createReleaseGate>;
