import type { AnalysisActor, GameArchiveRepository, GameArchiveSummary, GameArchiveListQuery, GameArchiveCursor } from '@ticktale/accounts';
import type { AnalyticsGroup, AdminAnalytics, AnalyticsQuery, AnalyticsFilter } from '@ticktale/protocol';
import { dateRange, windowFor } from './mode-usage.js';

const day = 86_400_000;
const date = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);

type Game = GameArchiveSummary;
const admin = { kind: 'admin' } as const;
const stage = (g: Game) => {
  const d = g.deal?.depth;
  return !d ? 'unknown' : d.day >= 2 ? 'deep' : d.day ? 'first' : d.night ? 'night' : 'ready';
};
const activity = (g: Game) => {
  const bins = g.deal?.activity?.bins;
  const n = bins && Object.keys(bins).length;
  return n === undefined ? 'unknown' : n === 0 ? 'none' : n === 1 ? 'once' : 'multiple';
};
// 有正式结算时使用发牌至终局，其余仅量到最后一次有效动作。无动作时不能按当前时间或过期时间推算。
function elapsed(g: Game) {
  const end = g.status === 'finished' ? g.endedAt : g.deal?.activity?.lastAt;
  return g.startedAt === null || end == null || end < g.startedAt ? null : (end - g.startedAt) / 60_000;
}
const span = (minutes: number | null) => minutes === null ? 'unknown' : minutes < 5 ? 'short' : minutes < 15 ? 'brief'
  : minutes < 30 ? 'medium' : minutes < 60 ? 'long' : minutes < 120 ? 'extended' : 'marathon';
const identity = (g: Game) => g.deal?.guest?.identity ?? 'account';
const dealt = (g: Game) => !!g.deal && g.startedAt !== null && g.source !== 'result';
const milestones = {
  day: (g: Game) => (g.deal?.depth?.day ?? 0) > 0,
  deep: (g: Game) => (g.deal?.depth?.day ?? 0) >= 2,
  finalThree: (g: Game) => !!g.deal?.depth?.reachedThree,
  openThree: (g: Game) => g.status !== 'finished' && g.deal?.depth?.alive === 3,
  nominated: (g: Game) => (g.deal?.depth?.nominations ?? 0) > 0,
  settledLong: (g: Game) => g.status === 'finished' && (elapsed(g) ?? 0) >= 30,
  withVoice: (g: Game) => !!g.deal?.voiceMembers,
};
function matches(g: Game, f: AnalyticsFilter, roles?: Set<string>) {
  if (f.dealt !== undefined && f.dealt !== dealt(g)) return false;
  if (f.stage && !(f.stage in milestones ? milestones[f.stage as keyof typeof milestones](g) : stage(g) === f.stage)) return false;
  return (f.minDay === undefined || (g.deal?.depth?.day ?? -1) >= f.minDay)
    && (f.alive === undefined || g.deal?.depth?.alive === f.alive)
    && (f.seats === undefined || g.deal?.seatCount === f.seats)
    && (!f.span || f.span === span(elapsed(g))) && (!f.activity || f.activity === activity(g))
    && (!f.script || f.script === g.deal?.scriptName) && (!f.role || !!roles?.has(f.role));
}

async function actorsFor(repo: GameArchiveRepository, games: readonly Game[]) {
  const groups = new Map<string, AnalysisActor[]>();
  if (games.length) for (const actor of await repo.analysisActors(games.map(g => g.gameId))) {
    let group = groups.get(actor.gameId);
    if (!group) groups.set(actor.gameId, group = []);
    group.push(actor);
  }
  return groups;
}
const rolesOf = (actors: AnalysisActor[]) => new Set(actors.flatMap(a => a.kind === 'player' && a.role ? [a.role] : []));
async function* batches(repo: GameArchiveRepository, query: GameArchiveListQuery) {
  let after = query.after;
  do {
    const page = await repo.list(admin, { ...query, after, limit: 100 });
    yield page.items;
    after = page.nextCursor ?? undefined;
  } while (after);
}

export async function filteredGames(repo: GameArchiveRepository, query: GameArchiveListQuery, filters: AnalyticsFilter) {
  if (!Object.values(filters).some(v => v !== undefined)) return repo.list(admin, query);
  const items: Game[] = [];
  for await (const page of batches(repo, query)) {
    const groups = filters.role && await actorsFor(repo, page);
    for (const g of page) {
      if (!matches(g, filters, groups ? rolesOf(groups.get(g.gameId) ?? []) : undefined)) continue;
      if (items.length === query.limit) {
        const last = items.at(-1)!;
        const nextCursor: GameArchiveCursor = { at: last.startedAt ?? last.endedAt ?? 0, gameId: last.gameId };
        return { items, nextCursor };
      }
      items.push(g);
    }
  }
  return { items, nextCursor: null };
}

const counters = () => ({ total: 0, day: 0, deep: 0, openThree: 0, running: 0, interrupted: 0, finished: 0 });
function count(row: ReturnType<typeof counters>, g: Game) {
  row.total++;
  row[g.status]++;
  if (milestones.day(g)) row.day++;
  if (milestones.deep(g)) row.deep++;
  if (milestones.openThree(g)) row.openThree++;
}

function bucket() {
  const people = new Map<string, number>(), times: number[] = [];
  const row = { ...counters(), nominated: 0, finalThree: 0, settledLong: 0, voiceGames: 0, voiceMembers: 0 };
  return {
    people,
    add(g: Game, ids: Set<string>) {
      count(row, g);
      for (const field of ['nominated', 'finalThree', 'settledLong'] as const) {
        if (milestones[field](g)) row[field]++;
      }
      if (milestones.withVoice(g)) row.voiceGames++;
      row.voiceMembers += g.deal?.voiceMembers ?? 0;
      const minutes = elapsed(g);
      if (minutes !== null) times.push(minutes);
      for (const id of ids) people.set(id, (people.get(id) ?? 0) + 1);
    },
    summary() {
      times.sort((a,b) => a-b);
      const mid = times.length >> 1;
      const median = !times.length ? null : Math.round((times[mid]! + times[(times.length - 1) >> 1]!) / 2);
      return { ...row, people: people.size, measured: times.length, medianMinutes: median };
    },
  };
}
// 人员去重和时长只在两个时段各计算一次，避免为每个角色和剧本重复保留参与人集合。
function grouping(names: string[] = []) {
  const map = new Map(names.map(name => [name, { name, ...counters() }]));
  return {
    add(name: string, game: Game) {
      let group = map.get(name);
      if (!group) map.set(name, group = { name, ...counters() });
      count(group, game);
    },
    rows() { return [...map.values()]; },
  };
}

export async function analyzeGames(repo: GameArchiveRepository, q: AnalyticsQuery, now: number): Promise<AdminAnalytics> {
  const { from, until, length } = dateRange(q, now) ?? windowFor(now, 'week');
  const total = bucket(), previous = bucket();
  const days = grouping(Array.from({ length }, (_, i) => date(from + i * day)));
  const modes = grouping(['live-storytelling', 'room', 'simulation']), byIdentity = grouping(['guest', 'account', 'mixed']);
  const stages = grouping(['ready','night','first','deep','unknown']);
  const activities = grouping(['none','once','multiple','unknown']);
  const spans = grouping(['short','brief','medium','long','extended','marathon','unknown']);
  const seats = grouping(), scripts = grouping(), roles = grouping(), interruptions = grouping();
  const identities = { guest: 0, account: 0, mixed: 0 };
  let voicedSample = 0, noScript = 0;
  // 以北京时间同长度的前一段作对照，今天仅比较截至当前时刻的数据。
  const previousEnd = Math.min(until, now + 1) - length * day;
  const base = { limit: 100, from: from - length * day, until: Math.min(until, now + 1),
    identity: q.identity ?? 'all' as const, source: q.source };
  for await (const page of batches(repo, base)) {
    const games = page.filter(g => dealt(g) && (g.startedAt! >= from || g.startedAt! < previousEnd));
    const groups = await actorsFor(repo, games);
    for (const g of games) {
      const actors = groups.get(g.gameId) ?? [];
      const kind = identity(g);
      // 只统计正式进入对局的真人。旁观、AI、线下的虚拟座位不产生独立用户。
      const ids = new Set<string>();
      for (const a of actors) if (a.actorType === 'human' && a.accountId) {
        const guest = kind === 'guest' || a.accountId.startsWith('guest-');
        ids.add((guest ? 'g:' : 'a:') + a.accountId);
      }
      if (g.startedAt! < from) { previous.add(g, ids); continue; }
      total.add(g, ids);
      identities[kind]++;
      days.add(date(g.startedAt!), g);
      modes.add(g.source, g);
      byIdentity.add(kind, g);
      stages.add(stage(g), g);
      spans.add(span(elapsed(g)), g);
      activities.add(activity(g), g);
      seats.add(String(g.deal!.seatCount), g);
      if (g.deal!.scriptName) scripts.add(g.deal!.scriptName, g);
      else noScript++;
      if (g.status === 'interrupted') interruptions.add(g.interruptionReason ?? 'unknown', g);
      if (g.deal?.voiceMembers !== undefined) voicedSample++;
      for (const role of rolesOf(actors)) roles.add(role, g);
    }
  }
  const frequencies = [0,0,0,0];
  let guestPeople = 0;
  for (const [id, n] of total.people) {
    if (id.startsWith('g:')) guestPeople++;
    frequencies[n === 1 ? 0 : n <= 4 ? 1 : n <= 9 ? 2 : 3]!++;
  }
  const byCount = (a: AnalyticsGroup, b: AnalyticsGroup) => b.total - a.total || a.name.localeCompare(b.name);
  return { ...total.summary(), previous: previous.summary(), days: days.rows(), modes: modes.rows(), byIdentity: byIdentity.rows(),
    identities, stages: stages.rows(), spans: spans.rows(), activities: activities.rows(), frequencies,
    guestPeople, accountPeople: total.people.size - guestPeople, voicedSample, noScript,
    seats: seats.rows().sort((a,b) => Number(a.name)-Number(b.name)), scripts: scripts.rows().sort(byCount),
    roles: roles.rows().sort(byCount), interruptions: interruptions.rows().sort(byCount),
    fromDate: date(from), toDate: date(until - 1), computedAt: now };
}
