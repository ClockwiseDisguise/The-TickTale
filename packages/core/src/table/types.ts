import type { Alignment } from '../domain/alignment.js';

export interface TravelerView {
  seat: number;
  /** A seat number may outlive the visitor. Use this identity for edits and notes. */
  id: string;
  name: string;
  role: string;
  accountId?: string;
  alignment?: Alignment;
}

export interface TableExtras {
  order: number[];
  travelers: TravelerView[];
  fabled: string[];
  requests?: string[];
  nextSeat?: number;
  exile?: { seat: number; proposer: number; supporters: number[]; threshold: number };
  exiledToday?: number[];
  canRequest?: boolean;
  requested?: boolean;
  canManage?: boolean;
  locked?: boolean;
  /** 仅说书人可见。预约在当前夜间行动结算前不计入座次。 */
  canReserveTraveler?: boolean;
  reservations?: { seat: number; accountId: string; name: string; role: string; alignment: Alignment; after: number }[];
}

export type TableAction =
  | { kind: 'exile'; id: string }
  | { kind: 'support'; support: boolean; seat?: number }
  | { kind: 'settleExile'; spare?: boolean }
  | { kind: 'request' }
  | { kind: 'withdraw' }
  | { kind: 'admit'; role: string; alignment: Alignment; after: number; accountId?: string; name?: string; afterAction?: true }
  | { kind: 'move'; id: string; after: number }
  | { kind: 'edit'; id: string; role: string }
  | { kind: 'depart'; id: string }
  | { kind: 'fabled'; roles: string[] };
