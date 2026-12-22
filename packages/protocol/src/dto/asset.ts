import { z } from 'zod';
import { identifierSchema, identifierSource, visibleTextSchema } from '../schemas/common.js';

/** 解码上限 2MB 的 base64 再加前缀后的长度；只做网络层体积兜底，格式与文件头由 accounts 裁定。 */
export const ASSET_DATA_URL_MAX_LENGTH = 2_800_000;

/** 素材图片 Data URL 的公共形状；允许的图片格式由各素材裁定。 */
export function assetDataUrlSchema(formats: readonly string[]) {
  return z.string().max(ASSET_DATA_URL_MAX_LENGTH)
    .regex(new RegExp(`^data:image/(?:${formats.join('|')});base64,[A-Za-z0-9+/]+={0,2}$`));
}

/** 素材独立资源 URL：路径带内容版本，客户端可长期缓存；格式由各素材裁定。 */
export function assetUrlSchema(kind: string, extensions: readonly string[]) {
  return z.string().max(192)
    .regex(new RegExp(`^/api/${kind}/${identifierSource}/[0-9a-f]{16}\\.(?:${extensions.join('|')})$`));
}

/** 目录条目公共字段：停用素材仍返回，供已入房成员继续按冻结 id 渲染。 */
export function assetCatalogEntrySchema<TUrl extends z.ZodType>(urlSchema: TUrl, maxNameLength: number) {
  return z.strictObject({
    id: identifierSchema,
    name: visibleTextSchema(maxNameLength),
    url: urlSchema,
    disabled: z.boolean(),
  });
}
