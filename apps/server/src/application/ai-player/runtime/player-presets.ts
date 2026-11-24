import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { KNOWLEDGE_VERSION } from '@ticktale/characters/knowledge/brief';
import type { PlayerContext, PlayerSpeechOpportunity, SpeechTimeRange } from '@ticktale/llm';

const conditions = ['wording_in_question', 'challenged', 'private_reply', 'under_nomination'] as const;
type Condition = typeof conditions[number];
function isCondition(value: unknown): value is Condition { return conditions.some(condition => condition === value); }
interface Style {
  readonly id: string;
  readonly default: string;
  readonly when: Partial<Record<Condition, string>>;
  readonly examples: readonly { readonly when?: Condition; readonly text: string }[];
}
const heading = '口吻示例（只借表达方式，按本局实际内容作答，无需照抄）：';

function record(value: unknown, path: string, fields?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(path + ' 必须为对象');
  if (fields && Object.keys(value).some(key => !fields.includes(key))) throw new Error(path + ' 含有未知字段');
  return value as Record<string, unknown>;
}
function line(value: unknown, path: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || [...value].length > max ||
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) throw new Error(path + ' 应为长度范围内的单行可见文本');
  return value;
}
function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value)) throw new Error(path + ' ID 无效');
  return value;
}
function freeze<T extends object>(value: T): T {
  for (const item of Object.values(value)) if (item && typeof item === 'object') freeze(item);
  return Object.freeze(value);
}

export function parsePlayerStyle(value: unknown): Style {
  const row = record(value, 'style', ['id', 'default', 'when', 'examples']);
  const clauses = record(row.when === undefined ? {} : row.when, 'style.when', conditions);
  const when: Style['when'] = {};
  for (const condition of conditions) if (clauses[condition] !== undefined) when[condition] = line(clauses[condition], 'style.when.' + condition, 120);
  const entries = row.examples === undefined ? [] : row.examples;
  if (!Array.isArray(entries) || entries.length > 2) throw new Error('style.examples 只接受 0–2 句');
  const examples = entries.map((entry, index): Style['examples'][number] => {
    const path = 'style.examples[' + index + ']';
    const example = record(entry, path, ['text', 'when']);
    if (example.when !== undefined && !isCondition(example.when)) throw new Error(path + '.when 不支持');
    return { ...(example.when === undefined ? {} : { when: example.when }), text: line(example.text, path + '.text', 40) };
  });
  return freeze({ id: id(row.id, 'style'), default: line(row.default, 'style.default', 160), when, examples });
}

/** Choose examples once and only drop entire examples, the situational line, then the default. */
export function renderPlayerStyle(style: Style, condition?: Condition, maxChars = 600): string | undefined {
  const matching = style.examples.filter(example => example.when === undefined || example.when === condition)
    .sort((a, b) => Number(b.when !== undefined) - Number(a.when !== undefined));
  const lines = [style.default];
  if (condition && style.when[condition]) lines.push(style.when[condition]!);
  const quoted = matching.map(example => '“' + example.text + '”');
  while (quoted.length) {
    const text = [...lines, heading, ...quoted].join('\n');
    if (text.length <= maxChars) return text;
    quoted.pop();
  }
  while (lines.length) {
    const text = lines.join('\n');
    if (text.length <= maxChars) return text;
    lines.pop();
  }
}

export function speechStyleForOpportunity(style: Style, context: PlayerContext, task: PlayerSpeechOpportunity) {
  const peer = task.kind === 'reply' ? task.peerId : task.kind === 'direct' && task.peerIds.length === 1 ? task.peerIds[0] : undefined;
  const current = context.chat?.findLast(row => row.gameId === context.gameId && row.day === context.day && row.phase === context.phase &&
    (task.kind === 'public' ? row.recipientId === undefined : peer !== undefined &&
      ((row.senderId === peer && row.recipientId === context.playerId) || (row.senderId === context.playerId && row.recipientId === peer))));
  const wording = current && current.senderId !== context.playerId && /原话|哪一句|哪句话|哪个词|具体措辞|用词/u.test(current.body);
  if (wording) return renderPlayerStyle(style, 'wording_in_question');
  if (task.id.startsWith('defense:')) return renderPlayerStyle(style, 'under_nomination');
  if (current && current.senderId !== context.playerId && /你.{0,8}(?:矛盾|前后不一|改口)|质疑你/u.test(current.body))
    return renderPlayerStyle(style, 'challenged');
  return renderPlayerStyle(style, task.kind === 'reply' ? 'private_reply' : undefined);
}

export function parsePlayerStrategy(value: unknown) {
  const row = record(value, 'strategy', ['id', 'preferences']);
  const weights = record(row.preferences, 'strategy.preferences', ['shareEarly', 'verifyFirst']);
  function weight(key: string) {
    const v = weights[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new Error('strategy.preferences.' + key + ' 超出 0–1 范围');
    return v;
  }
  return freeze({ id: id(row.id, 'strategy'), preferences: { shareEarly: weight('shareEarly'), verifyFirst: weight('verifyFirst') } });
}

export function parsePlayerTiming(value: unknown) {
  const fields = ['publicGapMs', 'publicCooldownMs', 'directCooldownMs', 'bubbleGapMs', 'ambientGapMs', 'humanPauseMs'] as const;
  const row = record(value, 'timing', ['id', ...fields]);
  function ms(v: unknown, field: string, upper: number) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > upper) throw new Error('timing.' + field + ' 超出毫秒范围');
    return v;
  }
  function range(key: typeof fields[number], upper: number): SpeechTimeRange {
    const v = row[key];
    if (!Array.isArray(v) || v.length !== 2) throw new Error('timing.' + key + ' 缺少最小/最大值');
    const min = ms(v[0], key, upper), max = ms(v[1], key, upper);
    if (min > max) throw new Error('timing.' + key + ' 最小值超过最大值');
    return [min, max];
  }
  return freeze({ id: id(row.id, 'timing'), publicGapMs: range('publicGapMs', 120000), publicCooldownMs: range('publicCooldownMs', 300000),
    directCooldownMs: range('directCooldownMs', 120000), bubbleGapMs: range('bubbleGapMs', 30000),
    ambientGapMs: range('ambientGapMs', 600000), humanPauseMs: ms(row.humanPauseMs, 'humanPauseMs', 30000) });
}

function hash(data: unknown) { return createHash('sha256').update(JSON.stringify(data)).digest('hex'); }
export function loadPlayerPresets(options: { read?: (url: URL) => string; manifest?: URL; knowledgeVersion?: string } = {}) {
  const url = options.manifest ?? new URL('../presets/manifest.json', import.meta.url);
  const read = options.read ?? ((file: URL) => readFileSync(file, 'utf8'));
  const manifest = record(JSON.parse(read(url)), 'manifest', ['version', 'knowledgeVersion', 'defaults', 'timing', 'strategy', 'styles']);
  const version = line(manifest.version, 'manifest.version', 100), knowledgeVersion = line(manifest.knowledgeVersion, 'manifest.knowledgeVersion', 100);
  if (knowledgeVersion !== (options.knowledgeVersion ?? KNOWLEDGE_VERSION)) throw new Error('预设与角色资料版本不相容');
  const defaults = record(manifest.defaults, 'manifest.defaults', ['timing', 'strategy', 'styles']);
  function load<T extends { id: string }>(kind: string, parse: (value: unknown) => T) {
    const entries = record(manifest[kind], 'manifest.' + kind);
    const resources = new Map<string, T>();
    for (const [key, checksum] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))) {
      const filename = kind + '/' + id(key, kind) + '.json';
      const value: unknown = JSON.parse(read(new URL(filename, url)));
      if (hash(value) !== checksum) throw new Error(filename + ' 哈希不符');
      try {
        const item = parse(value);
        if (item.id !== key) throw new Error('ID 不符');
        resources.set(key, item);
      } catch (error) { throw new Error(filename + ' ' + (error instanceof Error ? error.message : '无效')); }
    }
    if (!resources.has(id(defaults[kind], 'manifest.defaults.' + kind))) throw new Error(kind + ' 缺少默认预设');
    return resources;
  }
  const styles = load('styles', parsePlayerStyle), strategies = load('strategy', parsePlayerStrategy), timings = load('timing', parsePlayerTiming);
  const checksum = hash(manifest);
  return {
    forGame(gameId: string, memberIds: readonly string[]) {
      function pick<T>(pool: ReadonlyMap<string, T>, kind: string, memberId: string): T {
        const seed = hash([gameId, kind, memberId]);
        return [...pool.values()][Number.parseInt(seed.slice(0, 8), 16) % pool.size]!;
      }
      const members = new Map(memberIds.map(memberId => {
        const strategy = pick(strategies, 'strategy', memberId), style = pick(styles, 'style', memberId);
        return [memberId, Object.freeze({ style, styleId: style.id, strategyId: strategy.id, preferences: strategy.preferences })] as const;
      }));
      return Object.freeze({ gameId, version, knowledgeVersion, hash: checksum, timing: timings.get(defaults.timing as string)!,
        seat(memberId: string) { const binding = members.get(memberId); if (!binding) throw new Error('座位未绑定到本局预设'); return binding; } });
    },
  };
}
export type FrozenPlayerPresets = ReturnType<ReturnType<typeof loadPlayerPresets>['forGame']>;
