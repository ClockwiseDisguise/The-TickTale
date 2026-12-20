import { z } from 'zod';
import { identifierSchema, roomCodeSchema } from '../schemas/common.js';

// 独立于游戏快照。身份、发言资格和订阅源都不能由网页指定。
const id = z.number().int().positive().safe();
const peer = z.uuid();
const parameters = z.record(z.string(), z.unknown());
const join = z.strictObject({ id, action: z.literal('join'), roomId: roomCodeSchema });
const operations = [
  z.strictObject({ id, action: z.literal('listen'), rtpCapabilities: parameters }),
  z.strictObject({ id, action: z.literal('connect'), direction: z.enum(['send', 'recv']), dtlsParameters: parameters }),
  z.strictObject({ id, action: z.literal('produce'), rtpParameters: parameters }),
  z.strictObject({ id, action: z.literal('mute') }),
  z.strictObject({ id, action: z.literal('resume'), consumerId: identifierSchema }),
] as const;
export const voiceRequest = z.discriminatedUnion('action', [join, ...operations]);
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
export const voiceEvent = z.union([media, z.strictObject({
  type: z.literal('roster'), self: peer, canSpeak: z.boolean(),
  members: z.array(z.strictObject({ peer, accountId: identifierSchema })).max(64),
})]);
export type VoiceEvent = z.infer<typeof voiceEvent>;
