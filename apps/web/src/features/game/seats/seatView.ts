export type SeatView = 'circle' | 'list';

export function seatListActive(seatView: SeatView | null, seatCount: number) {
  return seatView === 'list' || seatView === null && seatCount >= 13;
}
