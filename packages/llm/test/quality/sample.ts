import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { StorytellerContextSnapshot, StorytellerQuestion } from '@ticktale/core';
import { informationSchema } from '../../../characters/src/validation/fake-info.js';
import { loadRoomStorytellerContext } from '../../../../apps/server/src/application/storyteller/room-llm-storyteller.js';
import type { ChatFetch, ChatThinkingMode, LlmModelCredential, PromptMessage } from '../../src/client/chat-completion.js';
import { resolveFixedStorytellerAnswer } from '../../src/storyteller/fixed-answer.js';
import { createLlmStoryteller, LlmStorytellerError, type LlmStorytellerCallMetrics } from '../../src/storyteller/provider.js';
import { buildStorytellerPrompt } from '../../src/storyteller/prompts/prompt.js';
import { STORYTELLER_PROMPT_VERSION } from '../../src/storyteller/prompts/system.js';
import { corpusDigest } from './review.mjs';

export interface QualityCase {
  readonly id: string;
  readonly context: StorytellerContextSnapshot;
  /** JSON lacks schema; hydrateQuestion restores the actual gateway validator. */
  readonly question: StorytellerQuestion;
}

export interface QualityCorpus {
  readonly version: number;
  readonly cases: readonly QualityCase[];
}

export interface BaselinePromptManifest {
  readonly manifestVersion: 1;
  readonly corpusVersion: number;
  readonly corpusSha256: string;
  readonly sourceRevision: string;
  readonly promptVersion: number;
  readonly cases: readonly {
    readonly caseId: string;
    readonly question: unknown;
    readonly route: 'fixed' | 'model';
    readonly messages: readonly PromptMessage[];
  }[];
}

export interface QualitySampleRecord {
  readonly variant: 'baseline' | 'candidate';
  readonly caseId: string;
  readonly sample: number;
  readonly answer: unknown;
  readonly scores: { readonly continuity: null; readonly plausibility: null; readonly balance: null };
  readonly hardErrors: readonly string[];
  readonly evidenceSeqs: readonly number[];
  readonly comment: string;
  readonly route: 'fixed' | 'model';
  readonly attempts: number;
  readonly requests: number;
  readonly outcome: LlmStorytellerCallMetrics['outcome'];
  readonly inputChars: number;
  readonly reason?: string;
}

export interface QualitySampleOptions {
  readonly corpus: QualityCorpus;
  readonly corpusSha256: string;
  readonly baseline: BaselinePromptManifest;
  readonly credential: LlmModelCredential;
  readonly fetch: ChatFetch;
  readonly samplesPerCase?: number;
  readonly temperature?: number;
  readonly thinking?: ChatThinkingMode;
}

class SamplingError extends Error {}

function assertThinkingMode(thinking: unknown): asserts thinking is ChatThinkingMode | undefined {
  if (thinking !== undefined && thinking !== 'enabled' && thinking !== 'disabled') {
    throw new SamplingError('Invalid thinking mode; expected enabled or disabled.');
  }
}

function hydrateQuestion(item: QualityCase): StorytellerQuestion {
  const question = structuredClone(item.question);
  if (question.type === 'registerPlayer') return question;
  if (question.type === 'freeform' && question.form?.type === 'information') {
    return { ...question, schema: informationSchema(question.form) };
  }
  throw new SamplingError('Unsupported corpus question; a real gateway schema is required.');
}

function assertCorpus(corpus: QualityCorpus, corpusSha256: string): void {
  if (!Number.isSafeInteger(corpus?.version) || corpus.version < 1 || !Array.isArray(corpus.cases)
    || corpus.cases.length === 0 || !/^[a-f0-9]{64}$/i.test(corpusSha256)) {
    throw new SamplingError('Invalid corpus metadata.');
  }
  const ids = corpus.cases.map(item => item.id);
  if (ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) {
    throw new SamplingError('Invalid corpus case identifiers.');
  }
}

/** This export captures the current working-tree requests; it does not manufacture an old baseline. */
async function prepareCurrent(corpus: QualityCorpus, corpusSha256: string, sourceRevision: string) {
  assertCorpus(corpus, corpusSha256);
  const prepared = await Promise.all(corpus.cases.map(async item => {
    const question = hydrateQuestion(item);
    const fields = { caseId: item.id, question: structuredClone(item.question) };
    if (resolveFixedStorytellerAnswer(question)) {
      return { entry: { ...fields, route: 'fixed' as const, messages: [] }, context: undefined };
    }
    const context = await loadRoomStorytellerContext(item.context, question);
    return { entry: { ...fields, route: 'model' as const, messages: buildStorytellerPrompt(question, context).messages }, context };
  }));
  const manifest: BaselinePromptManifest = { manifestVersion: 1, corpusVersion: corpus.version, corpusSha256, sourceRevision,
    promptVersion: STORYTELLER_PROMPT_VERSION, cases: prepared.map(row => row.entry) };
  return { manifest, prepared };
}

export async function exportCurrentPrompts(corpus: QualityCorpus, corpusSha256: string, sourceRevision: string) {
  return (await prepareCurrent(corpus, corpusSha256, sourceRevision)).manifest;
}

function validateBaseline(options: QualitySampleOptions): void {
  const { corpus, corpusSha256, baseline } = options;
  assertCorpus(corpus, corpusSha256);
  if (baseline?.manifestVersion !== 1 || baseline.corpusVersion !== corpus.version
    || baseline.corpusSha256 !== corpusSha256 || !/^[a-f0-9]{40}$/i.test(baseline.sourceRevision)
    || !Number.isSafeInteger(baseline.promptVersion) || baseline.promptVersion < 1
    || !Array.isArray(baseline.cases) || baseline.cases.length !== corpus.cases.length) {
    throw new SamplingError('Baseline manifest metadata does not match the corpus.');
  }
  const ids = new Set<string>();
  for (const entry of baseline.cases) {
    const item = corpus.cases.find(item => item.id === entry?.caseId);
    if (!item || ids.has(entry.caseId) || !isDeepStrictEqual(entry.question, item.question)) {
      throw new SamplingError('Baseline case identifiers or questions do not match the corpus.');
    }
    ids.add(entry.caseId);
    const fixed = Boolean(resolveFixedStorytellerAnswer(hydrateQuestion(item)));
    if (entry.route !== (fixed ? 'fixed' : 'model') || !Array.isArray(entry.messages)
      || entry.messages.length !== (fixed ? 0 : 2) || entry.messages.some((message: PromptMessage, index: number) =>
        !message || message.role !== (index === 0 ? 'system' : 'user')
        || typeof message.content !== 'string' || !message.content.trim()
        || Object.keys(message).some(key => key !== 'role' && key !== 'content'))) {
      throw new SamplingError('Baseline request messages or route are invalid.');
    }
  }
}

/** No global fetch fallback: callers must explicitly supply the permitted transport. */
export async function collectQualitySamples(options: QualitySampleOptions) {
  validateBaseline(options);
  assertThinkingMode(options.thinking);
  const samplesPerCase = options.samplesPerCase ?? 1;
  const temperature = options.temperature ?? 0.7;
  if (!Number.isSafeInteger(samplesPerCase) || samplesPerCase < 1
    || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new SamplingError('Invalid sample count or temperature.');
  }
  const credential = { baseUrl: options.credential.baseUrl.trim(), apiKey: options.credential.apiKey.trim(),
    model: options.credential.model.trim(),
    // This offline collector owns its direct endpoint configuration. An explicit
    // CLI thinking switch declares support; never infer it from a vendor name.
    capabilities: { thinking: options.thinking !== undefined, reasoningEfforts: [] },
  };
  if (!credential.baseUrl || !credential.apiKey || !credential.model || typeof options.fetch !== 'function') {
    throw new SamplingError('An explicit transport and complete model configuration are required.');
  }
  // Prepare every candidate before requesting a model, so malformed corpus input fails offline.
  const { manifest: candidate, prepared } = await prepareCurrent(options.corpus, options.corpusSha256, options.baseline.sourceRevision);
  const records: QualitySampleRecord[] = [];
  for (const [caseIndex, item] of options.corpus.cases.entries()) {
    const baseline = options.baseline.cases.find(entry => entry.caseId === item.id)!;
    for (let sample = 1; sample <= samplesPerCase; sample += 1) {
      const variants: ('baseline' | 'candidate')[] = (caseIndex * samplesPerCase + sample - 1) % 2 === 0
        ? ['baseline', 'candidate'] : ['candidate', 'baseline'];
      for (const variant of variants) {
        let actualInputChars = 0;
        let call: Pick<LlmStorytellerCallMetrics, 'route' | 'outcome' | 'attempts' | 'requests'> = {
          route: baseline.route, outcome: 'failed', attempts: 0, requests: 0,
        };
        const fetch: ChatFetch = async (url, init) => {
          const body = JSON.parse(init.body) as { messages: PromptMessage[] };
          if (variant === 'baseline') body.messages = [...baseline.messages, ...body.messages.slice(2)];
          actualInputChars += body.messages.reduce((sum, message) => sum + message.content.length, 0);
          return options.fetch(url, { ...init, body: JSON.stringify(body) });
        };
        const question = hydrateQuestion(item);
        const storyteller = createLlmStoryteller({ loadCredentials: async () => [credential], temperature, fetch,
          ...(options.thinking === undefined ? {} : { thinking: options.thinking }),
          context: prepared[caseIndex]!.context,
          onCall: metrics => { call = { route: metrics.route, outcome: metrics.outcome,
            attempts: metrics.attempts, requests: metrics.requests }; },
        });
        let answer: unknown = null;
        let reason: string | undefined;
        try {
          const result = await storyteller.decide(question);
          // The fixed route also retains the gateway's information validation.
          answer = question.type === 'freeform' ? question.schema.parse(result) : result;
        } catch (error) {
          // Never copy messages, causes, raw HTTP content, endpoint or credentials into artifacts.
          reason = error instanceof LlmStorytellerError ? error.reason : 'failed';
          call = { ...call, outcome: reason as LlmStorytellerCallMetrics['outcome'] };
        }
        records.push({ variant, caseId: item.id, sample, answer,
          scores: { continuity: null, plausibility: null, balance: null },
          hardErrors: reason ? ['collection-failed'] : [], evidenceSeqs: [], comment: '',
          ...call, inputChars: actualInputChars, ...(reason ? { reason } : {}) });
      }
    }
  }
  return { caseVersion: options.corpus.version, corpusSha256: options.corpusSha256, samplesPerCase,
    baseline: { model: credential.model, temperature, thinking: options.thinking ?? 'provider-default', promptVersion: options.baseline.promptVersion,
      sourceRevision: options.baseline.sourceRevision },
    candidate: { model: credential.model, temperature, thinking: options.thinking ?? 'provider-default', promptVersion: candidate.promptVersion }, records };
}

/** Same-directory hard-link publication is atomic and fails if the destination already exists. */
export function writeJsonAtomically(output: string, value: unknown): void {
  const artifact = prepareOutput(output);
  try { artifact.write(value); }
  finally { artifact.dispose(); }
}

function prepareOutput(output: string) {
  const destination = resolve(output);
  if (existsSync(destination)) throw new SamplingError('Output already exists; choose a new --out path.');
  const temporary = join(dirname(destination), `.${basename(destination)}.${randomUUID()}.tmp`);
  let descriptor: number | undefined;
  try { descriptor = openSync(temporary, 'wx', 0o600); }
  catch { throw new SamplingError('Could not prepare the output artifact; check its directory and permissions.'); }
  return {
    write(value: unknown) {
      try {
        if (descriptor === undefined) throw new SamplingError('Output artifact is already closed.');
        writeFileSync(descriptor, JSON.stringify(value, null, 2) + '\n', 'utf8');
        fsyncSync(descriptor);
        closeSync(descriptor);
        descriptor = undefined;
        linkSync(temporary, destination);
      } catch (error) {
        throw new SamplingError((error as { code?: string }).code === 'EEXIST'
          ? 'Output already exists; choose a new --out path.' : 'Could not write the complete output artifact.');
      }
    },
    dispose() {
      if (descriptor !== undefined) { try { closeSync(descriptor); } catch { /* best-effort cleanup */ } descriptor = undefined; }
      try { unlinkSync(temporary); } catch { /* Never mask the sampling result with a cleanup error. */ }
    },
  };
}

const USAGE = `Usage:
  node apps/server/node_modules/tsx/dist/cli.mjs packages/llm/test/quality/sample.ts --help
  ... sample.ts --export-prompts --out current-prompts.json
  ... sample.ts --live --baseline baseline-prompts.json --out review.json [--samples 1] [--temperature 0.7] [--thinking enabled|disabled]
Live credentials: TICKTALE_QUALITY_BASE_URL (complete chat/completions URL), TICKTALE_QUALITY_MODEL, TICKTALE_QUALITY_API_KEY.
Only --live permits model requests. Existing output files are never replaced.\n`;

interface CliRuntime {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: ChatFetch;
  readonly stdout?: (text: string) => void;
  readonly stderr?: (text: string) => void;
}

function readJson(path: string | URL, label: string): unknown {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw new SamplingError(`Cannot read valid ${label} JSON.`); }
}

export async function runSamplingCli(argv: readonly string[], runtime: CliRuntime = {}): Promise<number> {
  const stdout = runtime.stdout ?? (value => process.stdout.write(value));
  const stderr = runtime.stderr ?? (value => process.stderr.write(value));
  let artifact: ReturnType<typeof prepareOutput> | undefined;
  try {
    if (argv.length === 1 && argv[0] === '--help') { stdout(USAGE); return 0; }
    const flags = new Set<string>(); const values = new Map<string, string>();
    for (let index = 0; index < argv.length; index += 1) {
      const option = argv[index]!;
      if (flags.has(option) || values.has(option)) throw new SamplingError('Duplicate CLI option.');
      if (option === '--live' || option === '--export-prompts') { flags.add(option); continue; }
      if (!['--out', '--baseline', '--samples', '--temperature', '--thinking'].includes(option)) throw new SamplingError('Unknown CLI option.\n' + USAGE);
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new SamplingError('Missing CLI option value.\n' + USAGE);
      values.set(option, value);
    }
    if (flags.size !== 1) throw new SamplingError('Choose --live or --export-prompts.\n' + USAGE);
    const output = values.get('--out');
    if (!output) throw new SamplingError('An explicit --out path is required.');
    if (flags.has('--live') && !values.has('--baseline')) throw new SamplingError('--live requires --baseline frozen requests.');
    if (flags.has('--export-prompts') && [...values.keys()].some(key => key !== '--out')) {
      throw new SamplingError('--export-prompts accepts only --out.');
    }
    const samplesPerCase = Number(values.get('--samples') ?? '1');
    const temperature = Number(values.get('--temperature') ?? '0.7');
    const thinking = values.get('--thinking');
    assertThinkingMode(thinking);
    if (!Number.isSafeInteger(samplesPerCase) || samplesPerCase < 1 || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      throw new SamplingError('Invalid sample count or temperature.');
    }
    // Reserve a writable same-directory temporary file before any credentials or outbound work.
    artifact = prepareOutput(output);
    const rawCorpus = readFileSync(new URL('./cases.json', import.meta.url), 'utf8');
    const corpus = JSON.parse(rawCorpus) as QualityCorpus;
    const corpusSha256 = corpusDigest(rawCorpus);
    if (flags.has('--export-prompts')) {
      const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: resolve(dirname(fileURLToPath(import.meta.url)), '../../../..'), encoding: 'utf8', windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      artifact.write(await exportCurrentPrompts(corpus, corpusSha256, sourceRevision));
      stdout('Saved current prompt manifest.\n'); return 0;
    }
    const baseline = readJson(resolve(values.get('--baseline')!), 'baseline manifest') as BaselinePromptManifest;
    const env = runtime.env ?? process.env;
    const credential = { baseUrl: env.TICKTALE_QUALITY_BASE_URL ?? '', model: env.TICKTALE_QUALITY_MODEL ?? '',
      apiKey: env.TICKTALE_QUALITY_API_KEY ?? '' };
    const fetch = runtime.fetch ?? (globalThis as unknown as { fetch?: ChatFetch }).fetch;
    if (!fetch) throw new SamplingError('This runtime has no model transport.');
    const result = await collectQualitySamples({ corpus, corpusSha256, baseline, credential, fetch, samplesPerCase, temperature,
      ...(thinking === undefined ? {} : { thinking }) });
    artifact.write(result);
    const failures = result.records.filter(record => record.outcome !== 'success').length;
    stdout(`Saved ${result.records.length} records; ${failures} collection failures. Human scores remain pending.\n`);
    return failures ? 1 : 0;
  } catch (error) {
    stderr((error instanceof SamplingError ? error.message : 'Quality sampling failed; no transport details were saved.') + '\n');
    return 1;
  } finally {
    artifact?.dispose();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runSamplingCli(process.argv.slice(2));
}
