import type { SeatLayout } from './seatLayout';

// 上下两排包含四角，奇数局将 1 号居中。只移动画面坐标，不重排真实座序。
export function squareTableLayout(count: number, availableWidth: number, availableHeight: number): SeatLayout {
  const side = Math.max(0, Math.floor((count - 3) / 4));
  const across = count - 2 * side;
  const top = across % 2 ? 2 * Math.floor(across / 4) + 1 : across / 2;
  const bottom = across - top;
  const rows = side + 2;
  const width = Math.floor(availableWidth);
  const height = Math.max(Math.floor(availableHeight), rows * 73);
  const row = height / Math.max(3, rows);
  const columns = Math.max(2, top, bottom);
  const col = width / columns;
  const labelHeight = row >= 100 ? 34 : row >= 86 ? 30 : 28;
  const seatSize = Math.max(32, Math.floor(Math.min(86, col - 26, row - labelHeight - (row >= 100 ? 12 : 9))));
  const center = { x: width / 2, y: height / 2 };
  // 最左列预留完整的「旅 + 两位座号」空间，避免窄窗口裁掉紫色角标。
  const edgeX = Math.max(Math.min(col / 2, Math.max(65, width * .095)), seatSize * .43 + (seatSize >= 60 ? 34 : 30));
  const labelWidth = Math.min(122, col - 6, (width - 2 * edgeX) / (columns - 1) - 4);
  const edgeY = row / 2;
  const points: { x: number; y: number }[] = [];
  function horizontal(n: number, upper: boolean) {
    for (let i = 0; i < n; i++) {
      const fraction = n === 1 ? .5 : (upper ? i : n - 1 - i) / (n - 1);
      points.push({ x: edgeX + fraction * (width - edgeX * 2), y: upper ? edgeY : height - edgeY });
    }
  }
  horizontal(top, true);
  for (let i = 1; i <= side; i++) points.push({ x: width - edgeX, y: edgeY + row * i });
  horizontal(bottom, false);
  for (let i = side; i > 0; i--) points.push({ x: edgeX, y: edgeY + row * i });

  const insetX = edgeX + labelWidth / 2 + 8;
  const insetY = edgeY + (seatSize + labelHeight) / 2 + 10;
  const tabletop = { x: insetX, y: insetY, width: width - 2 * insetX, height: height - 2 * insetY };
  return {
    width, height, center, seatSize, labelWidth, labelHeight, dense: true, tabletop,
    numberRadius: Math.min(tabletop.width, tabletop.height) / 2,
    nameFont: row >= 100 ? 14 : 13, roleFont: row >= 100 ? 13 : 12, numberFont: seatSize >= 60 ? 14 : 12,
    positions: points.map((_, index) => {
      const { x, y: middle } = points[(index + Math.floor(top / 2)) % count]!;
      const y = middle - labelHeight / 2 - 1;
      return {
        x, y, labelX: x - labelWidth / 2, labelY: y + seatSize / 2 + 3,
        numberX: x - seatSize * .43, numberY: y + seatSize * .29,
      };
    }),
  };
}
