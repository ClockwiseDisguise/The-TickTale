/**
 * 装扮素材共用的线上上限：头像框、气泡主题与卡背的名称长度和 id 形状一致，
 * 网络层（protocol）、领域层（accounts）与持久层共用同一组规则。
 */
export const MAX_ASSET_NAME_LENGTH = 24;
/** 素材 id 由服务端生成；形状与通用 identifier 一致。 */
export const ASSET_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/**
 * 素材尺寸与缩放列都是 PostgreSQL int4；PNG 头却可以声明到 uint32。
 * 协议、领域与存储共用这个上限，避免内存仓库写入成功而数据库报数值越界。
 */
export const ASSET_INT4_MAX = 2_147_483_647;
