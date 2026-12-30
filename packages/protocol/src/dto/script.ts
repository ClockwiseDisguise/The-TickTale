import { z } from 'zod';
import { identifierSchema, timestampSchema } from '../schemas/common.js';

/**
 * 剧本库的角色 id 是后端 RoleId 形状，上限 64；房间现有的 scriptSchema
 * 仍保持 1–128，不复用这份更窄的规则。
 */
export const customScriptRoleIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const NAME_MAX_CODE_POINTS = 64;
/** 与 accounts 保存路径、房间 normalizeScript 共用同一套可见字符规则。 */
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/**
 * 名称按去首尾空白后的可见 Unicode 码点计 1–64，与 accounts 的
 * MAX_CUSTOM_SCRIPT_NAME_CODE_POINTS 及房间剧本校验保持一致；zod 的 max
 * 数 UTF-16 单元，不能直接表达码点上限（64 个星形字符是 128 单元）。
 */
export const customScriptNameSchema = z.string().refine((value) => {
  const name = value.trim();
  const length = [...name].length;
  return length >= 1 && length <= NAME_MAX_CODE_POINTS && !UNSAFE_TEXT.test(name);
}, 'script name must be 1 to 64 visible code points');

/** 自定义剧本投影；held 表示当前账号是否持有引用（能否编辑、删除与房间选用）。 */
export const customScriptSchema = z.strictObject({
  origin: z.strictObject({
    publicationId: identifierSchema, revision: z.number().int().positive(), author: z.string(), publisher: z.string(),
  }).optional(),
  publication: z.strictObject({
    id: identifierSchema, revision: z.number().int().positive(), description: z.string(),
    status: z.enum(['published', 'withdrawn', 'removed']),
  }).optional(),
  id: identifierSchema,
  name: customScriptNameSchema,
  roles: z.array(customScriptRoleIdSchema).min(1).max(100),
  minPlayers: z.number().int().min(5).max(15),
  maxPlayers: z.number().int().min(5).max(15),
  creatorId: identifierSchema,
  creatorDisplayName: z.string().nullable(),
  refCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  derivedFromId: identifierSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  held: z.boolean(),
});

export type CustomScriptDto = z.infer<typeof customScriptSchema>;
