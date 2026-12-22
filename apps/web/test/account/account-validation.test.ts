import { describe, expect, it } from 'vitest';
import { validateDisplayName, validateAvatar, MAX_AVATAR_UPLOAD_BYTES } from '../../src/features/account/validation';
import { validateRoomTitle, validateRoomKey, validateRoomCode, joinFailureState } from '../../src/features/lobby/validation';

describe('account requirement validation', () => {
  it('accepts visible Unicode names and rejects controls and excessive length',()=>{for(const name of ['甲','旅人 !','Moon 🌙'])expect(validateDisplayName(name)).toBeUndefined();for(const name of [' ','a'.repeat(25),'名字\n'])expect(validateDisplayName(name)).toBeTruthy();});
  it('refuses disguised and oversized avatar uploads before reading them', () => {
    expect(validateAvatar({ type: 'image/webp', size: MAX_AVATAR_UPLOAD_BYTES })).toBeUndefined();
    expect(validateAvatar({ type: 'image/svg+xml', size: 200 })).toBeTruthy();
    expect(validateAvatar({ type: 'image/png', size: MAX_AVATAR_UPLOAD_BYTES + 1 })).toBeTruthy();
  });

});

describe('lobby requirement validation', () => {
  it('requires a visible room title within the shared limit', () => {
    expect(validateRoomTitle('今夜，钟声响起')).toBeUndefined();
    expect(validateRoomTitle('a'.repeat(64))).toBeUndefined();
    expect(validateRoomTitle('a'.repeat(20) + '。')).toBeUndefined();
    expect(validateRoomTitle('<script>')).toBeUndefined();
    for (const input of ['', '   ', 'a'.repeat(65), '坏\n名字', '\u200b暗号']) expect(validateRoomTitle(input)).toBeTruthy();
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
