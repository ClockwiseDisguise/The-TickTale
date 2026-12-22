import { ASSET_ID_PATTERN, ASSET_INT4_MAX, MAX_ASSET_NAME_LENGTH } from './asset.js';

/** 聊天气泡主题素材的线上上限；与其它装扮素材共用同一组名称与 id 规则。 */
export const MAX_BUBBLE_THEME_NAME_LENGTH = MAX_ASSET_NAME_LENGTH;
/** 素材 id 由服务端生成；形状与通用 identifier 一致。 */
export const BUBBLE_THEME_ID_PATTERN = ASSET_ID_PATTERN;
/** `bubble_themes` 的尺寸与缩放列都是 PostgreSQL int4。 */
export const BUBBLE_THEME_INT4_MAX = ASSET_INT4_MAX;
