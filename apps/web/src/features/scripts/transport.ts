import {
  customScriptListResponseSchema, customScriptResponseSchema, importCustomScriptResponseSchema,
  scriptPreferencesSchema, type ScriptPreferences,
  type CreateCustomScriptRequest, type CustomScriptDto, type UpdateCustomScriptRequest,
} from '@ticktale/protocol';
import { http } from '../../shared/network';

const id = encodeURIComponent;
/** 账号最多持有 50 条引用，一页取满即可覆盖整个剧本库，无需分页。 */
const PAGE_LIMIT = 50;

export const scriptsApi = {
  preferences: async () => scriptPreferencesSchema.parse(await http('/scripts/preferences')),
  savePreferences: async (next: ScriptPreferences, previous: ScriptPreferences) =>
    scriptPreferencesSchema.parse(await http('/scripts/preferences', { ...next, previous }, 'PUT')),
  list: async (): Promise<CustomScriptDto[]> => (await customScriptListResponseSchema.parse(await http(`/scripts?offset=0&limit=${PAGE_LIMIT}`))).items,
  get: async (scriptId: string): Promise<CustomScriptDto> => (await customScriptResponseSchema.parse(await http(`/scripts/${id(scriptId)}`))).script,
  create: async (input: CreateCustomScriptRequest): Promise<CustomScriptDto> =>
    (await customScriptResponseSchema.parse(await http('/scripts', input))).script,
  update: async (scriptId: string, input: UpdateCustomScriptRequest): Promise<CustomScriptDto> =>
    (await customScriptResponseSchema.parse(await http(`/scripts/${id(scriptId)}`, input, 'PATCH'))).script,
  importRef: async (scriptId: string) => importCustomScriptResponseSchema.parse(await http(`/scripts/${id(scriptId)}/import`, {})),
  removeRef: async (scriptId: string): Promise<void> => { await http(`/scripts/${id(scriptId)}`, undefined, 'DELETE', true, true); },
};
