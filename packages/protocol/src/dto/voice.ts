import { z } from 'zod';
import { identifierSchema, roomCodeSchema } from '../schemas/common.js';

// 独立于游戏快照。身份、发言资格和订阅源都不能由网页指定。
const id = z.number().int().positive().safe();
const peer = z.uuid();
const parameters = z.record(z.string(), z.unknown());
const join = z.strictObject({ id, action: z.literal('join'), roomId: roomCodeSchema, callId: z.uuid().optional() });
const conversationCommands = [
  z.strictObject({ id, action: z.literal('watch'), roomId: roomCodeSchema }),
  z.strictObject({ id, action: z.literal('invite'), targetId: identifierSchema }),
  z.strictObject({ id, action: z.literal('accept'), callId: z.uuid() }),
  z.strictObject({ id, action: z.literal('end'), callId: z.uuid() }),
] as const;
const operations = [
  z.strictObject({ id, action: z.literal('listen'), rtpCapabilities: parameters }),
  z.strictObject({ id, action: z.literal('connect'), direction: z.enum(['send', 'recv']), dtlsParameters: parameters }),
  z.strictObject({ id, action: z.literal('produce'), rtpParameters: parameters }),
  z.strictObject({ id, action: z.literal('mute') }),
  z.strictObject({ id, action: z.literal('resume'), consumerId: identifierSchema }),
] as const;
export const voiceRequest = z.discriminatedUnion('action', [join, ...conversationCommands, ...operations]);
export type VoiceRequest = z.infer<typeof voiceRequest>;
export type VoiceOperation = WithoutId<VoiceRequest>;
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

// 一条控制连接对应一桌，北京只认识本次连接生成的临时 peer。
export const voiceControl = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('join'), id, peer, canSpeak: z.boolean() }),
  z.strictObject({ action: z.literal('leave'), peer }),
  z.strictObject({ action: z.literal('renew') }),
  ...operations.map(op => op.extend({ peer })),
]);
export type VoiceControl = z.infer<typeof voiceControl>;
const media = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('result'), id, data: parameters }),
  z.strictObject({ type: z.literal('consumer'), source: peer, consumerId: identifierSchema, producerId: identifierSchema, rtpParameters: parameters }),
  z.strictObject({ type: z.literal('closed'), consumerId: identifierSchema }),
  z.strictObject({ type: z.literal('failed') }),
]);
export type VoiceMedia = z.infer<typeof media>;
export const voiceDelivery = z.strictObject({ peer, message: media });
const pairs = z.array(z.tuple([identifierSchema, identifierSchema])).max(32);
const conversations = z.strictObject({
  type: z.literal('conversations'), pairs,
  call: z.strictObject({
    id: z.uuid(), otherId: identifierSchema, stage: z.enum(['outgoing', 'incoming', 'connecting', 'active']),
  }).optional(),
  notice: z.string().optional(),
});
export type Conversations = z.infer<typeof conversations>;
export const voiceEvent = z.union([media, conversations, z.strictObject({
  type: z.literal('roster'), self: peer, canSpeak: z.boolean(),
  members: z.array(z.strictObject({ peer, accountId: identifierSchema })).max(64),
})]);
export type VoiceEvent = z.infer<typeof voiceEvent>;

// Management projections contain aggregate room counts only. Never expose peer or transport data.
export const voiceSettings = z.strictObject({
  enabled: z.boolean(),
  scope: z.enum(['all', 'selected']),
  roomIds: z.array(roomCodeSchema).max(500).refine(ids => new Set(ids).size === ids.length),
  allowSpectators: z.boolean(),
  allowHostControl: z.boolean(),
  maxRooms: z.number().int().min(1).max(64),
  maxMembers: z.number().int().min(1).max(64),
  warningMbps: z.number().min(0.1).max(100000),
}).refine(s => !s.enabled || s.scope === 'all' || s.roomIds.length > 0);
export type VoiceSettings = z.infer<typeof voiceSettings>;
export const voiceUpdate = z.strictObject({ revision: z.uuid(), settings: voiceSettings });
export type VoiceUpdate = z.infer<typeof voiceUpdate>;
export const voiceRoomAction = z.strictObject({ roomId: roomCodeSchema, createdAt: z.int().nonnegative(), paused: z.boolean() });
export type VoiceRoomAction = z.infer<typeof voiceRoomAction>;
export const voiceRoomAccess = z.strictObject({
  enabled: z.boolean(), pairs: pairs.optional(), hostControl: z.strictObject({ createdAt: z.int(), paused: z.boolean() }).optional(),
});
export type VoiceRoomAccess = z.infer<typeof voiceRoomAccess>;
export const relayMetrics = z.strictObject({
  cpuPercent: z.number().min(0).max(100).nullable(),
  usedBytes: z.number().nonnegative(), totalBytes: z.number().positive(),
  outboundMbps: z.number().nonnegative().nullable(),
});
export const voiceDashboard = voiceUpdate.extend({
  storage: z.enum(['legacy', 'saved', 'memory', 'error']),
  relay: relayMetrics.extend({ rttMs: z.int().nonnegative() }).nullable(),
  rooms: z.array(z.strictObject({
    roomId: roomCodeSchema, createdAt: z.int(), title: z.string(), members: z.int().nonnegative(),
    adminPaused: z.boolean(), hostPaused: z.boolean(),
  })),
});
export type VoiceDashboard = z.infer<typeof voiceDashboard>;
