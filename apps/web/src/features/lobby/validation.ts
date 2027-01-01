import { getCopy } from '../../shared/i18n';
import { ROOM_CODE_LENGTH, ROOM_KEY_MAX_LENGTH, ROOM_KEY_MIN_LENGTH, ROOM_TITLE_MAX_CODE_POINTS, isRoomCode, isRoomKey, normalizeRoomTitle } from '@ticktale/core';

export const validateRoomTitle = (value: string): string | undefined => normalizeRoomTitle(value) === null
  ? getCopy().room.invalidTitle(ROOM_TITLE_MAX_CODE_POINTS)
  : undefined;
export const validateRoomKey = (value: string): string | undefined => !isRoomKey(value)
  ? getCopy().room.invalidKey(ROOM_KEY_MIN_LENGTH, ROOM_KEY_MAX_LENGTH)
  : undefined;
export const validateRoomCode = (value: string): string | undefined => !isRoomCode(value)
  ? getCopy().room.invalidCode(ROOM_CODE_LENGTH)
  : undefined;
export const joinFailureState = (error: string, value: {code: string; key: string}) => ({
  ...value,
  key: error === 'wrong-room-key' ? '' : value.key,
  focus: error === 'wrong-room-key' || error === 'room-key-required' ? 'key' : error === 'room-not-found' ? 'code' : undefined,
});
