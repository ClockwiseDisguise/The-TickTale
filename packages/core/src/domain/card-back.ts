import { ASSET_ID_PATTERN, ASSET_INT4_MAX, MAX_ASSET_NAME_LENGTH } from './asset.js';

/** 牌背素材的线上上限；与其它装扮素材共用同一组名称与 id 规则。 */
export const MAX_CARD_BACK_NAME_LENGTH = MAX_ASSET_NAME_LENGTH;
/** 素材 id 由服务端生成；形状与通用 identifier 一致。 */
export const CARD_BACK_ID_PATTERN = ASSET_ID_PATTERN;
/** `card_backs` 的宽高列是 PostgreSQL int4。 */
export const CARD_BACK_INT4_MAX = ASSET_INT4_MAX;
