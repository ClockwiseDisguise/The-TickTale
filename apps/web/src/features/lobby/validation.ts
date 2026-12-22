import { ROOM_CODE_LENGTH, ROOM_KEY_MAX_LENGTH, ROOM_KEY_MIN_LENGTH, ROOM_TITLE_MAX_CODE_POINTS, isRoomCode, isRoomKey, normalizeRoomTitle } from '@ticktale/core';

export const validateRoomTitle = (value: string): string | undefined => normalizeRoomTitle(value) === null
  ? `房间名称需为 1–${ROOM_TITLE_MAX_CODE_POINTS} 个可见字符，且不能为空`
  : undefined;
export const validateRoomKey = (value: string): string | undefined => !isRoomKey(value)
  ? `房间密钥需为 ${ROOM_KEY_MIN_LENGTH}–${ROOM_KEY_MAX_LENGTH} 位字母、数字或常用符号`
  : undefined;
export const validateRoomCode = (value: string): string | undefined => !isRoomCode(value)
  ? `请输入 ${ROOM_CODE_LENGTH} 位数字的房间 ID`
  : undefined;
export const joinFailureState = (error: string, value: {code: string; key: string}) => ({
  ...value,
  key: error === 'wrong-room-key' ? '' : value.key,
  focus: error === 'wrong-room-key' || error === 'room-key-required' ? 'key' : error === 'room-not-found' ? 'code' : undefined,
});
