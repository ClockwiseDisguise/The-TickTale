import { describe, expect, it } from 'vitest';
import { buildTurnContract, parseTurnOutput } from '../src/player/contract.js';
import { applyStatePatch, createInitialPlayerState } from '../src/player/state.js';
import type { PlayerActionTask, PlayerSpeechTask } from '../src/player/types.js';

const scope = { seats: [1, 2, 4], roleIds: ['empath', 'imp'] };
const initial = () => createInitialPlayerState([2, 4], { cardId: 'pink-elf' });
const speech: PlayerSpeechTask = { kind: 'speech', channel: 'direct', to: 4, trigger: 'reply' };
const vote: PlayerActionTask = { kind: 'vote', nominator: 2, nominee: 4, canRaise: true, isDead: true, deadVoteAvailable: true };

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
          { type: 'object', additionalProperties: false, required: ['say'], properties: { say: { type: 'string', minLength: 1, maxLength: 300 } } },
          { type: 'object', additionalProperties: false, required: ['silent'], properties: { silent: { const: true } } },
        ] },
      },
    });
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
        required: ['roleId', 'why', 'stage', 'exit'],
        properties: { roleId: { $ref: '#/$defs/roleId', not: { const: 'empath' } } },
      },
    ] });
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
