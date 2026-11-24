import { afterEach, expect, it, vi } from 'vitest';
import { createPlayerWikiKnowledge } from '../../src/application/ai-player/player-wiki-knowledge.js';

const call = { deadlineAt: 200, signal: new AbortController().signal };
afterEach(() => vi.unstubAllGlobals());

it('reads the published packets locally and retains citations and the caller’s spelling', async () => {
  const fetch = vi.fn(() => { throw Error('External request'); });
  vi.stubGlobal('fetch', fetch);
  const knowledge = createPlayerWikiKnowledge({ now: () => 100 });
  const rows = await knowledge.load([
    {roleId:'investigator',kind:'bluff'},{roleId:'Investigator',kind:'bluff'},
    {roleId:'saint',kind:'play'},{roleId:'unknown',kind:'play'},{roleId:'Imp',kind:'bluff'},
  ], call);
  expect(rows.map(r => r.roleId)).toEqual(['investigator','saint']);
  expect(rows[0]).toMatchObject({format:'assertion-packages',paragraphRefs:[expect.stringMatching(/^Investigator\.bluff\./)],
    source:{revisionId:6197},paragraphs:[expect.stringContaining('具体爪牙角色')]});
  expect(rows[0]?.knowledgeVersion).toBe(rows[1]?.knowledgeVersion);
  expect(fetch).not.toHaveBeenCalled();
});

it('omits expired, cancelled, disposed or unknown-version work', async () => {
  const query = [{roleId:'saint',kind:'play' as const}];
  const knowledge = createPlayerWikiKnowledge({ now: () => 200 });
  await expect(knowledge.load(query,call)).resolves.toEqual([]);
  await expect(knowledge.load(query,{ deadlineAt: 300, signal: AbortSignal.abort() })).resolves.toEqual([]);
  knowledge.dispose();
  await expect(knowledge.load(query,{...call,deadlineAt:300})).resolves.toEqual([]);
  await expect(createPlayerWikiKnowledge({now:()=>100,version:'old'}).load(query,call)).resolves.toEqual([]);
});
