import { maxSpeechBubbles, maxSpeechCodePoints, parseSpeechAnswer, visibleSpeechPattern } from './chat.js';
import { parseTurnOutput } from './contract.js';
import { parseDecisionAnswer } from './decision.js';
import { parseStatePatch } from './state.js';
import type {
  PlayerActionAnswer, PlayerState, PlayerStatePatch, PlayerTask, SpeechAnswer, StateScope, TurnOutput,
} from './types.js';
import { array, object, text } from './validation.js';

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  if (value === null || typeof value !== 'object') return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Scan actual JSON paths; text containing the word answer is never an answer. */
function inspectJson(source: string): { missingClosers: number; completeAnswer: boolean } {
  let offset = 0;
  let missingClosers = 0;
  let completeAnswer = false;
  let incompleteAnswer = false;
  const answerPath = (path: readonly string[]) => (path.length === 1 && path[0] === 'answer')
    || (path.length === 2 && path[0] === 'update' && path[1] === 'answer');
  const answerSubtree = (path: readonly string[]) => path[0] === 'answer'
    || (path[0] === 'update' && path[1] === 'answer');
  const incompleteObject = (path: readonly string[]) => {
    missingClosers++;
    if (answerPath(path)) incompleteAnswer = true;
  };
  const fail = (): never => { throw new SyntaxError('JSON 结构无法安全恢复'); };
  const whitespace = () => { while (/[\x20\t\r\n]/.test(source[offset] ?? '') && offset < source.length) offset++; };
  const string = (): string => {
    const start = offset++;
    while (offset < source.length) {
      const char = source[offset++];
      if (char === '\\') { offset++; continue; }
      if (char === '"') return JSON.parse(source.slice(start, offset)) as string;
    }
    return fail();
  };
  const value = (path: readonly string[], depth: number): void => {
    if (depth > 64) fail();
    whitespace();
    const start = offset;
    const char = source[offset];
    if (char === '{') {
      offset++;
      whitespace();
      const seen = new Set<string>();
      let canClose = true;
      while (source[offset] !== '}') {
        if (offset === source.length && canClose) { incompleteObject(path); return; }
        if (source[offset] !== '"') fail();
        const key = string();
        // Do not let JSON.parse choose between duplicate answers or answer fields.
        // Keys are decoded before comparison, including escaped spellings.
        if ((path.length === 0 && (key === 'answer' || key === 'update'))
          || (path.length === 1 && path[0] === 'update' && key === 'answer') || answerSubtree(path)) {
          if (seen.has(key)) fail();
          seen.add(key);
        }
        whitespace();
        if (source[offset++] !== ':') fail();
        value([...path, key], depth + 1);
        whitespace();
        canClose = true;
        if (offset === source.length) { incompleteObject(path); return; }
        if (source[offset] === '}') break;
        if (source[offset++] !== ',') fail();
        whitespace();
        canClose = false;
      }
      if (!canClose) fail();
      offset++;
      if (answerPath(path)) {
        object(JSON.parse(source.slice(start, offset)) as unknown);
        completeAnswer = true;
      }
      return;
    }
    if (char === '[') {
      offset++;
      whitespace();
      if (source[offset] === ']') { offset++; return; }
      while (offset < source.length) {
        value([...path, '[]'], depth + 1);
        whitespace();
        if (source[offset] === ']') { offset++; return; }
        if (source[offset++] !== ',') fail();
        whitespace();
      }
      return fail();
    }
    if (char === '"') { string(); return; }
    while (offset < source.length && !/[\x20\t\r\n,\]}]/.test(source[offset]!)) offset++;
    if (offset === start) fail();
    const scalar: unknown = JSON.parse(source.slice(start, offset));
    if (scalar !== null && typeof scalar !== 'boolean' && typeof scalar !== 'number') fail();
  };
  value([], 0);
  whitespace();
  if (offset !== source.length) fail();
  return { missingClosers, completeAnswer: completeAnswer && !incompleteAnswer };
}

export function decodePlayerResponse(raw: string): { value: unknown; fixes: readonly string[] } {
  let originalError: unknown;
  try {
    const value: unknown = JSON.parse(raw);
    inspectJson(raw);
    return { value, fixes: [] };
  } catch (error) { originalError = error; }

  let source = raw.trim();
  const fixes: string[] = source === raw ? [] : ['json.trim'];
  const fence = /^```(?:json)?[\t ]*\r?\n([\s\S]*?)\r?\n```$/i.exec(source);
  if (fence !== null) { source = fence[1]!; fixes.push('json.strip_markdown_fence'); }
  try {
    const scan = inspectJson(source);
    if (scan.missingClosers === 0) return { value: JSON.parse(source) as unknown, fixes };
    if (!scan.completeAnswer) throw originalError;
    const value: unknown = JSON.parse(source + '}'.repeat(scan.missingClosers));
    object(value);
    fixes.push('json.close_objects');
    return { value, fixes };
  } catch { throw originalError; }
}

function pick(row: Row, allowed: readonly string[], location: string, fixes: Set<string>): Row {
  if (Reflect.ownKeys(row).some(key => typeof key !== 'string' || !allowed.includes(key))) fixes.add(`${location}.extra_fields`);
  return Object.fromEntries(allowed.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
}

function normalizeSpeechBubble(value: unknown): string {
  return text(value).normalize('NFC').replace(/\r\n|[\r\n\t]/g, ' ').trim();
}

function limitSpeechBubbles(bubbles: string[], maxBubbles: number, fixes: Set<string>): string[] {
  // Let the parser reject invalid bubbles before a limit could hide them.
  if (!bubbles.every(bubble => visibleSpeechPattern.test(bubble))) return bubbles;
  if (bubbles.length > maxBubbles) {
    const lastBubble = maxBubbles - 1;
    bubbles = [...bubbles.slice(0, lastBubble), bubbles.slice(lastBubble).join(' ')];
    fixes.add('answer.say.merged');
  }
  return bubbles.map(bubble => {
    const codePoints = [...bubble];
    if (codePoints.length <= maxSpeechCodePoints) return bubble;
    fixes.add('answer.say.truncated');
    const prefix = codePoints.slice(0, maxSpeechCodePoints);
    const sentenceEnd = prefix.findLastIndex(point => /[。！？.!?；;]/u.test(point));
    return (sentenceEnd === -1 ? prefix : prefix.slice(0, sentenceEnd + 1)).join('').trimEnd();
  });
}

function recoverAnswer(value: unknown, task: PlayerTask, scope: StateScope, fixes: Set<string>): SpeechAnswer | PlayerActionAnswer {
  const row = object(value);
  if (task.kind === 'speech') {
    if (Object.hasOwn(row, 'silent')) {
      if (Object.hasOwn(row, 'say')) throw new Error('silent 与 say 不可同时提供');
      return parseSpeechAnswer(pick(row, ['silent'], 'answer', fixes));
    }
    const answer = pick(row, ['say', 'mentions'], 'answer', fixes);
    const bubbles = Array.isArray(answer.say) ? array(answer.say, bubble => {
      const normalized = normalizeSpeechBubble(bubble);
      if (normalized !== bubble) fixes.add('answer.say');
      return normalized;
    }) : undefined;
    const maxBubbles = scope.maxBubbles ?? maxSpeechBubbles;
    const say = bubbles === undefined ? answer.say : limitSpeechBubbles(bubbles, maxBubbles, fixes);
    const options = { maxBubbles, mentionSeats: task.channel === 'public' ? scope.seats : undefined };
    const withoutMentions = parseSpeechAnswer({ say }, options);
    if (!Object.hasOwn(answer, 'mentions')) return withoutMentions;
    try { return parseSpeechAnswer({ say, mentions: answer.mentions }, options); }
    catch { fixes.add('answer.mentions'); return withoutMentions; }
  }

  if (Object.hasOwn(row, 'silent')) throw new Error('行动不可使用 silent');
  const fields = {
    choosePlayers: ['seats'], chooseRole: ['roleId'], chooseAlignment: ['alignment'], nominate: ['targetSeat', 'motive'],
    vote: ['raised', 'useDeadVote', 'votes'], ability: ['optionId'], teamGuess: ['guesses'], confirm: [],
  } as const;
  const allowed = row.kind === 'skip' ? ['kind'] : ['kind', ...fields[task.kind]];
  return parseDecisionAnswer(pick(row, allowed, 'answer', fixes), task);
}

/** State is ancillary: validate each independent field with the existing parser. */
function recoverPatch(value: unknown, state: PlayerState, scope: StateScope, fixes: Set<string>, allowMemory: boolean): PlayerStatePatch {
  if (!isRow(value)) { fixes.add('update'); return {}; }
  const row = pick(value, ['memory', 'strategy'], 'update', fixes);
  const result: Row = {};
  const validate = (patch: Row, path: string): PlayerStatePatch | undefined => {
    try { return parseStatePatch(patch, state, scope); }
    catch { fixes.add(path); return undefined; }
  };
  const section = (key: string, allowed: readonly string[]): Row | undefined => {
    if (!Object.hasOwn(row, key)) return undefined;
    if (!isRow(row[key])) { fixes.add(`update.${key}`); return undefined; }
    return pick(row[key], allowed, `update.${key}`, fixes);
  };

  if (!allowMemory && Object.hasOwn(row, 'memory')) fixes.add('update.memory');
  const memory = allowMemory ? section('memory', ['thesis', 'reads']) : undefined;
  if (memory !== undefined) {
    const accepted: Row = {};
    if (Object.hasOwn(memory, 'thesis')) {
      const patch = validate({ memory: { thesis: memory.thesis } }, 'update.memory.thesis');
      if (patch?.memory?.thesis !== undefined) accepted.thesis = patch.memory.thesis;
    }
    if (Object.hasOwn(memory, 'reads')) {
      if (!isRow(memory.reads)) fixes.add('update.memory.reads');
      else {
        const reads: Row = {};
        for (const [seatKey, entry] of Object.entries(memory.reads)) {
          const patch = validate({ memory: { reads: { [seatKey]: entry } } }, `update.memory.reads.${seatKey}`);
          if (patch?.memory?.reads !== undefined && Object.hasOwn(patch.memory.reads, seatKey)) {
            reads[seatKey] = patch.memory.reads[seatKey];
          }
        }
        if (Object.keys(reads).length > 0) accepted.reads = reads;
      }
    }
    if (Object.keys(accepted).length > 0) result.memory = accepted;
  }

  const strategy = section('strategy', ['bluff', 'stance', 'disclose', 'push', 'whisperIntent', 'note']);
  if (strategy !== undefined) {
    const accepted: Row = {};
    for (const key of ['bluff', 'stance', 'disclose', 'push', 'whisperIntent', 'note'] as const) {
      if (!Object.hasOwn(strategy, key)) continue;
      let candidate = strategy[key];
      if (key === 'bluff' && isRow(candidate)) {
        candidate = pick(candidate, ['roleId', 'why', 'stage', 'reading', 'exit'], 'update.strategy.bluff', fixes);
        const bluff = candidate as Row;
        if (isRow(bluff.exit)) bluff.exit = pick(bluff.exit, ['when', 'line', 'how'], 'update.strategy.bluff.exit', fixes);
      }
      if (key === 'push' && isRow(candidate)) candidate = pick(candidate, ['target', 'day', 'reason'], 'update.strategy.push', fixes);
      if (key === 'whisperIntent' && isRow(candidate)) candidate = pick(candidate, ['target', 'topic', 'day'], 'update.strategy.whisperIntent', fixes);
      const patch = validate({ strategy: { [key]: candidate } }, `update.strategy.${key}`);
      if (patch?.strategy !== undefined) Object.assign(accepted, patch.strategy);
    }
    if (Object.keys(accepted).length > 0) result.strategy = accepted;
  }

  return parseStatePatch(result, state, scope);
}

export function recoverTurnOutput(
  value: unknown, task: PlayerTask, state: PlayerState, scope: StateScope,
): { output: TurnOutput<SpeechAnswer | PlayerActionAnswer>; fixes: readonly string[] } {
  try { return { output: parseTurnOutput(value, task, state, scope), fixes: [] }; }
  catch { /* The strict contract stays the fast path and the final gate. */ }
  const row = object(value);
  for (const key of ['gameId', 'playerId', 'requestId', 'requestTask', 'deadlineAt', 'signal']) {
    if (Object.hasOwn(row, key)) throw new Error('模型回复不可提供宿主绑定字段');
  }
  const fixes = new Set<string>();
  pick(row, ['update', 'answer'], 'envelope', fixes);
  const nestedRow = isRow(row.update) && Object.hasOwn(row.update, 'answer') ? row.update : undefined;
  const hasAnswer = Object.hasOwn(row, 'answer');
  if (!hasAnswer && nestedRow === undefined) throw new Error('缺少 answer');
  if (hasAnswer && nestedRow !== undefined && task.kind === 'speech') {
    const rootSay = object(row.answer).say;
    const nestedSay = object(nestedRow.answer).say;
    // Check the original normalized bubbles before merging or cutting either answer.
    if (Array.isArray(rootSay) && Array.isArray(nestedSay)
      && JSON.stringify(array(rootSay, normalizeSpeechBubble)) !== JSON.stringify(array(nestedSay, normalizeSpeechBubble))) {
      throw new Error('answer 存在歧义');
    }
  }
  const answer = recoverAnswer(hasAnswer ? row.answer : nestedRow?.answer, task, scope, fixes);
  if (nestedRow !== undefined) {
    const nestedAnswer = recoverAnswer(nestedRow.answer, task, scope, fixes);
    if (hasAnswer && JSON.stringify(answer) !== JSON.stringify(nestedAnswer)) throw new Error('answer 存在歧义');
    fixes.add(hasAnswer ? 'answer.duplicate_location' : 'answer.from_update');
  }
  const update = recoverPatch(row.update, state, scope, fixes, task.kind === 'speech');
  return { output: parseTurnOutput({ update, answer }, task, state, scope), fixes: [...fixes] };
}
