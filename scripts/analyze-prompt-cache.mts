import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { decodePlayerResponse, recoverTurnOutput } from '../packages/llm/src/player/recovery.js';
import { createInitialPlayerState } from '../packages/llm/src/player/state.js';
import type { PlayerState, PlayerTask } from '../packages/llm/src/player/types.js';

// Input is a local export of llm_request_records, never a credentials export.
const { values } = parseArgs({ options: {
  input: { type: 'string' }, output: { type: 'string' }, live: { type: 'boolean', default: false },
  'per-task': { type: 'string', default: '6' },
} });
if (!values.input || !values.output) throw Error('需要 --input 历史请求 JSON 和 --output 报告 JSON');
const perTask = Number(values['per-task']);
if (!Number.isSafeInteger(perTask) || perTask < 1) throw Error('--per-task 必须为正整数');
type Message = { role: string; content: string };
type Row = {
  attempt_id: string; game_id?: string; actor_id: string; actor_kind: string; task: string; kind: string; started_at: number;
  usage?: { inputTokens?: number; cachedInputTokens?: number }; parse_status: string;
  request_body: { model: string; messages: Message[]; [key: string]: unknown };
};
type Input = {
  day: number; self: { seat: number }; board: { seat: number }[]; task: PlayerTask;
  strategy?: Partial<PlayerState['strategy']>; persona?: { maxBubbles: 1 | 2 };
  publicLedger: unknown; publicChat?: { day: number; phase: string; entries: unknown[] }[];
};
// Large role-guess tasks use a Cartesian product on the wire. Expand it only
// for the local answer parser, leaving the messages used for replay untouched.
function validationTask(task: PlayerTask): PlayerTask {
  if (task.kind !== 'ability') return task;
  if (Array.isArray(task.options)) {
    if (!Array.isArray(task.options[0])) return task;
    const options = task.options as unknown as [string, string, number[]][];
    return { ...task, options: options.map(([id, description, targetSeats]) => ({ id, description, targetSeats })) };
  }
  const { seats, roles } = task.options as unknown as { seats: number[]; roles: number[] };
  return { ...task, options: seats.flatMap(seat => roles.map(role => ({
    id: 'g' + seat + 'r' + role, description: seat + '号·R' + role, targetSeats: [seat],
  }))) };
}
const rows: Row[] = JSON.parse(await readFile(values.input, 'utf8'));
const prepared = rows.filter(row => row.actor_kind === 'player')
  .sort((a, b) => a.started_at - b.started_at || a.attempt_id.localeCompare(b.attempt_id))
  .map(row => {
    const messages = row.request_body.messages;
    const [system, user] = messages;
    if (system?.role !== 'system' || user?.role !== 'user') throw Error('缺少玩家 system 或 user 消息');
    const input = JSON.parse(user.content) as Input;
    if (!input.self?.seat || !input.publicLedger || !Array.isArray(input.board) || !input.task?.kind) {
      throw Error('需要 ticktale-ai-player 结构化请求记录');
    }
    const text = messages.map(message => '<' + message.role + '>\n' + message.content + '\n').join('');
    return { row, messages, input, text, systemEnd: ('<system>\n' + system.content + '\n<user>\n').length };
  });

function prefix(a: string, b: string) {
  let index = 0;
  while (index < Math.min(a.length, b.length) && a[index] === b[index]) index++;
  return index;
}

// The longest shared prefix must occur at one of the two sorted neighbors.
function pooledOverlap(ordered: string[], text: string) {
  let lo = 0, hi = ordered.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (ordered[mid]! < text) lo = mid + 1;
    else hi = mid;
  }
  const shared = Math.max(prefix(ordered[lo - 1] ?? '', text), prefix(ordered[lo] ?? '', text));
  if (ordered[lo] !== text) ordered.splice(lo, 0, text);
  return shared;
}

function overlap(pooled: boolean) {
  const models = new Map<string, string[]>();
  const previous = new Map<string, string>();
  let totalChars = 0, sharedChars = 0;
  const byTask: Record<string, { requests: number; totalChars: number; sharedChars: number }> = Object.create(null);
  const prefixEnds: Record<string, number> = {};
  for (const { row, text, input, systemEnd } of prepared) {
    const model = row.request_body.model;
    const ordered = models.get(model) ?? [];
    const actor = JSON.stringify([model, row.actor_id]);
    const shared = pooled ? pooledOverlap(ordered, text) : prefix(previous.get(actor) ?? '', text);
    models.set(model, ordered);
    previous.set(actor, text);
    totalChars += text.length; sharedChars += shared;
    const task = byTask[row.task] ??= { requests: 0, totalChars: 0, sharedChars: 0 };
    task.requests++; task.totalChars += text.length; task.sharedChars += shared;
    const ledgerEnd = systemEnd + JSON.stringify({ publicLedger: input.publicLedger }).length - 1;
    const chatEnd = input.publicChat ? ledgerEnd + ',"publicChat":'.length + JSON.stringify(input.publicChat).length : ledgerEnd;
    const section = shared < systemEnd ? 'system/cold' : shared < ledgerEnd ? 'publicLedger'
      : shared < chatEnd ? 'publicChat' : 'personalContext';
    prefixEnds[section] = (prefixEnds[section] ?? 0) + 1;
  }
  return { requests: prepared.length, totalChars, sharedChars, ratio: totalChars ? sharedChars / totalChars : null,
    prefixEnds, byTask: Object.fromEntries(Object.entries(byTask).map(([task, row]) =>
      [task, { ...row, ratio: row.sharedChars / row.totalChars }])) };
}
function diagnosePublicHistory() {
  const previous = new Map<string, string[]>();
  const ledgers = new Map<string, string>();
  let nonAppendOnly = 0, changedLedger = 0;
  const examples: { seat: number; day: number; firstChangedEntry: number; previousLength: number; nextLength: number }[] = [];
  for (const { row, input } of prepared) {
    const key = JSON.stringify([row.game_id, row.actor_id, input.day]);
    const ledger = JSON.stringify(input.publicLedger);
    if (ledgers.has(key) && ledgers.get(key) !== ledger) changedLedger++;
    ledgers.set(key, ledger);
    // Vote and ability prompts intentionally omit the chat block.
    if (!input.publicChat) continue;
    const entries = input.publicChat.flatMap(group => group.entries.map(entry => JSON.stringify([group.day, group.phase, entry])));
    const last = previous.get(key);
    if (last) {
      let index = 0;
      while (index < last.length && last[index] === entries[index]) index++;
      if (index < last.length) {
        nonAppendOnly++;
        if (examples.length < 5) examples.push({ seat: input.self.seat, day: input.day, firstChangedEntry: index,
          previousLength: last.length, nextLength: entries.length });
      }
    }
    previous.set(key, entries);
  }
  return { nonAppendOnly, changedLedger, examples };
}

type UsageRow = { task: string; inputTokens?: number; cachedInputTokens?: number; parseStatus?: string };
function usageSummary(records: UsageRow[]) {
  const summarize = (records: UsageRow[]) => {
    const reported = records.filter(row => row.inputTokens !== undefined && row.cachedInputTokens !== undefined);
    const inputTokens = reported.reduce((sum, row) => sum + row.inputTokens!, 0);
    const cachedInputTokens = reported.reduce((sum, row) => sum + row.cachedInputTokens!, 0);
    return { requests: records.length, withUsage: reported.length, inputTokens, cachedInputTokens,
      ratio: inputTokens ? cachedInputTokens / inputTokens : null,
      parsed: records.filter(row => row.parseStatus === 'parsed' || row.parseStatus === 'succeeded').length,
      parseStatuses: Object.fromEntries([...new Set(records.map(row => row.parseStatus ?? 'unknown'))]
        .map(status => [status, records.filter(row => (row.parseStatus ?? 'unknown') === status).length])) };
  };
  return { ...summarize(records), byTask: Object.fromEntries([...new Set(records.map(row => row.task))]
    .map(task => [task, summarize(records.filter(row => row.task === task))])) };
}
const baseline = prepared.map(({ row }) => ({ task: row.task, ...row.usage, parseStatus: row.parse_status }));
const offline = { singlePlayer: overlap(false), pooled: overlap(true) };
const report: Record<string, unknown> = {
  generatedAt: new Date().toISOString(), sourceRequests: rows.length, playerRequests: prepared.length,
  methodology: '对实际发送的玩家消息计算字符级公共前缀。按模型分别比较本席上一条请求和全桌先前请求。真实缓存比例只统计同时返回输入和缓存用量的记录。',
  baseline: usageSummary(baseline), baselineLatest100: usageSummary(baseline.filter(row => row.inputTokens !== undefined).slice(-100)),
  offline, publicHistoryDiagnostics: diagnosePublicHistory(),
};
await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: values.live ? 'wx' : 'w' });
console.log(JSON.stringify({ phase: 'offline', report: values.output, pooled: offline.pooled.ratio,
  singlePlayer: offline.singlePlayer.ratio, publicHistoryDiagnostics: report.publicHistoryDiagnostics }));

if (values.live) {
  process.loadEnvFile('.env.quality.local');
  const apiKey = process.env.TICKTALE_QUALITY_API_KEY;
  const endpoint = process.env.TICKTALE_QUALITY_BASE_URL;
  const model = process.env.TICKTALE_QUALITY_MODEL;
  if (!apiKey || !endpoint || !model || new URL(endpoint).hostname !== 'api.deepseek.com') {
    throw Error('需要 .env.quality.local 中现有的官方 DeepSeek 配置');
  }
  // Latest N initial requests per task, replayed in original chronological order.
  const selected = new Set<string>();
  for (const task of new Set(prepared.map(item => item.row.task))) {
    for (const item of prepared.filter(item => item.row.kind === 'initial' && item.row.task === task).slice(-perTask)) {
      selected.add(item.row.attempt_id);
    }
  }
  const calls: any[] = [];
  report.live = { model, provider: 'api.deepseek.com', scope: `每任务最后 ${perTask} 条 initial 的跨玩家多轮历史回放`,
    thinking: 'disabled', note: '关闭 thinking 以隔离输入布局影响；只能评估格式与候选约束，不能证明整局策略质量。',
    matchedBaseline: usageSummary(rows.filter(row => selected.has(row.attempt_id))
      .map(row => ({ task: row.task, ...row.usage, parseStatus: row.parse_status }))), calls };
  for (const item of prepared.filter(item => selected.has(item.row.attempt_id))) {
    const { messages: _messages, thinking: _thinking, reasoning_effort: _effort, max_completion_tokens, ...settings } = item.row.request_body;
    if (max_completion_tokens !== undefined) settings.max_tokens ??= max_completion_tokens;
    const started = Date.now();
    const call: any = { attemptId: item.row.attempt_id, task: item.row.task, seat: item.input.self.seat,
      day: item.input.day, parseStatus: 'failed' };
    calls.push(call);
    try {
      const response = await fetch(endpoint, { method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ ...settings, model, messages: item.messages, thinking: { type: 'disabled' } }),
        signal: AbortSignal.timeout(60_000) });
      call.httpStatus = response.status;
      const data = await response.json() as any;
      if (!response.ok) throw Error('provider-http-error');
      call.inputTokens = data.usage?.prompt_tokens;
      call.cachedInputTokens = data.usage?.prompt_cache_hit_tokens ?? data.usage?.prompt_tokens_details?.cached_tokens;
      call.outputTokens = data.usage?.completion_tokens;
      call.finishReason = data.choices?.[0]?.finish_reason;
      // Keep output local for reproducible parser checks; never persist authorization headers.
      call.responseText = data.choices?.[0]?.message?.content;
      try {
        const decoded = decodePlayerResponse(call.responseText);
        const scriptLine = item.messages[0]!.content.match(/^## 本局公开剧本\n+([^\n]+)/m)?.[1];
        if (!scriptLine) throw Error('缺少公开剧本索引');
        const { scriptRolesIndex } = JSON.parse(scriptLine) as { scriptRolesIndex: string[] };
        const { board, self, task, strategy, day, persona } = item.input;
        const seats = board.map(row => row.seat);
        const state = createInitialPlayerState(seats.filter(seat => seat !== self.seat), { cardId: 'replay' });
        const recovered = recoverTurnOutput(decoded.value, validationTask(task), { ...state, strategy: { ...state.strategy, ...strategy } }, {
          seats, selfSeat: self.seat, day, roleIds: scriptRolesIndex.map(line => line.split(':')[0]!),
          maxBubbles: persona?.maxBubbles,
        });
        call.recoveryFixes = [...decoded.fixes, ...recovered.fixes];
        call.parseStatus = 'parsed';
      } catch { call.parseStatus = 'invalid-output'; }
    } catch (error) {
      call.failure = 'request-failed';
      call.errorCode = (error as any)?.cause?.code ?? (error as any)?.code ?? (error as any)?.name;
    }
    call.durationMs = Date.now() - started;
    (report.live as any).summary = usageSummary(calls);
    await writeFile(values.output, JSON.stringify(report, null, 2) + '\n');
    const { responseText: _responseText, ...progress } = call;
    console.log(JSON.stringify({ phase: 'live', completed: calls.length, ...progress }));
    if (call.failure) { process.exitCode = 1; break; }
  }
}
