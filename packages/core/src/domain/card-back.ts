/**
 * 牌背素材的线上上限。网络层（protocol）、领域层（accounts）与持久层共用，
 * 与头像框、气泡主题保持同一组名称与 id 规则。
 */
export const MAX_CARD_BACK_NAME_LENGTH = 24;
/** 素材 id 由服务端生成；形状与通用 identifier 一致。 */
export const CARD_BACK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/**
 * `card_backs` 的宽高列是 PostgreSQL int4；PNG 头可以声明到 uint32。
 * 协议、领域与存储共用这个上限，避免内存仓库写入成功而数据库越界。
 */
export const CARD_BACK_INT4_MAX = 2_147_483_647;
