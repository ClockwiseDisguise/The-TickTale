import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createOfficialRegistry } from '../packages/characters/src/index.js';
import { buildFixedPrompt, buildPlayerMessages } from '../packages/llm/src/player/prompts.js';
import { decodePlayerResponse, recoverTurnOutput } from '../packages/llm/src/player/recovery.js';
import type { PlayerContext, PlayerTask } from '../packages/llm/src/player/types.js';
import { loadRoomPlayerContent } from '../apps/server/src/application/ai-player/runtime/player-content.js';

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
  attempt_id: string; actor_id: string; actor_kind: string; task: string; kind: string; started_at: number;
  usage?: { inputTokens?: number; cachedInputTokens?: number }; parse_status: string;
  request_body: { model: string; messages: Message[]; [key: string]: unknown };
};
const rows: Row[] = JSON.parse(await readFile(values.input, 'utf8'));
const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
const expand = (groups: any[]) => groups.flatMap(group => group.entries.map((entry: any, index: number) => ({
  id: `replay-${group.day}-${group.phase}-${index}`, day: group.day, phase: group.phase, ...entry,
})));
const prepared = rows.filter(row => row.actor_kind === 'player').map(row => {
  const old = row.request_body.messages;
  const input = JSON.parse(old[1]!.content);
  const scriptLine = old[0]!.content.match(/^## 本局公开剧本\n\n([^\n]+)/m)?.[1];
  if (!scriptLine) throw Error('历史 system 缺少公开剧本 JSON 段');
  const script = JSON.parse(scriptLine);
  if (!Array.isArray(input.log)) throw Error('历史重建需要保留送达顺序的 input.log；独立的 publicLog / privateLog 无法恢复交错顺序');
  const persona = Object.entries(content.personas.cards).find(([, card]) => card.summary === input.persona.summary
    && JSON.stringify(card.traits) === JSON.stringify(input.persona.traits));
  if (!persona) throw Error('历史人格卡与当前内容不一致，不能精确重建');
  const context: PlayerContext = {
    self: input.self, information: expand(input.information), actions: expand(input.actions), log: expand(input.log),
    memory: input.memory, strategy: input.strategy, persona: { cardId: persona[0], mood: input.mood },
  };
  const { instruction: _instruction, candidateHints: _hints, repair, ...task } = input.task;
  const fixed = buildFixedPrompt(content, { ...script, perceivedRole: context.self.role,
    perceivedAlignment: context.self.alignment, bluffRoleId: context.strategy.bluff?.roleId ?? null });
  const messages = buildPlayerMessages(content, fixed, context, task, repair ? {
    repair: true, repairReason: repair.split('\n校验错误：')[1],
  } : undefined);
  return { row, old, messages, context, task: task as PlayerTask, script,
    maxBubbles: persona[1].maxBubbles };
});

// Character overlap is an offline estimate, not tokenizer counts or provider cache usage.
function prefix(a: string, b: string) {
  let index = 0;
  while (index < Math.min(a.length, b.length) && a[index] === b[index]) index++;
  return index;
}
function overlap(layout: 'old' | 'messages', pooled: boolean) {
  const prior: { actor: string; text: string }[] = [];
  let totalChars = 0, sharedChars = 0;
  const byTask: Record<string, { requests: number; totalChars: number; sharedChars: number }> = {};
  for (const item of prepared) {
    const text = item[layout].map(message => `<${message.role}>\n${message.content}\n`).join('');
    const candidates = pooled ? prior : prior.filter(p => p.actor === item.row.actor_id).slice(-1);
    const shared = Math.max(0, ...candidates.map(p => prefix(p.text, text)));
    totalChars += text.length; sharedChars += shared;
    const task = byTask[item.row.task] ??= { requests: 0, totalChars: 0, sharedChars: 0 };
    task.requests++; task.totalChars += text.length; task.sharedChars += shared;
    prior.push({ actor: item.row.actor_id, text });
  }
  return { requests: prepared.length, totalChars, sharedChars, ratio: sharedChars / totalChars,
    byTask: Object.fromEntries(Object.entries(byTask).map(([task, row]) => [task, { ...row, ratio: row.sharedChars / row.totalChars }])) };
}
function diagnosePublicHistory() {
  const previous = new Map<string, any[]>();
  let nonAppendOnly = 0;
  const examples: { seat: number; day: number; firstChangedEntry: number; previousLength: number; nextLength: number }[] = [];
  const prefixEnds: Record<string, number> = {};
  const earlier: string[] = [];
  for (const item of prepared) {
    const input = JSON.parse(item.messages[1].content);
    const entries = expand(input.publicLog).map(({ id: _id, ...entry }: any) => entry);
    const last = previous.get(item.row.actor_id);
    if (last) {
      let index = 0;
      while (index < Math.min(last.length, entries.length) && JSON.stringify(last[index]) === JSON.stringify(entries[index])) index++;
      if (index < last.length) {
        nonAppendOnly++;
        if (examples.length < 5) examples.push({ seat: item.context.self.seat, day: item.context.self.day,
          firstChangedEntry: index, previousLength: last.length, nextLength: entries.length });
      }
    }
    previous.set(item.row.actor_id, entries);
    const text = item.messages.map(message => `<${message.role}>\n${message.content}\n`).join('');
    const shared = Math.max(0, ...earlier.map(prior => prefix(prior, text)));
    const systemEnd = `<system>\n${item.messages[0].content}\n<user>\n`.length;
    const user = item.messages[1].content;
    const publicStart = systemEnd + user.indexOf(',"publicLog":');
    const personalStart = systemEnd + user.indexOf(',"alignmentGuide":');
    const publicEnd = item.task.kind === 'speech' ? personalStart : systemEnd + user.indexOf(',"taskGuide":');
    const section = shared < systemEnd ? 'system/cold' : shared < publicStart ? 'taskFamily'
      : shared < publicEnd ? 'publicLog' : shared < personalStart ? 'taskGuide' : 'personalContext';
    prefixEnds[section] = (prefixEnds[section] ?? 0) + 1;
    earlier.push(text);
  }
  return { nonAppendOnly, examples, pooledPrefixEnds: prefixEnds };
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
const baseline = rows.map(row => ({ task: row.task, ...row.usage, parseStatus: row.parse_status }));
const report: Record<string, unknown> = {
  generatedAt: new Date().toISOString(), sourceRequests: rows.length, promptDigest: content.prompts.digest,
  methodology: '离线为当前真实 builder 重建后的字符最长公共前缀；单玩家比较该玩家上一次请求，池化比较同一序列内全部先前请求，不计服务端过期、分块与异步写入。',
  baseline: usageSummary(baseline), baselineLatest100: usageSummary(baseline.filter(row => row.inputTokens !== undefined).slice(-100)),
  offline: { oldSinglePlayer: overlap('old', false), newSinglePlayer: overlap('messages', false),
    oldPooled: overlap('old', true), newPooled: overlap('messages', true) },
  publicHistoryDiagnostics: diagnosePublicHistory(),
};
await writeFile(values.output, JSON.stringify(report, null, 2) + '\n', { flag: values.live ? 'wx' : 'w' });
console.log(JSON.stringify({ phase: 'offline', report: values.output,
  oldPooled: (report.offline as any).oldPooled.ratio, newPooled: (report.offline as any).newPooled.ratio,
  publicHistoryDiagnostics: report.publicHistoryDiagnostics }));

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
    const { messages: _messages, thinking: _thinking, reasoning_effort: _effort, ...settings } = item.row.request_body;
    const started = Date.now();
    const call: any = { attemptId: item.row.attempt_id, task: item.row.task, seat: item.context.self.seat,
      day: item.context.self.day, parseStatus: 'failed' };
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
        const recovered = recoverTurnOutput(decoded.value, item.task, item.context, {
          seats: item.context.self.table.map(seat => seat.seat), roleIds: item.script.scriptRoleIds, maxBubbles: item.maxBubbles,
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
