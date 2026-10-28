import { describe, expect, it } from 'vitest';
import { validateEmail, validateUsername, validateDisplayName, validatePassword, validateConfirmation, validateCaptcha, validateAvatar, lockDeadlineForIdentifier } from '../src/features/account/validation';
import { validateRoomTitle, validateRoomKey, validateRoomCode, joinFailureState } from '../src/features/lobby/validation';

describe('account requirement validation', () => {
  it('rejects malformed and overlong emails while allowing plus addressing', () => {
    expect(validateEmail('reader+game@example.com')).toBeUndefined();
    expect(validateEmail('not-an-email')).toBeTruthy();
    expect(validateEmail(`${'a'.repeat(250)}@test.com`)).toBeTruthy();
  });
  it('accepts a digit-first four-character username and rejects non-ASCII or out-of-range input', () => {
    expect(validateUsername('1_ab')).toBeUndefined();
    for (const input of ['abc', 'a'.repeat(21), '全角名号', 'john doe']) expect(validateUsername(input)).toBeTruthy();
  });
  it('counts Chinese display names and refuses whitespace or punctuation', () => {
    expect(validateDisplayName('钟楼旅人_1')).toBeUndefined();
    for (const input of [' ', '甲', '名'.repeat(17), '名字!']) expect(validateDisplayName(input)).toBeTruthy();
  });
  it('requires every password class without silently trimming the password', () => {
    expect(validatePassword('Ticktale1')).toBeUndefined();
    for (const input of ['short1A', 'lowercase1', 'UPPERCASE1', 'NoDigitsHere', 'Ticktale1 ', `Aa1${'a'.repeat(30)}`]) expect(validatePassword(input)).toBeTruthy();
    expect(validateConfirmation('Ticktale1', 'Ticktale1 ')).toBeTruthy();
  });
  it('accepts only four to six alphanumeric captcha characters', () => {
    expect(validateCaptcha('aB23')).toBeUndefined();
    for (const input of ['', 'ABC', 'ABCDEFG', '12#45']) expect(validateCaptcha(input)).toBeTruthy();
  });
  it('refuses disguised and oversized avatar uploads before reading them', () => {
    expect(validateAvatar({ type: 'image/webp', size: 2 * 1024 * 1024 })).toBeUndefined();
    expect(validateAvatar({ type: 'image/svg+xml', size: 200 })).toBeTruthy();
    expect(validateAvatar({ type: 'image/png', size: 2 * 1024 * 1024 + 1 })).toBeTruthy();
  });
  it('does not disable a different account when the previous login was locked', () => {
    const lock = { identifier: 'Traveler', until: 90_000 };
    expect(lockDeadlineForIdentifier(lock, 'another_user')).toBe(0);
    expect(lockDeadlineForIdentifier(lock, ' traveler ')).toBe(90_000);
    expect(lockDeadlineForIdentifier(null, 'traveler')).toBe(0);
  });
});

describe('lobby requirement validation', () => {
  it('requires a visible room title of at most twenty characters', () => {
    expect(validateRoomTitle('今夜，钟声响起')).toBeUndefined();
    for (const input of ['', '   ', 'a'.repeat(21)]) expect(validateRoomTitle(input)).toBeTruthy();
  });
  it('distinguishes create-key constraints from a six-digit room code', () => {
    expect(validateRoomKey('Night-26')).toBeUndefined();
    expect(validateRoomKey('abc')).toBeTruthy();
    expect(validateRoomKey('密码1234')).toBeTruthy();
    expect(validateRoomCode('012345')).toBeUndefined();
    for (const input of ['12345', '1234567', '123a56']) expect(validateRoomCode(input)).toBeTruthy();
  });
  it('clears and focuses only the key on an incorrect-key response', () => {
    expect(joinFailureState('wrong-room-key', { code: '012345', key: 'wrong' })).toEqual({ code: '012345', key: '', focus: 'key' });
    expect(joinFailureState('room-not-found', { code: '012345', key: 'keep' })).toEqual({ code: '012345', key: 'keep', focus: 'code' });
    expect(joinFailureState('room-full', { code: '012345', key: 'keep' })).toEqual({ code: '012345', key: 'keep', focus: undefined });
  });
});
