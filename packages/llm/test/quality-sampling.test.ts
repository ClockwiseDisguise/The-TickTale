import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, readFull } from '@ticktale/content/knowledge/full';
import type { ChatFetch, ChatThinkingMode, PromptMessage } from '../src/client/chat-completion.js';
import {
  collectQualitySamples, exportCurrentPrompts, runSamplingCli, writeJsonAtomically,
  type BaselinePromptManifest, type QualityCorpus,
} from './quality/sample.js';

const fullCorpus = JSON.parse(readFileSync(new URL('./quality/cases.json', import.meta.url), 'utf8')) as QualityCorpus;
const frozen = JSON.parse(readFileSync(new URL('./quality/baseline-prompts.json', import.meta.url), 'utf8')) as BaselinePromptManifest;
const credential = { baseUrl: 'https://private.example/complete', apiKey: 'secret-key', model: 'test-model' };

function fixture(ids = ['poisoned-night-two']) {
  const corpus = { ...fullCorpus, cases: fullCorpus.cases.filter(item => ids.includes(item.id)) };
  const corpusSha256 = createHash('sha256').update(JSON.stringify(corpus)).digest('hex');
  const baseline = { ...structuredClone(frozen), corpusSha256,
    cases: structuredClone(frozen.cases.filter(item => ids.includes(item.caseId))) };
  return { corpus, corpusSha256, baseline, credential };
}

function response(answer: unknown) {
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }) };
}

describe('real-provider quality sample collection with local transport', () => {
  it('pairs settings, alternates variant order and keeps healthy information at zero requests', async () => {
    const input = fixture(['healthy-information', 'poisoned-night-two']);
    const sent: { messages: PromptMessage[]; model: string; temperature: number }[] = [];
    const fetch: ChatFetch = async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return response({ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 4 }], yes: true });
    };
    const result = await collectQualitySamples({ ...input, samplesPerCase: 2, temperature: 0.4, fetch });
    expect(result.caseVersion).toBe(1);
    expect(result.samplesPerCase).toBe(2);
    expect(result.baseline).toMatchObject({ model: 'test-model', temperature: 0.4, thinking: 'provider-default', promptVersion: 1,
      sourceRevision: '77086cba1989bf2f9d193d0e4b8b695fc54ce67a' });
    expect(result.candidate).toMatchObject({ model: 'test-model', temperature: 0.4, thinking: 'provider-default', promptVersion: 3 });
    expect(result.records).toHaveLength(8);
    const fixed = result.records.filter(row => row.caseId === 'healthy-information');
    expect(fixed).toHaveLength(4);
    for (const row of fixed) expect(row).toMatchObject({ route: 'fixed', attempts: 0, requests: 0, inputChars: 0,
      outcome: 'success', answer: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 4 }], yes: false } });
    const discretionary = result.records.filter(row => row.caseId === 'poisoned-night-two');
    expect(discretionary.map(row => [row.sample, row.variant])).toEqual([
      [1, 'baseline'], [1, 'candidate'], [2, 'candidate'], [2, 'baseline'],
    ]);
    expect(sent).toHaveLength(4);
    const oldMessages = input.baseline.cases.find(row => row.caseId === 'poisoned-night-two')!.messages;
    expect(sent[0]!.messages).toEqual(oldMessages);
    expect(sent[3]!.messages).toEqual(oldMessages);
    expect(sent[1]!.messages[1]!.content).toContain('publicStatements');
    expect(sent[1]!.messages).not.toEqual(oldMessages);
    for (const [index, row] of discretionary.entries()) {
      expect(sent[index]).toMatchObject({ model: 'test-model', temperature: 0.4 });
      expect(sent[index]).not.toHaveProperty('thinking');
      expect(row).toMatchObject({ attempts: 1, requests: 1, route: 'model', outcome: 'success',
        scores: { continuity: null, plausibility: null, balance: null }, hardErrors: [], evidenceSeqs: [], comment: '' });
      expect(row.inputChars).toBe(sent[index]!.messages.reduce((sum, message) => sum + message.content.length, 0));
    }
    const serialized = JSON.stringify(result);
    for (const forbidden of ['duration', 'secret-key', 'private.example', 'Authorization', 'headers']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('rejects changed targets through the real information schema and uses frozen baseline heads on repair', async () => {
    const input = fixture();
    const sent: PromptMessage[][] = [];
    const fetch: ChatFetch = async (_url, init) => {
      expect(JSON.parse(init.body)).not.toHaveProperty('thinking');
      sent.push(JSON.parse(init.body).messages);
      return response({ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: sent.length % 2 ? 8 : 4 }], yes: true });
    };
    const result = await collectQualitySamples({ ...input, fetch });
    expect(result.records.map(row => row.requests)).toEqual([2, 2]);
    for (const row of result.records) expect(row.answer).toEqual({ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 4 }], yes: true });
    expect(sent[0]).toEqual(input.baseline.cases[0]!.messages);
    expect(sent[1]!.slice(0, 2)).toEqual(input.baseline.cases[0]!.messages);
    expect(sent[1]!.map(message => message.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(sent[1]![2]!.content).toContain('"seat":8');
    expect(result.records[0]!.inputChars).toBe([...sent[0]!, ...sent[1]!].reduce((sum, message) => sum + message.content.length, 0));
  });

  it.each(['enabled', 'disabled'] as const)('uses thinking %s on both variants and their repair requests while keeping fixed calls at zero', async thinking => {
    const input = fixture(['healthy-information', 'poisoned-night-two']);
    const sent: { messages: PromptMessage[]; thinking?: { type: ChatThinkingMode } }[] = [];
    const result = await collectQualitySamples({ ...input, thinking, fetch: async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return response({ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: sent.length % 2 ? 8 : 4 }], yes: true });
    } });
    expect(result.baseline).toMatchObject({ thinking });
    expect(result.candidate).toMatchObject({ thinking });
    expect(sent).toHaveLength(4);
    expect(sent.map(request => request.messages.length)).toEqual([2, 4, 2, 4]);
    for (const request of sent) expect(request.thinking).toEqual({ type: thinking });
    for (const row of result.records.filter(row => row.caseId === 'poisoned-night-two')) {
      expect(row).toMatchObject({ outcome: 'success', requests: 2,
        answer: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 4 }], yes: true } });
    }
    for (const row of result.records.filter(row => row.caseId === 'healthy-information')) {
      expect(row).toMatchObject({ route: 'fixed', outcome: 'success', attempts: 0, requests: 0, inputChars: 0 });
    }
  });

  it.each(['auto', 'ENABLED', '', 'provider-default', null])('rejects invalid thinking %s before any transport request', async thinking => {
    let requests = 0;
    await expect(collectQualitySamples({ ...fixture(), thinking: thinking as unknown as ChatThinkingMode,
      fetch: async () => { requests += 1; return response({}); } })).rejects.toThrow(/thinking/i);
    expect(requests).toBe(0);
  });

  it('keeps illegal freeform values and registration candidates from becoming successful answers', async () => {
    for (const id of ['poisoned-night-two', 'recluse-divination']) {
      const input = fixture([id]);
      const result = await collectQualitySamples({ ...input, fetch: async () => response(id === 'recluse-divination'
        ? { role: 'not-on-the-script' }
        : { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 4 }], yes: 'true' }) });
      expect(result.records).toHaveLength(2);
      for (const row of result.records) expect(row).toMatchObject({ answer: null, outcome: 'failed', requests: 2,
        hardErrors: ['collection-failed'], reason: 'failed' });
    }
  });

  it('continues after HTTP failure and never saves transport details or a fabricated answer', async () => {
    const input = fixture();
    let calls = 0;
    const result = await collectQualitySamples({ ...input, fetch: async () => {
      if (++calls === 1) return { ok: false, status: 401, json: async () => { throw new Error('secret-key private.example raw body'); } };
      return response({ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 4 }], yes: false });
    } });
    expect(result.records[0]).toMatchObject({ answer: null, outcome: 'failed', requests: 1,
      hardErrors: ['collection-failed'], reason: 'failed' });
    expect(result.records[1]).toMatchObject({ outcome: 'success', answer: { yes: false } });
    expect(JSON.stringify(result)).not.toMatch(/secret-key|private\.example|401|raw body|duration/i);
  });

  it.each(['corpusVersion', 'corpusSha256', 'sourceRevision', 'promptVersion', 'caseId', 'question', 'route', 'messages', 'missing', 'duplicate'])(
    'rejects invalid frozen baseline %s before any transport request', async field => {
      const input = fixture();
      const invalid = input.baseline as unknown as { [key: string]: unknown; cases: Record<string, unknown>[] };
      if (field === 'missing') invalid.cases = [];
      else if (field === 'duplicate') invalid.cases.push(structuredClone(invalid.cases[0]!));
      else if (['caseId', 'question', 'route', 'messages'].includes(field)) invalid.cases[0]![field] = 'mismatch';
      else invalid[field] = field === 'corpusVersion' ? 999 : 'mismatch';
      await expect(collectQualitySamples({ ...input, fetch: async () => { throw new Error('transport must not run'); } }))
        .rejects.toThrow(/baseline/i);
    });
});

describe('offline CLI and output safety', () => {
  it.each(['enabled', 'disabled', undefined] as const)('passes CLI thinking %s to paired requests and metadata', async thinking => {
    const directory = mkdtempSync(join(tmpdir(), 'ticktale-quality-'));
    try {
      const output = join(directory, 'review.json');
      const sent: { thinking?: { type: ChatThinkingMode } }[] = [];
      const errors: string[] = [];
      const code = await runSamplingCli(['--live', '--baseline', fileURLToPath(new URL('./quality/baseline-prompts.json', import.meta.url)),
        '--out', output, ...(thinking === undefined ? [] : ['--thinking', thinking])], {
        env: { TICKTALE_QUALITY_BASE_URL: credential.baseUrl, TICKTALE_QUALITY_API_KEY: credential.apiKey,
          TICKTALE_QUALITY_MODEL: credential.model }, fetch: async (_url, init) => {
          sent.push(JSON.parse(init.body));
          throw new Error('controlled local transport failure');
        }, stdout: () => {}, stderr: value => errors.push(value),
      });
      expect(code).toBe(1);
      expect(errors).toEqual([]);
      expect(sent).toHaveLength(12);
      for (const request of sent) {
        if (thinking === undefined) expect(request).not.toHaveProperty('thinking');
        else expect(request.thinking).toEqual({ type: thinking });
      }
      const result = JSON.parse(readFileSync(output, 'utf8'));
      expect(result.baseline.thinking).toBe(thinking ?? 'provider-default');
      expect(result.candidate.thinking).toBe(thinking ?? 'provider-default');
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it.each(['auto', 'ENABLED', 'provider-default'])('rejects invalid CLI thinking %s before credentials or transport', async thinking => {
    const directory = mkdtempSync(join(tmpdir(), 'ticktale-quality-'));
    try {
      const output = join(directory, 'review.json');
      const errors: string[] = [];
      let requests = 0;
      let credentialReads = 0;
      const code = await runSamplingCli(['--live', '--baseline', fileURLToPath(new URL('./quality/baseline-prompts.json', import.meta.url)),
        '--out', output, '--thinking', thinking], {
        env: new Proxy({}, { get() { credentialReads += 1; throw new Error('must not read credentials'); } }),
        fetch: async () => { requests += 1; return response({}); }, stdout: () => {}, stderr: value => errors.push(value),
      });
      expect(code).toBe(1);
      expect(errors.join('')).toMatch(/thinking.*enabled.*disabled/i);
      expect(credentialReads).toBe(0);
      expect(requests).toBe(0);
      expect(existsSync(output)).toBe(false);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it('exports current prompt messages and full rule sections with reproducible corpus metadata', async () => {
    const input = fixture(['healthy-information', 'poisoned-night-two']);
    const manifest = await exportCurrentPrompts(input.corpus, input.corpusSha256, frozen.sourceRevision);
    expect(manifest).toMatchObject({ manifestVersion: 1, corpusVersion: 1, corpusSha256: input.corpusSha256,
      sourceRevision: frozen.sourceRevision, promptVersion: 3 });
    expect(manifest.cases[0]).toMatchObject({ route: 'fixed', messages: [] });
    const user = manifest.cases[1]!.messages[1]!.content;
    expect(user).toContain('publicStatements');
    const context = JSON.parse(user.split('【游戏上下文】\n')[1]!.split('\n\n【当前决策】')[0]!);
    // 统一百科每个角色只有一节规则正文，保留完整段落、顺序和来源修订号。
    const sections = await Promise.all((['ability', 'rules'] as const).map(async section => {
      const source = await readFull(KNOWLEDGE_VERSION, 'Fortuneteller', section);
      if (source?.status !== 'available') throw new Error(`缺少占卜师资料 ${section}`);
      return {
        roleId: 'fortuneteller', section, title: source.title, sourceRevision: source.source.revisionId,
        text: source.paragraphs.map(paragraph => paragraph.text).join('\n\n'),
        paragraphIds: source.paragraphs.map(paragraph => paragraph.id),
      };
    }));
    expect(context.ruleKnowledge).toEqual({ version: KNOWLEDGE_VERSION, sections });
  });

  it('requires explicit live mode, baseline and output before reading credentials or requesting a model', async () => {
    for (const argv of [[], ['--out', 'unused.json'], ['--live'], ['--live', '--out', 'unused.json'], ['--wat']]) {
      const stdout: string[] = []; const stderr: string[] = [];
      const code = await runSamplingCli(argv, { env: new Proxy({}, { get() { throw new Error('must not read credentials'); } }),
        fetch: async () => { throw new Error('must not fetch'); }, stdout: value => stdout.push(value), stderr: value => stderr.push(value) });
      expect(code).toBe(1);
      expect(stderr.join('')).toMatch(/Usage|--live|--baseline|--out|Unknown/i);
    }
  });

  it('supports help and prompt export without credentials or outbound requests', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticktale-quality-'));
    try {
      const output = join(directory, 'current.json');
      const runtime = { env: new Proxy({}, { get() { throw new Error('no credentials offline'); } }),
        fetch: async () => { throw new Error('no HTTP offline'); }, stdout: () => {}, stderr: () => {} };
      expect(await runSamplingCli(['--help'], runtime)).toBe(0);
      expect(await runSamplingCli(['--export-prompts', '--out', output], runtime)).toBe(0);
      const manifest = JSON.parse(readFileSync(output, 'utf8'));
      expect(manifest.cases).toHaveLength(7);
      expect(manifest.corpusSha256).toBe(createHash('sha256').update(JSON.stringify(fullCorpus)).digest('hex'));
      expect(JSON.stringify(manifest)).not.toContain('duration');
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it('writes complete JSON without replacing an existing artifact', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticktale-quality-'));
    try {
      const output = join(directory, 'records.json');
      writeJsonAtomically(output, { records: [1, 2] });
      expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual({ records: [1, 2] });
      expect(() => writeJsonAtomically(output, { records: [3] })).toThrow(/exists/i);
      expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual({ records: [1, 2] });
      const existing = join(directory, 'existing.json');
      writeFileSync(existing, 'original');
      expect(() => writeJsonAtomically(existing, {})).toThrow(/exists/i);
      expect(readFileSync(existing, 'utf8')).toBe('original');
      expect(existsSync(join(directory, 'missing.json'))).toBe(false);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it('rejects an unusable output directory before any live request', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticktale-quality-'));
    let requests = 0;
    try {
      const output = join(directory, 'missing', 'review.json');
      const errors: string[] = [];
      expect(await runSamplingCli(['--live', '--baseline', fileURLToPath(new URL('./quality/baseline-prompts.json', import.meta.url)),
        '--out', output], { env: { TICKTALE_QUALITY_BASE_URL: credential.baseUrl,
        TICKTALE_QUALITY_API_KEY: credential.apiKey, TICKTALE_QUALITY_MODEL: credential.model },
        fetch: async () => { requests += 1; throw new Error('must not request'); },
        stdout: () => {}, stderr: value => errors.push(value) })).toBe(1);
      expect(requests).toBe(0);
      expect(errors.join('')).toMatch(/output/i);
      expect(existsSync(output)).toBe(false);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it('persists failed live collection for review and returns exit code one', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'ticktale-quality-'));
    try {
      const output = join(directory, 'failed.json');
      const code = await runSamplingCli(['--live', '--baseline', fileURLToPath(new URL('./quality/baseline-prompts.json', import.meta.url)),
        '--out', output], { env: { TICKTALE_QUALITY_BASE_URL: credential.baseUrl, TICKTALE_QUALITY_API_KEY: credential.apiKey,
        TICKTALE_QUALITY_MODEL: credential.model }, fetch: async () => { throw new Error('raw secret-key private.example'); },
        stdout: () => {}, stderr: () => {} });
      expect(code).toBe(1);
      const result = JSON.parse(readFileSync(output, 'utf8'));
      expect(result.records).toHaveLength(14);
      expect(result.records.filter((row: { outcome: string }) => row.outcome !== 'success')).toHaveLength(12);
      expect(JSON.stringify(result)).not.toMatch(/secret-key|private\.example|raw |duration/i);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
