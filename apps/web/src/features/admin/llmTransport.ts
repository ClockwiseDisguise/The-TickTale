import { llmRequestDetailSchema, llmRequestListSchema, llmUsageSummarySchema } from '@ticktale/protocol';
import { http } from '../../shared/network';

export const readGameAiUsage = async (id: string) => llmUsageSummarySchema.parse(await http('/admin/games/' + encodeURIComponent(id) + '/ai-usage'));

export const listAttempts = async (search: string) => llmRequestListSchema.parse(await http('/admin/llm-requests' + search));
export const readAttempt = async (id: string, download = false) => llmRequestDetailSchema.parse(
  await http('/admin/llm-requests/' + encodeURIComponent(id) + (download ? '/export' : '')),
);
