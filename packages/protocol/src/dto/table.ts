import { z } from 'zod';
import { MAX_TRAVELERS, STORYTELLER_SEAT, tableRole, tableRoles } from '@ticktale/core';
import { identifierSchema, roomCodeSchema, seatSchema, visibleTextSchema } from '../schemas/common.js';

const alignment = z.enum(['good', 'evil']);
const travelerId = identifierSchema.refine(id => !/^\d+$/.test(id), 'invalid traveler id');
const distinct = (values: readonly unknown[]) => new Set(values).size === values.length;
const seatList = z.array(seatSchema).max(20).refine(distinct);
const travelerRole = identifierSchema.refine(id => tableRole(id)?.category === 'traveler');
const roleList = z.array(identifierSchema.refine(id => tableRole(id)?.category === 'fabled')).max(tableRoles.length).refine(distinct);

/** 座号供规则引擎引用，id 在移动和调整普通座位数后仍指向原旅行者。 */
export const tableActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('request') }),
  z.strictObject({ kind: z.literal('withdraw') }),
  z.strictObject({ kind: z.literal('admit'), role: travelerRole, alignment, after: seatSchema,
    accountId: identifierSchema.optional(), name: visibleTextSchema(24).optional(), afterAction: z.literal(true).optional() }),
  z.strictObject({ kind: z.literal('move'), id: travelerId, after: seatSchema }),
  z.strictObject({ kind: z.literal('edit'), id: travelerId, role: travelerRole }),
  z.strictObject({ kind: z.literal('depart'), id: travelerId }),
  z.strictObject({ kind: z.literal('fabled'), roles: roleList }),
  z.strictObject({ kind: z.literal('exile'), id: travelerId }),
  z.strictObject({ kind: z.literal('support'), support: z.boolean(), seat: seatSchema.optional() }),
  z.strictObject({ kind: z.literal('settleExile'), spare: z.boolean().optional() }),
]);
export const tableActionRequestSchema = z.strictObject({ roomId: roomCodeSchema, action: tableActionSchema });
export type TableActionDto = z.infer<typeof tableActionSchema>;

export const tableExtrasSchema = z.strictObject({
  order: seatList,
  travelers: z.array(z.strictObject({
    seat: seatSchema, id: travelerId, name: visibleTextSchema(24), role: identifierSchema,
    accountId: identifierSchema.optional(), alignment: alignment.optional(),
  })).max(MAX_TRAVELERS),
  fabled: roleList,
  requests: z.array(identifierSchema).max(64).refine(distinct).optional(),
  canRequest: z.boolean().optional(), requested: z.boolean().optional(),
  canManage: z.boolean().optional(), locked: z.boolean().optional(), nextSeat: seatSchema.optional(),
  canReserveTraveler: z.boolean().optional(),
  reservations: z.array(z.strictObject({
    seat: seatSchema, accountId: identifierSchema, name: visibleTextSchema(24), role: travelerRole, alignment, after: seatSchema,
  })).max(MAX_TRAVELERS).optional(),
  exile: z.strictObject({ seat: seatSchema, proposer: z.union([seatSchema, z.literal(STORYTELLER_SEAT)]), supporters: seatList, threshold: seatSchema }).optional(),
  exiledToday: seatList.optional(),
});
export type TableExtrasDto = z.infer<typeof tableExtrasSchema>;

/** 普通座位仍连续编号；只有与旅行者一致的成员才能占用额外座号。 */
export function validTableSeats({ seatCount, members, extras }: {
  seatCount: number; members: { seat: number | null; accountId: string }[]; extras?: TableExtrasDto;
}) {
  if (!extras) return members.every(member => member.seat === null || member.seat <= seatCount);
  const { travelers, order, exile, nextSeat } = extras;
  const seats = new Set(travelers.map(player => player.seat));
  return seats.size === travelers.length && distinct(travelers.map(player => player.id))
    && order.length === seatCount + travelers.length && order.every(seat => seat <= seatCount || seats.has(seat))
    && travelers.every(player => player.seat > seatCount && (!player.accountId
      || members.some(member => member.accountId === player.accountId && member.seat === player.seat)))
    && members.every(member => member.seat === null || member.seat <= seatCount || seats.has(member.seat))
    && (nextSeat === undefined || !order.includes(nextSeat))
    && (!exile || (seats.has(exile.seat) && (exile.proposer === STORYTELLER_SEAT || order.includes(exile.proposer))
      && exile.supporters.every(seat => order.includes(seat))));
}
