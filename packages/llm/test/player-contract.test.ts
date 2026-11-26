import { describe, expect, it } from 'vitest';
import { buildTurnContract, parseTurnOutput } from '../src/player/contract.js';
import { applyStatePatch, createInitialPlayerState } from '../src/player/state.js';
import type { PlayerActionTask, PlayerSpeechTask } from '../src/player/types.js';

const scope = { seats: [1, 2, 4], roleIds: ['empath', 'imp'] };
const initial = () => createInitialPlayerState([2, 4], { cardId: 'pink-elf' });
const speech: PlayerSpeechTask = { kind: 'speech', channel: 'direct', to: 4, trigger: 'reply' };
const publicSpeech: PlayerSpeechTask = { kind: 'speech', channel: 'public', trigger: 'opening' };
const vote: PlayerActionTask = { kind: 'vote', nominator: 2, nominee: 4, canRaise: true, isDead: true, deadVoteAvailable: true };
const planned = { roleId: 'empath', why: 'blend', stage: 'planned' } as const;

describe('parseTurnOutput', () => {
  it('returns a detached draft without advancing any state', () => {
    const before = initial();
    const raw = {
      update: { memory: { suspicion: { 4: '高度怀疑' }, realRole: { 4: { candidates: [{ role: 'imp', sure: '较高' }] } } } },
      answer: { silent: true },
    };
    const draft = parseTurnOutput(raw, speech, before, scope);
    expect(draft).toEqual(raw);
    raw.update.memory.realRole[4].candidates[0]!.sure = '极低';
    raw.update.memory.suspicion[4] = '高度信任';
    expect(before).toEqual(initial());
    const committed = applyStatePatch(before, draft.update, scope);
    expect(committed.memory.suspicion[4]).toBe('高度怀疑');
    expect(committed.memory.realRole[4]?.candidates).toEqual([{ role: 'imp', sure: '较高' }]);
    expect(draft.update.memory?.realRole?.[4]?.candidates).toEqual([{ role: 'imp', sure: '较高' }]);
  });

  it('accepts the full wrapper for a qualified action', () => {
    const answer = { kind: 'vote', raised: true, useDeadVote: true };
    expect(parseTurnOutput({ update: {}, answer }, vote, initial(), scope)).toEqual({ update: {}, answer });
  });

  it('copies each bubble and public seat mention into the validated draft', () => {
    const raw = { update: {}, answer: { say: ['请听这一点。', '还有一个问题。'], mentions: [4, 2] } };
    const validated = parseTurnOutput(raw, publicSpeech, initial(), { ...scope, maxBubbles: 2 });
    raw.answer.say[0] = '已改写';
    raw.answer.mentions[0] = 99;
    expect(validated.answer).toEqual({ say: ['请听这一点。', '还有一个问题。'], mentions: [4, 2] });
  });

  it('enforces the supplied card limit and defaults to an absolute cap of two bubbles', () => {
    const raw = { update: {}, answer: { say: ['甲', '乙'] } };
    expect(parseTurnOutput(raw, speech, initial(), scope)).toEqual(raw);
    expect(() => parseTurnOutput(raw, speech, initial(), { ...scope, maxBubbles: 1 })).toThrow();
    expect(() => parseTurnOutput({ ...raw, answer: { say: ['甲', '乙', '丙'] } }, speech, initial(), scope)).toThrow();
  });

  it.each([[], [2, 2], [3], [1.5], ['2'], [1, 2, 4]].map(mentions => ({ mentions })))(
    'rejects invalid public mentions $mentions', ({ mentions }) => {
      expect(() => parseTurnOutput({ update: {}, answer: { say: ['甲'], mentions } }, publicSpeech, initial(), scope)).toThrow();
    },
  );

  it('rejects mentions in direct speech even for otherwise authorized seats', () => {
    expect(() => parseTurnOutput({ update: {}, answer: { say: ['甲'], mentions: [4] } }, speech, initial(), scope)).toThrow();
  });

  it.each([
    { before: null, fields: planned, normalized: planned, result: planned },
    { before: null, fields: { ...planned, exit: { when: '对跳时' } },
      normalized: { ...planned, exit: { when: '对跳时' } }, result: { ...planned, exit: { when: '对跳时' } } },
    { before: null, fields: { ...planned, reading: null, exit: null }, normalized: planned, result: planned },
    { before: { ...planned, reading: '一名邪恶', exit: { line: '退水' } },
      fields: { stage: 'claimed', reading: null, exit: null }, normalized: { stage: 'claimed' },
      result: { ...planned, stage: 'claimed', reading: '一名邪恶', exit: { line: '退水' } } },
    { before: { ...planned, reading: '一名邪恶', exit: { line: '退水' } },
      fields: { ...planned, roleId: 'imp', reading: null, exit: null }, normalized: { ...planned, roleId: 'imp' },
      result: { ...planned, roleId: 'imp' } },
  ] as const)('parses optional bluff metadata and treats explicit null as omission %#', ({ before, fields, normalized, result }) => {
    const previous = applyStatePatch(initial(), { strategy: { bluff: before } }, scope);
    const draft = parseTurnOutput({ update: { strategy: { bluff: fields } }, answer: { silent: true } }, speech, previous, scope);
    expect(draft.update.strategy?.bluff).toStrictEqual(normalized);
    expect(applyStatePatch(previous, draft.update, scope).strategy.bluff).toStrictEqual(result);
  });

  it.each([
    { why: 'blend', stage: 'planned' },
    { roleId: 'empath', stage: 'planned' },
    { roleId: 'empath', why: 'blend' },
    { ...planned, roleId: 'unknown' },
    { ...planned, why: 'unknown' },
    { ...planned, stage: 'unknown' },
    { ...planned, reading: 1 },
    { ...planned, exit: { when: null } },
    { ...planned, exit: { line: 1 } },
    { ...planned, exit: { how: 'unknown' } },
    { ...planned, exit: { extra: '未授权' } },
    { ...planned, exit: [] },
  ])('rejects invalid required or supplied optional bluff fields %#', bluff => {
    expect(() => parseTurnOutput({ update: { strategy: { bluff } }, answer: { silent: true } }, speech, initial(), scope)).toThrow();
  });

  it.each([
    { answer: { silent: true } },
    { update: {} },
    { update: null, answer: { silent: true } },
    { update: [], answer: { silent: true } },
    { update: { memory: { focusEvidenceIds: [] } }, answer: { silent: true } },
    { update: { memory: { suspicion: { 3: '高度怀疑' } } }, answer: { silent: true } },
    {
      update: { memory: { realRole: { 4: { candidates: [{ role: 'imp', sure: '极低' }, { role: 'imp', sure: '极高' }] } } } },
      answer: { silent: true },
    },
    { update: { strategy: { bluff: { roleId: 'empath', stage: 'planned' } } }, answer: { silent: true } },
    { update: {}, answer: { silent: true }, requestId: 'host-only' },
    { update: {}, answer: { say: '甲', followUps: ['乙'] } },
    { update: {}, intent: { kind: 'silent' }, memo: {} },
    { say: '甲', suspect: { 4: 0.85 } },
  ])('rejects an invalid turn envelope or patch %#', output => {
    expect(() => parseTurnOutput(output, speech, initial(), scope)).toThrow();
  });

  it('rejects an unauthorized action even when its patch would be valid', () => {
    const before = initial();
    expect(() => parseTurnOutput({
      update: { memory: { suspicion: { 4: '高度怀疑' } } },
      answer: { kind: 'vote', raised: true, useDeadVote: false },
    }, vote, before, scope)).toThrow();
    expect(before).toEqual(initial());
  });
});

describe('buildTurnContract', () => {
  it('advertises a strict JSON Schema with the two mandatory blocks and exact suspicion labels', () => {
    const schema = buildTurnContract(speech, initial(), scope);
    expect(JSON.parse(JSON.stringify(schema))).toMatchObject({
      type: 'object', additionalProperties: false, required: ['update', 'answer'],
      $defs: {
        confidence: { enum: ['极低', '较低', '中等', '较高', '极高'] },
        seat: { enum: [1, 2, 4] }, seatKey: { enum: ['1', '2', '4'] }, roleId: { enum: ['empath', 'imp'] },
      },
      properties: {
        update: { properties: {
          memory: { properties: {
            ownInfoTrust: { $ref: '#/$defs/confidence' },
            realRole: { propertyNames: { $ref: '#/$defs/seatKey' } },
            links: { items: { properties: {
              a: { $ref: '#/$defs/seat' }, b: { $ref: '#/$defs/seat' }, strength: { $ref: '#/$defs/confidence' },
            } } },
            suspicion: {
              propertyNames: { $ref: '#/$defs/seatKey' },
              additionalProperties: { enum: ['高度怀疑', '有些怀疑', '中立', '比较信任', '高度信任'] },
            },
          } },
          strategy: { properties: {
            bluff: { oneOf: [{ type: 'null' }, { properties: { roleId: { $ref: '#/$defs/roleId' } } }] },
            push: { oneOf: [{ type: 'null' }, { properties: { target: { $ref: '#/$defs/seat' } } }] },
          } },
        } },
        answer: { oneOf: [
          { type: 'object', additionalProperties: false, required: ['say'], properties: {
            say: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string', minLength: 1, maxLength: 300 } },
          } },
          { type: 'object', additionalProperties: false, required: ['silent'], properties: { silent: { const: true } } },
        ] },
      },
    });
  });

  it('advertises the persona limit in both channels and optional unique table-seat mentions only in public', () => {
    const limitedScope = { ...scope, maxBubbles: 1 } as const;
    const direct = buildTurnContract(speech, initial(), limitedScope).properties.answer;
    const publicAnswer = buildTurnContract(publicSpeech, initial(), limitedScope).properties.answer;
    expect(direct).toHaveProperty('oneOf.0.properties.say.maxItems', 1);
    expect(direct).not.toHaveProperty('oneOf.0.properties.mentions');
    expect(publicAnswer).toMatchObject({ oneOf: [
      { required: ['say'], properties: { say: { maxItems: 1 }, mentions: {
        type: 'array', minItems: 1, maxItems: 2, uniqueItems: true, items: { $ref: '#/$defs/seat' },
      } } },
      { required: ['silent'] },
    ] });
  });

  it('advertises a bounded candidate list with shared role and confidence definitions', () => {
    const schema = buildTurnContract(speech, initial(), scope);
    const { realRole } = schema.properties.update.properties.memory.properties;
    expect(realRole.additionalProperties).toHaveProperty('properties.candidates', {
      type: 'array', maxItems: 2,
      items: {
        type: 'object', additionalProperties: false, required: ['role', 'sure'],
        properties: { role: { $ref: '#/$defs/roleId' }, sure: { $ref: '#/$defs/confidence' } },
      },
    });
  });

  it('keeps the current bluff role separate from replacements in the contract', () => {
    const previous = applyStatePatch(initial(), { strategy: { bluff: {
      roleId: 'empath', why: 'cover', stage: 'planned', exit: { when: '明天', line: '说明' },
    } } }, scope);
    const { bluff } = buildTurnContract(speech, previous, scope).properties.update.properties.strategy.properties;
    expect(bluff).toMatchObject({ oneOf: [
      { type: 'null' },
      { properties: { roleId: { const: 'empath' } } },
      {
        required: ['roleId', 'why', 'stage'],
        properties: { roleId: { $ref: '#/$defs/roleId', not: { const: 'empath' } } },
      },
    ] });
  });

  it('advertises the same optional, nullable metadata for new, existing and replaced bluffs', () => {
    const before = applyStatePatch(initial(), { strategy: { bluff: planned } }, scope);
    const empty = buildTurnContract(speech, initial(), scope).properties.update.properties.strategy.properties.bluff;
    const current = buildTurnContract(speech, before, scope).properties.update.properties.strategy.properties.bluff;
    const reading = { oneOf: [{ type: 'null' }, { type: 'string' }] };
    const exit = { oneOf: [{ type: 'null' }, {
      type: 'object', additionalProperties: false,
      properties: { when: { type: 'string' }, line: { type: 'string' }, how: { enum: ['jam', 'counter', 'pass'] } },
    }] };
    for (const [schema, branch, required] of [
      [empty, 1, ['roleId', 'why', 'stage']], [current, 1, undefined], [current, 2, ['roleId', 'why', 'stage']],
    ] as const) {
      expect(schema).toHaveProperty(`oneOf.${branch}.properties.reading`, reading);
      expect(schema).toHaveProperty(`oneOf.${branch}.properties.exit`, exit);
      if (required === undefined) expect(schema).not.toHaveProperty(`oneOf.${branch}.required`);
      else expect(schema).toHaveProperty(`oneOf.${branch}.required`, required);
    }
  });

  it('advertises only lawful shapes for dead votes, skips and empty selections', () => {
    const answerFor = (task: PlayerActionTask) => buildTurnContract(task, initial(), scope).properties.answer;
    expect(answerFor({ ...vote, deadVoteAvailable: false })).toMatchObject({
      properties: { kind: { const: 'vote' }, raised: { const: false }, useDeadVote: { const: false } },
    });
    expect(answerFor(vote)).toMatchObject({ oneOf: [
      { properties: { raised: { const: true }, useDeadVote: { const: true } } },
      { properties: { raised: { const: false }, useDeadVote: { const: false } } },
    ] });
    expect(answerFor({ kind: 'chooseRole', candidates: ['empath'], allowSkip: true })).toMatchObject({
      properties: { kind: { const: 'chooseRole' }, roleId: { enum: ['empath', null] } },
    });
    expect(answerFor({ kind: 'choosePlayers', candidates: [], min: 0, max: 0 })).toMatchObject({
      properties: { seats: { type: 'array', minItems: 0, maxItems: 0, uniqueItems: true, items: false } },
    });
  });
});
