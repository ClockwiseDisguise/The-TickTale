export type SeatView = 'circle' | 'list';

export function seatListActive(seatView: SeatView | null, seatCount: number) {
  return seatView === 'list' || seatView === null && seatCount >= 13;
}

// 从桌首沿右侧向下排，再沿左侧返回。偶数局的对座独占桌尾。
export function longTablePosition(index: number, count: number) {
  const row = Math.min(index, count - index) + 1;
  const side = index === 0 || index * 2 === count ? 'center' : index * 2 < count ? 'right' : 'left';
  return { row, side };
}
