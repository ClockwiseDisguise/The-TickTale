import { llmRequestDetailSchema, llmRequestListSchema } from '@ticktale/protocol';
import { http } from '../../shared/network';

export const listAttempts = async (search: string) => llmRequestListSchema.parse(await http('/admin/llm-requests' + search));
export const readAttempt = async (id: string, download = false) => llmRequestDetailSchema.parse(
  await http('/admin/llm-requests/' + encodeURIComponent(id) + (download ? '/export' : '')),
);
