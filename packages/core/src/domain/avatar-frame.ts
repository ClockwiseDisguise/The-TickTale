import { ASSET_ID_PATTERN, MAX_ASSET_NAME_LENGTH } from './asset.js';

/** 头像框素材的线上上限；与其它装扮素材共用同一组名称与 id 规则。 */
export const MAX_AVATAR_FRAME_NAME_LENGTH = MAX_ASSET_NAME_LENGTH;
/** 素材 id 由服务端生成；形状与通用 identifier 一致。 */
export const AVATAR_FRAME_ID_PATTERN = ASSET_ID_PATTERN;
