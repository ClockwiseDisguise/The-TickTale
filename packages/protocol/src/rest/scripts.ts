import { z } from 'zod';
import { customScriptNameSchema, customScriptRoleIdSchema, customScriptSchema } from '../dto/script.js';
import { identifierSchema } from '../schemas/common.js';

/** 与 accounts 的 MAX_CUSTOM_SCRIPTS 同源：账号持有上限、分页上限与单页条数一致。 */
export const SCRIPT_PAGE_LIMIT_MAX = 50;
const SCRIPT_PAGE_LIMIT_DEFAULT = 20;

/** 收藏和置顶各自保留排列顺序。收藏可同时包含内置剧本和账号持有的剧本，不受分页上限约束。 */
export const scriptPreferencesSchema = z.strictObject({
  favorites: z.array(identifierSchema),
  pinned: z.array(identifierSchema).max(6),
}).refine(({ favorites, pinned }) => {
  const ids = new Set(favorites);
  return ids.size === favorites.length && new Set(pinned).size === pinned.length
    && pinned.every(id => ids.has(id));
}, 'script lists must be unique and pins must be favorites');

export type ScriptPreferences = z.infer<typeof scriptPreferencesSchema>;
export const saveScriptPreferencesSchema = scriptPreferencesSchema.safeExtend({ previous: scriptPreferencesSchema.optional() });
export type SaveScriptPreferences = z.infer<typeof saveScriptPreferencesSchema>;

export const customScriptListQuerySchema = z.strictObject({
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.number().int().min(1).max(SCRIPT_PAGE_LIMIT_MAX).default(SCRIPT_PAGE_LIMIT_DEFAULT),
});

const scriptName = customScriptNameSchema;
const scriptRoles = z.array(customScriptRoleIdSchema).min(1).max(100);
const scriptPlayers = z.number().int().min(5).max(15);

export const createCustomScriptRequestSchema = z.strictObject({
  name: scriptName,
  roles: scriptRoles,
  minPlayers: scriptPlayers,
  maxPlayers: scriptPlayers,
});

export const updateCustomScriptRequestSchema = z.strictObject({
  name: scriptName.optional(),
  roles: scriptRoles.optional(),
  minPlayers: scriptPlayers.optional(),
  maxPlayers: scriptPlayers.optional(),
});

export const customScriptResponseSchema = z.strictObject({ script: customScriptSchema });
export const customScriptListResponseSchema = z.strictObject({ items: z.array(customScriptSchema).max(SCRIPT_PAGE_LIMIT_MAX) });
/** imported 区分新建引用与重复导入；两者都返回当前账号持有的剧本。 */
export const importCustomScriptResponseSchema = z.strictObject({ script: customScriptSchema, imported: z.boolean() });

export type CustomScriptListQuery = z.infer<typeof customScriptListQuerySchema>;
export type CreateCustomScriptRequest = z.infer<typeof createCustomScriptRequestSchema>;
export type UpdateCustomScriptRequest = z.infer<typeof updateCustomScriptRequestSchema>;
