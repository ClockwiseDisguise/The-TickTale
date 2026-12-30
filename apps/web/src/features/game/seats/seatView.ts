export type SeatView = 'circle' | 'list';

export function seatListActive(seatView: SeatView | null, seatCount: number) {
  return seatView === 'list' || seatView === null && seatCount >= 13;
}

// 奇数局的 1 号独占桌首，其余座位沿右列向下、左列向上排。
export function longTablePosition(index: number, count: number) {
  const hasHead = count % 2 === 1;
  if (hasHead && index === 0) return { row: 1, side: 'center' };
  if (index < count / 2) return { row: index + 1, side: 'right' };
  return { row: count - index + (hasHead ? 1 : 0), side: 'left' };
}
