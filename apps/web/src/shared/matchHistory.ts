export interface DemoMatchRecord {
  id: string;
  time: number;
  script: string;
  playerCount: number;
  duration: number;
  role: string;
  faction: 'good' | 'evil';
  result: 'win' | 'loss' | 'aborted';
  seats?: { seat: number; name: string; role: string; faction: 'good' | 'evil'; alive: boolean }[];
  events?: { phase: string; text: string }[];
}

function archiveKey(userId: string) { return `ticktale.matches.v1:${userId}`; }

function cleanRecord(value: unknown): DemoMatchRecord | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<DemoMatchRecord>;
  if (typeof record.id !== 'string' || typeof record.script !== 'string' || typeof record.role !== 'string'
    || typeof record.time !== 'number' || !Number.isFinite(record.time)
    || typeof record.playerCount !== 'number' || !Number.isInteger(record.playerCount)
    || typeof record.duration !== 'number' || !Number.isFinite(record.duration)
    || !['good', 'evil'].includes(record.faction ?? '') || !['win', 'loss', 'aborted'].includes(record.result ?? '')) return null;
  return {
    id: record.id, time: record.time, script: record.script, role: record.role,
    playerCount: record.playerCount, duration: record.duration,
    faction: record.faction as DemoMatchRecord['faction'], result: record.result as DemoMatchRecord['result'],
    ...(Array.isArray(record.seats) ? { seats: record.seats.filter(seat => seat && Number.isInteger(seat.seat)
      && typeof seat.name === 'string' && typeof seat.role === 'string'
      && ['good', 'evil'].includes(seat.faction) && typeof seat.alive === 'boolean')
      .map(seat => ({ seat: seat.seat, name: seat.name, role: seat.role, faction: seat.faction, alive: seat.alive })) } : {}),
    ...(Array.isArray(record.events) ? { events: record.events.filter(event => event && typeof event.phase === 'string' && typeof event.text === 'string')
      .map(event => ({ phase: event.phase, text: event.text })) } : {}),
  };
}

export function readDemoMatches(userId: string): DemoMatchRecord[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(archiveKey(userId)) ?? '[]');
    return Array.isArray(parsed) ? parsed.map(cleanRecord).filter((record): record is DemoMatchRecord => record !== null).sort((a, b) => b.time - a.time) : [];
  } catch { return []; }
}

export function recordDemoMatch(userId: string, record: DemoMatchRecord): void {
  const clean = cleanRecord(record);
  if (!clean) return;
  try {
    const existing = readDemoMatches(userId).filter(item => item.id !== clean.id);
    sessionStorage.setItem(archiveKey(userId), JSON.stringify([clean, ...existing]));
  } catch { /* A demo can still finish when the browser disables storage. */ }
}
