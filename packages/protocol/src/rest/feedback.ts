import { z } from 'zod';
import { identifierSchema } from '../schemas/common.js';

export const feedbackKinds = { feature: '新功能', bug: 'Bug', role: '建议添加角色' };
export const feedbackStatuses = { pending: '待处理', working: '处理中', done: '已完成', declined: '未采纳' };
export const feedbackSorts = { newest: '最新发布', oldest: '最早发布', likes: '点赞最多' };
export const feedbackQuerySchema = z.object({
  kind: z.enum(['feature', 'bug', 'role']).optional(),
  status: z.enum(['pending', 'working', 'done', 'declined']).optional(),
  sort: z.enum(['newest', 'oldest', 'likes']).optional(),
});
export type FeedbackQuery = z.infer<typeof feedbackQuerySchema>;
export const feedbackActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), kind: z.enum(['feature', 'bug', 'role']), content: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal('like'), id: identifierSchema, liked: z.boolean() }),
  z.object({ action: z.literal('mark'), id: identifierSchema, status: z.enum(['pending', 'working', 'done', 'declined']) }),
  z.object({ action: z.literal('remove'), id: identifierSchema }),
  z.object({ action: z.literal('block'), id: identifierSchema, blocked: z.boolean() }),
]);
export type FeedbackAction = z.infer<typeof feedbackActionSchema>;
export interface FeedbackPage {
  items: {
    id: string; displayName: string; mine: boolean; userId?: string;
    kind: keyof typeof feedbackKinds; content: string; status: keyof typeof feedbackStatuses;
    createdAt: number; likes: number; liked: boolean;
  }[];
  next: string | null;
  pageSize: number; pending: number; limit: number; blocked: boolean; more: boolean;
  bans: { userId: string; displayName: string }[];
}
