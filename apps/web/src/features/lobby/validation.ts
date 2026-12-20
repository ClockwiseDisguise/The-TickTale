export const validateRoomTitle = (value: string): string | undefined => value.trim().length > 0 && [...value].length <= 20 && !/[\p{Cc}\p{Cf}<>]/u.test(value) ? undefined : '房间名称需为 1–20 个字符，且不能为空';
export const validateRoomKey = (value: string): string | undefined => /^[\x21-\x7e]{4,16}$/.test(value) ? undefined : '房间密钥需为 4–16 位字母、数字或常用符号';
export const validateRoomCode = (value: string): string | undefined => /^\d{6}$/.test(value) ? undefined : '请输入 6 位数字的房间 ID';
export const joinFailureState = (error: string, value: {code: string; key: string}) => ({
  ...value,
  key: error === 'wrong-room-key' ? '' : value.key,
  focus: error === 'wrong-room-key' || error === 'room-key-required' ? 'key' : error === 'room-not-found' ? 'code' : undefined,
});
