/**
 * 聊天气泡主题素材的线上上限。名称规则与头像框一致，
 * 网络层（protocol）、领域层（accounts）与持久层共用同一组数值。
 */
export const MAX_BUBBLE_THEME_NAME_LENGTH = 24;
/** 素材 id 由服务端生成；形状与通用 identifier 一致。 */
export const BUBBLE_THEME_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/**
 * `bubble_themes` 的尺寸与缩放列都是 PostgreSQL int4；PNG 头却可以声明到 uint32。
 * 协议、领域与存储共用这个上限，避免内存仓库写入成功而数据库报数值越界。
 */
export const BUBBLE_THEME_INT4_MAX = 2_147_483_647;