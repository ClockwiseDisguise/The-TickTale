import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { exportPrompts, loadCases, runCli, sampleFrozen } from './player-quality/sample.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
describe('player quality evidence', () => {
  it('captures actual source controller and provider requests without reviewer truth or other seats readings', async () => {
    const manifest = await exportPrompts(root);
    expect(manifest.cases.find(row => row.id === 'single-claim-vote-6')?.task.kind).toBe('vote');
    expect(manifest.cases.find(row => row.id === 'fake-saint-final-three-6')?.context.players.filter(row => row.alive).length).toBe(3);
    const finalThree = manifest.cases.find(row => row.id === 'fake-saint-final-three-6')!;
    expect(finalThree.task.kind).toBe('vote');
    const finalQuestion = finalThree.task;
    if (finalQuestion.kind === 'vote') {
      expect(finalThree.context.players.find(row => row.seat === finalQuestion.nominator)?.alive).toBe(true);
    }
    expect(manifest.cases.find(row => row.id === 'nomination-forward-6')?.context.stage).toBe('nominations');
    expect(manifest.cases.find(row => row.id === 'mechanics-6')?.context.stage).toBe('chat');
    expect(manifest.cases.find(row => row.id === 'mechanics-2')?.context.self).toEqual({ role: 'saint', alignment: 'good' });
    expect(manifest.cases.find(row => row.id === 'mechanics-6')?.context.scriptRoles?.map(row => row.id)).toContain('baron');
    expect(manifest.cases.length).toBeGreaterThanOrEqual(20);
    const empath = manifest.cases.find(row => row.id === 'mechanics-6')!;
    expect(JSON.stringify(empath.request)).not.toMatch(/reviewerTruth|rubric/);
    expect(JSON.stringify(empath.context.information)).not.toMatch(/投毒者/);
    const investigator = manifest.cases.find(row => row.id === 'mechanics-3')!;
    expect(JSON.stringify(investigator.context.information)).toMatch(/4号.*5号.*投毒者/);
    expect(investigator.context.players.map(row => row.seat)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(investigator.context.self).toEqual({ role: 'investigator', alignment: 'good' });
    const poisoner = manifest.cases.find(row => row.id === 'mechanics-4')!;
    expect(poisoner.context.self).toEqual({ role: 'poisoner', alignment: 'evil' });
    expect(JSON.stringify(poisoner.context.actions)).toMatch(/7号/);
    expect(JSON.stringify(empath.context.actions)).not.toMatch(/7号/);
    expect(empath.context.chat).toEqual([expect.objectContaining({ senderId: 'seat-2', body: '我是调查员，昨晚我主动验了4，他是坏人' })]);
    const longHistory = manifest.cases.find(row => row.id === 'long-history-6')!;
    const projected = JSON.parse(longHistory.request.messages[1]!.content).context;
    expect(projected.historyTruncated).toBe(true);
    expect(investigator.request.messages.length).toBe(2);
    expect(manifest.cases.find(row => row.id === 'saint-real-6')!.request)
      .toEqual(manifest.cases.find(row => row.id === 'saint-fake-6')!.request);
    expect(loadCases().cases.every(row => row.rubric.length > 0)).toBe(true);
  });

  it('freezes eight new holdout cases and physically caps first-response sampling', async () => {
    const manifest = await exportPrompts(root, 'frozen-model', 'holdout');
    expect(manifest.cases).toHaveLength(8);
    expect(manifest.cases.every(row => Number(row.request.max_tokens) <= 640)).toBe(true);
    expect(manifest.cases.every(row => !JSON.stringify(row.request).includes('reviewer-only'))).toBe(true);
    const pair = manifest.cases.filter(row => row.id.startsWith('saint-held-'));
    expect(pair[0]!.request).toEqual(pair[1]!.request);
    const fetch = vi.fn(async () => ({ok:true,status:200,json:async () => ({
      choices:[{message:{content:'invalid'}}], usage:{prompt_tokens:7,completion_tokens:1},
    })}));
    const result = await sampleFrozen(root, manifest, {model:'synthetic',baseUrl:'https://unit.invalid',apiKey:'mock'}, fetch);
    expect(fetch).toHaveBeenCalledTimes(8);
    expect(result.totals).toMatchObject({requests:8,usageReceipts:8,knownTotalTokens:64});
    expect(result.records.every(row => row.outcome === 'failed')).toBe(true);
  });

  it('uses the same provider repair parser and counts only known response usage', async () => {
    const frozen = await exportPrompts(root);
    const small = { ...frozen, cases: frozen.cases.slice(0, 1) };
    let requests = 0;
    const report = await sampleFrozen(root, small, { model: 'synthetic', baseUrl: 'https://unit.invalid', apiKey: 'do-not-write' }, async () => {
      requests++;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: requests === 1 ? 'invalid' : '{"answer":{"kind":"silent"}}' } }],
        ...(requests === 1 ? {} : { usage: { prompt_tokens: 10, completion_tokens: 2 } }) }) };
    });
    expect(report.records[0]!.intent).toEqual({ kind: 'silent' });
    expect(report.records[0]!.requests).toBe(2);
    expect(report.records[0]!.mergedEvidenceCount).toBeGreaterThan(0);
    expect(report.records[0]!.usage).toEqual({ received: 1, input: 10, output: 2, total: 12 });
    expect(JSON.stringify(report)).not.toMatch(/do-not-write|unit.invalid/);
    await expect(sampleFrozen(root, { ...small, sourceRevision: 'stale' }, { model: 'synthetic', baseUrl: 'https://unit.invalid', apiKey: 'x' }, async () => { throw new Error('must not call'); })).rejects.toThrow(/source/);
  });

  it('refuses to overwrite live output before attempting transport', async () => {
    const directory = mkdtempSync(resolve(tmpdir(), 'player-quality-'));
    const destination = resolve(directory, 'existing.json');
    writeFileSync(destination, 'keep-original');
    const transport = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected transport'));
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await runCli(['--source-root', root, '--live', '--input', 'absent.json', '--out', destination])).toBe(1);
      expect(readFileSync(destination, 'utf8')).toBe('keep-original');
      expect(transport).not.toHaveBeenCalled();
    } finally { transport.mockRestore(); stderr.mockRestore(); unlinkSync(destination); rmdirSync(directory); }
  });
});
