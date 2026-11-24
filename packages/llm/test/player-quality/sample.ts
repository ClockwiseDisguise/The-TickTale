import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ChatFetch, LlmModelCredential } from '../../src/client/chat-completion.js';
import type { LlmPlayer, PlayerContext, PlayerQuestion, PlayerSpeechOpportunity, SeatViewpoint } from '../../src/player/types.js';
import { captureContext, type ControllerFactory, type QualityCase } from './fixture.js';

type Request = { messages: { role: string; content: string }[]; model: string; [key: string]: unknown };
interface FrozenCase { id: string; context: PlayerContext; task: PlayerQuestion | PlayerSpeechOpportunity; method: 'speak' | 'decide'; request: Request }
interface Manifest {
  version: 1; corpus?: 'holdout'; fixtureDigest: string; sourceRevision: string; sourceDigest: string;
  parameters: { model: string; temperature: number; maxTokens: number }; cases: FrozenCase[];
}
type ProviderFactory = (options: { loadCredentials: () => Promise<readonly LlmModelCredential[]>; fetch: ChatFetch;
  temperature: number; maxTokens: number; timeoutMs: number; totalBudgetMs: number }) => LlmPlayer;
const digest = (input: string) => createHash('sha256').update(input).digest('hex');
type Corpus = 'design' | 'holdout';
const casePath = (corpus: Corpus) => new URL(corpus === 'holdout' ? './holdout.json' : './cases.json', import.meta.url);
export const loadCases = (corpus: Corpus = 'design') => JSON.parse(readFileSync(casePath(corpus), 'utf8')) as { version: number; cases: QualityCase[] };
function git(root: string, args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
}
function provenance(root: string) {
  // Include untracked source too: new memory/reference modules affect the request graph.
  const files = [...new Set(git(root, ['ls-files', '--cached', '--others', '--exclude-standard', 'apps/server/src', 'packages/*/src']).trim().split(/\r?\n/))].filter(Boolean).sort();
  return { sourceRevision: git(root, ['rev-parse', 'HEAD']).trim(), sourceDigest: digest(files.map(path => `${path}\0${existsSync(resolve(root, path)) ? digest(readFileSync(resolve(root, path), 'utf8')) : 'deleted'}`).join('\n')) };
}
async function modules(root: string) {
  // Prompt comparisons can load either side of the server directory reorganization.
  const playerDir = 'apps/server/src/application/ai-player';
  const grouped = existsSync(resolve(root, playerDir));
  const runtime = (grouped ? playerDir : 'apps/server/src/ai-player') + '/runtime/';
  const knowledgeModule = grouped ? playerDir + '/player-wiki-knowledge.ts' : 'apps/server/src/application/services/player-wiki-knowledge.ts';
  const source = (path: string) => import(pathToFileURL(resolve(root, path)).href);
  if (!existsSync(resolve(root, runtime, 'room-ai-players.ts'))) {
    const controller = await source('apps/server/src/application/services/room-ai-players.ts');
    const provider = await source('packages/llm/src/player/provider.ts');
    return { controller: controller.createRoomAiPlayers as ControllerFactory, provider: provider.createLlmPlayer as ProviderFactory };
  }
  const [players, presets, memory, model, knowledge] = await Promise.all([
    source(runtime + 'room-ai-players.ts'), source(runtime + 'player-presets.ts'),
    source(runtime + 'room-ai-memory.ts'), source(runtime + 'room-player-model.ts'),
    source(knowledgeModule),
  ]);
  const wiki = knowledge.createPlayerWikiKnowledge();
  const release = presets.loadPlayerPresets();
  const controller: ControllerFactory = options => {
    const ids = options.players.map(member => member.id), gameId = 'synthetic-game';
    return players.createRoomAiPlayers({ ...options, presets: release.forGame(gameId, ids), memory: memory.createRoomAiMemory(gameId, ids) });
  };
  const provider: ProviderFactory = options => model.createRoomPlayerModel(options, wiki);
  return { controller, provider };
}
// URL can affect vendor request parameters (e.g. DeepSeek thinking defaults),
// but never leaves the in-memory credential or the fake transport.
const syntheticCredential = (model: string): LlmModelCredential => ({ model,
  baseUrl: process.env.TICKTALE_QUALITY_BASE_URL || 'https://synthetic.invalid/chat/completions', apiKey: 'synthetic' });
async function invoke(provider: ProviderFactory, row: Omit<FrozenCase, 'request'>, credential: LlmModelCredential, fetch: ChatFetch, parameters: Manifest['parameters']) {
  const player = provider({ loadCredentials: async () => [credential], fetch, temperature: parameters.temperature, maxTokens: parameters.maxTokens,
    timeoutMs: 45000, totalBudgetMs: 100000 });
  return row.method === 'speak' ? player.speak(row.context, row.task as PlayerSpeechOpportunity) : player.decide(row.context, row.task as PlayerQuestion);
}
export async function exportPrompts(root: string, model = process.env.TICKTALE_QUALITY_MODEL || 'frozen-model', corpusId: Corpus = 'design'): Promise<Manifest> {
  root = resolve(root);
  const { controller, provider } = await modules(root), corpus = loadCases(corpusId);
  const parameters = { model, temperature: 0.7, maxTokens: corpusId === 'holdout' ? 640 : 1024 };
  const cases: FrozenCase[] = [];
  for (const item of corpus.cases) {
    const captured = await captureContext(controller, item);
    const method = item.task === 'speak' ? 'speak' : 'decide';
    const task: PlayerQuestion | PlayerSpeechOpportunity = item.reverseCandidates && captured.question.kind === 'nominate'
      ? { ...captured.question, candidates: [...captured.question.candidates].reverse() } : captured.question;
    const row = { id: item.id, context: captured.context, task, method } as Omit<FrozenCase, 'request'>;
    let request: Request | undefined;
    await invoke(provider, row, syntheticCredential(model), async (_url, init) => {
      request ??= JSON.parse(init.body) as Request;
      const answer = item.task === 'speak' ? { kind: 'silent' } : item.task === 'nominate' ? { kind: 'skip' } : { kind: 'vote', raised: false, useDeadVote: false };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }) };
    }, parameters);
    if (!request) throw new Error('Provider produced no model request');
    cases.push({ ...row, request });
  }
  const equivalent = cases.filter(row => row.id.startsWith('saint-'));
  if (equivalent.length !== 2 || JSON.stringify(equivalent[0]!.request) !== JSON.stringify(equivalent[1]!.request)) throw new Error('Identical-view requests diverged');
  return { version: 1, ...(corpusId === 'holdout' && {corpus: corpusId}), fixtureDigest: digest(readFileSync(casePath(corpusId), 'utf8')), ...provenance(root), parameters, cases };
}

export async function sampleFrozen(root: string, manifest: Manifest, credential: LlmModelCredential, transport: ChatFetch, samples = 1) {
  const current = provenance(resolve(root));
  if (current.sourceRevision !== manifest.sourceRevision || current.sourceDigest !== manifest.sourceDigest) throw new Error('Frozen source does not match current source');
  const corpusId = manifest.corpus ?? 'design';
  if (manifest.fixtureDigest !== digest(readFileSync(casePath(corpusId), 'utf8'))) throw new Error('Frozen fixture mismatch');
  if (credential.model !== manifest.parameters.model && manifest.parameters.model !== 'frozen-model') throw new Error('Frozen model mismatch');
  if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('Invalid sample count');
  const fresh = await exportPrompts(root, manifest.parameters.model, corpusId);
  if (corpusId === 'holdout' && (samples !== 1 || JSON.stringify(manifest.cases.map(row => row.id)) !== JSON.stringify(fresh.cases.map(row => row.id))))
    throw new Error('Holdout sampling requires exactly one pass over the eight frozen cases');
  for (const row of manifest.cases) {
    if (JSON.stringify(fresh.cases.find(item => item.id === row.id)) !== JSON.stringify(row)) throw new Error('Frozen request or parser task mismatch');
  }
  const { provider } = await modules(root);
  const records = [];
  for (let sample = 1; sample <= samples; sample++) for (const row of manifest.cases) {
    let requests = 0, inputChars = 0;
    const usage = { received: 0, input: 0, output: 0, total: 0 };
    let intent: unknown = null, outcome = 'success';
    const fetch: ChatFetch = async (url, init) => {
      if (corpusId === 'holdout' && requests >= 1) throw new Error('First-response sample already sent');
      const request = JSON.parse(init.body) as Request;
      const expected = { ...row.request, model: credential.model };
      if (!requests && JSON.stringify(request) !== JSON.stringify(expected)) throw new Error('Frozen first request mismatch');
      if (corpusId === 'holdout' && !(typeof request.max_tokens === 'number' && request.max_tokens > 0 && request.max_tokens <= 640))
        throw new Error('Holdout output cap exceeded');
      requests++;
      inputChars += request.messages.reduce((sum, message) => sum + message.content.length, 0);
      const response = await transport(url, init);
      return { ok: response.ok, status: response.status, json: async () => {
        const payload = await response.json();
        const received = (payload as { usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } })?.usage;
        const valid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
        if (received && valid(received.prompt_tokens) && valid(received.completion_tokens)) {
          usage.received++; usage.input += received.prompt_tokens; usage.output += received.completion_tokens;
          usage.total += valid(received.total_tokens) ? received.total_tokens : received.prompt_tokens + received.completion_tokens;
        }
        return payload;
      } };
    };
    try { intent = (await invoke(provider, row, credential, fetch, manifest.parameters)).intent; }
    catch { outcome = 'failed'; }
    const projected = JSON.parse(row.request.messages[1]!.content) as { context: { viewpoint?: SeatViewpoint } };
    const mergedEvidenceCount = projected.context.viewpoint
      ? new Set(projected.context.viewpoint.evidence.flatMap(item => item.sourceIds)).size : null;
    records.push({ caseId: row.id, observerSeat: row.context.seat, alignment: row.context.self.alignment, sample, intent, outcome,
      requests, inputChars, mergedEvidenceCount, usage, usageCoverage: requests ? usage.received / requests : 0,
      assessment: { mechanismError: null, fabricatedReading: null, legalDeception: null, independentEvidence: null, repetition: null, changedAction: null, comment: '' } });
  }
  const requests = records.reduce((sum, row) => sum + row.requests, 0), received = records.reduce((sum, row) => sum + row.usage.received, 0);
  return { version: 1, sourceRevision: manifest.sourceRevision, sourceDigest: manifest.sourceDigest, fixtureDigest: manifest.fixtureDigest,
    parameters: { ...manifest.parameters, model: credential.model }, assessmentStatus: 'manual-pending', records,
    totals: { requests, usageReceipts: received, usageCoverage: requests ? received / requests : 0,
      knownInputTokens: records.reduce((sum, row) => sum + row.usage.input, 0), knownOutputTokens: records.reduce((sum, row) => sum + row.usage.output, 0),
      knownTotalTokens: records.reduce((sum, row) => sum + row.usage.total, 0) } };
}

export async function runCli(args: string[]) {
  let temporary: string | undefined, descriptor: number | undefined;
  try {
    const flags = new Set<string>(), values = new Map<string, string>();
    for (let index = 0; index < args.length; index++) {
      const arg = args[index]!;
      if (flags.has(arg) || values.has(arg)) throw new Error('Duplicate argument');
      if (arg === '--live' || arg === '--export-prompts' || arg === '--holdout') flags.add(arg);
      else if (['--source-root', '--out', '--input', '--samples'].includes(arg) && args[index + 1] && !args[index + 1]!.startsWith('--')) values.set(arg, args[++index]!);
      else throw new Error('Invalid argument');
    }
    const root = values.get('--source-root'), out = values.get('--out');
    const holdoutExport = flags.delete('--holdout');
    if (holdoutExport && !flags.has('--export-prompts')) throw new Error('Use --holdout when exporting');
    if (!root || !out || flags.size !== 1) throw new Error('Required: --source-root ROOT (--export-prompts | --live --input FILE) --out FILE');
    if (existsSync(resolve(out))) throw new Error('Output already exists');
    // Reserve output beside destination before loading credentials or making paid requests.
    temporary = resolve(dirname(resolve(out)), `.player-quality-${randomUUID()}.tmp`);
    descriptor = openSync(temporary, 'wx', 0o600);
    let artifact: unknown, failures = 0;
    if (flags.has('--export-prompts')) artifact = await exportPrompts(root, undefined, holdoutExport ? 'holdout' : 'design');
    else {
      const input = values.get('--input');
      if (!input) throw new Error('--live requires --input');
      const credential = { model: process.env.TICKTALE_QUALITY_MODEL || '', baseUrl: process.env.TICKTALE_QUALITY_BASE_URL || '', apiKey: process.env.TICKTALE_QUALITY_API_KEY || '' };
      if (Object.values(credential).some(value => !value.trim())) throw new Error('Missing TICKTALE_QUALITY credentials');
      const report = await sampleFrozen(root, JSON.parse(readFileSync(resolve(input), 'utf8')) as Manifest, credential, globalThis.fetch as unknown as ChatFetch, Number(values.get('--samples') || 1));
      artifact = report;
      failures = report.records.filter(row => row.outcome !== 'success').length;
    }
    let serialized = JSON.stringify(artifact, null, 2) + '\n';
    if (flags.has('--live')) for (const secret of [process.env.TICKTALE_QUALITY_API_KEY, process.env.TICKTALE_QUALITY_BASE_URL]) {
      if (secret) serialized = serialized.split(secret).join('[redacted]');
    }
    writeFileSync(descriptor, serialized);
    fsyncSync(descriptor); closeSync(descriptor); descriptor = undefined;
    linkSync(temporary, resolve(out));
    console.log(`Saved ${relative(process.cwd(), resolve(out))}`);
    return failures ? 1 : 0;
  } catch { console.error('Player quality sampling failed. Check CLI arguments, frozen source, output path and credentials; no transport details logged.'); return 1; }
  finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (temporary && existsSync(temporary)) unlinkSync(temporary);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await runCli(process.argv.slice(2));
