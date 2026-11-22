/**
 * 头像框素材的线上上限。网络层（protocol）、领域层（accounts）与持久层共用，
 * 避免三处各写一份而逐渐漂移。
 */
export const MAX_AVATAR_FRAME_NAME_LENGTH = 24;
/** 素材 id 由服务端生成；形状与通用 identifier 一致。 */
export const AVATAR_FRAME_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
